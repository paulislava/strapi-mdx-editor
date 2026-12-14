import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { fragmentTypeId, getConfigValue } from '../constants';
import { createFragmentExpander } from '../fragments/expand';
import {
  findMdxFields,
  getMdxFieldPopulation,
  mergeMdxPublicationData,
  type MdxField,
} from '../fragments/mdx-fields';
import { checkMdxCompiles, getMdxCompileError } from './mdx-compile-check';
import { getKnownMdxComponents } from './components-whitelist';
import { mapDatabaseError } from './db-error-mapper';

const MDX_ACTIONS = ['create', 'update', 'publish'];

type FieldError = { path: (string | number)[]; message: string };

// ---------------------------------------------------------------------------
// Проактивная проверка длины string-полей — ЛЮБЫХ, в т.ч. вложенных в компоненты
// (например SEO), не только MDX. Причина, почему это нужно делать ЗАРАНЕЕ, а не через
// перехват ошибки Postgres: string в Strapi всегда создаётся как varchar(255) в БД,
// независимо от maxLength в схеме (@strapi/database игнорирует maxLength при выборе
// типа колонки) — а сама ошибка 22001 (string_data_right_truncation) на реальном
// Postgres проверена и НЕ содержит ни .column, ни .detail, т.е. по ней невозможно
// определить, какое поле переполнилось, реактивно (db-error-mapper.ts тут бессилен).
// Поэтому это единственное место, где можно заранее назвать конкретное поле.
// Если maxLength в схеме явно задан — это поле пропускаем: его уже проверяет
// встроенный yup-валидатор Strapi при вызове next().
// ---------------------------------------------------------------------------

const STRING_DB_LIMIT = 255;

const findOverlongStringFields = (
  attributes: Record<string, any> | undefined,
  data: Record<string, unknown> | undefined,
  pathPrefix: (string | number)[],
  fieldErrors: FieldError[]
) => {
  if (!attributes || !data || typeof data !== 'object') {
    return;
  }

  for (const [name, attribute] of Object.entries(attributes)) {
    if (!attribute || typeof attribute !== 'object') {
      continue;
    }

    const value = (data as Record<string, unknown>)[name];

    if (value === undefined || value === null) {
      continue;
    }

    if (attribute.type === 'string' && !attribute.maxLength) {
      if (typeof value === 'string' && value.length > STRING_DB_LIMIT) {
        const path = [...pathPrefix, name];
        fieldErrors.push({
          path,
          message: `Поле «${path.join(' → ')}»: ${
            value.length
          } символов, максимум ${STRING_DB_LIMIT}. Сократите текст и попробуйте снова.`,
        });
      }
      continue;
    }

    if (attribute.type === 'component') {
      const componentSchema = strapi.getModel(attribute.component);

      if (!componentSchema) {
        continue;
      }

      if (attribute.repeatable) {
        (Array.isArray(value) ? value : []).forEach((item, index) => {
          findOverlongStringFields(
            componentSchema.attributes,
            item,
            [...pathPrefix, name, index],
            fieldErrors
          );
        });
      } else {
        findOverlongStringFields(
          componentSchema.attributes,
          value as Record<string, unknown>,
          [...pathPrefix, name],
          fieldErrors
        );
      }
      continue;
    }

    if (attribute.type === 'dynamiczone' && Array.isArray(value)) {
      value.forEach((item, index) => {
        const componentUid = item && item.__component;
        const componentSchema = componentUid && strapi.getModel(componentUid);

        if (componentSchema) {
          findOverlongStringFields(
            componentSchema.attributes,
            item,
            [...pathPrefix, name, index],
            fieldErrors
          );
        }
      });
    }
  }
};

/**
 * Проверяет найденные MDX-поля и при ошибке компиляции добавляет запись в
 * `fieldErrors`. `knownComponents` резолвится лениво и только один раз на вызов
 * middleware, даже если MDX-полей несколько.
 */
const validateMdxFields = async (
  mdxFields: MdxField[],
  fieldErrors: FieldError[],
  getKnownComponentsOnce: () => Promise<Set<string> | null>,
  expand: (source: string) => Promise<string>
) => {
  for (const { path, value } of mdxFields) {
    let error;
    try {
      const expanded = await expand(value);
      const knownComponents = await getKnownComponentsOnce();
      error = (await checkMdxCompiles(expanded, knownComponents)).error;
    } catch (expansionError) {
      error = getMdxCompileError(expansionError);
    }

    if (error) {
      const location =
        error.line !== undefined
          ? ` (строка ${error.line}${
              error.column !== undefined ? `, столбец ${error.column}` : ''
            })`
          : '';

      fieldErrors.push({
        path,
        message: `Ошибка в MDX-поле «${path.join(' → ')}»${location}: ${error.message}`,
      });
    }
  }
};

/**
 * Document Service middleware (Strapi 5): проверяет любые string-поля на переполнение
 * длины и MDX-поля на корректность синтаксиса, понятно объясняет низкоуровневые ошибки
 * БД при создании/обновлении/публикации документов ЛЮБОГО content-type.
 *
 * - create/update: длина строк проверяется всегда (см. findOverlongStringFields); MDX-поля
 *   проверяются только те, значение которых реально меняется — не хотим блокировать
 *   сохранение из-за старого, никем не тронутого контента.
 * - publish: проверяем все MDX-поля черновика, который собираемся опубликовать,
 *   независимо от того, менялись ли они именно в этом запросе — это последний
 *   рубеж перед тем, как контент станет публичным.
 */
export const createSaveGuardMiddleware = (strapi: Core.Strapi) => {
  return async (ctx: any, next: () => Promise<unknown>) => {
    if (getConfigValue<boolean>('validationEnabled') === false) {
      return next();
    }

    const { action, uid, params, contentType } = ctx;

    if (!MDX_ACTIONS.includes(action)) {
      return next();
    }

    const fieldErrors: FieldError[] = [];

    if (action === 'create' || action === 'update') {
      findOverlongStringFields(contentType.attributes, params.data || {}, [], fieldErrors);
    }

    const { hasMdx, populate } = getMdxFieldPopulation(strapi, contentType.attributes);

    if (hasMdx) {
      let cachedKnownComponents: Set<string> | null | undefined;
      const getKnownComponentsOnce = async () => {
        if (cachedKnownComponents === undefined) {
          cachedKnownComponents =
            getConfigValue<boolean>('validateKnownComponents') === false
              ? null
              : await getKnownMdxComponents();
        }
        return cachedKnownComponents;
      };

      const expandFragments = createFragmentExpander(strapi);
      const ownerDocumentId = uid === fragmentTypeId ? params.documentId : undefined;
      const validate = (fields: MdxField[]) =>
        validateMdxFields(fields, fieldErrors, getKnownComponentsOnce, (source) =>
          expandFragments(source, { ownerDocumentId })
        );

      const incoming = params.data ?? {};
      const incomingMdxFields = findMdxFields(strapi, contentType.attributes, incoming);

      if (action === 'create') {
        await validate(incomingMdxFields);
      }

      const draftQuery = {
        documentId: params.documentId,
        status: 'draft' as const,
        locale: params.locale,
        populate: populate as never,
      };

      if (action === 'update' && (incomingMdxFields.length > 0 || params.status === 'published')) {
        let current: Record<string, unknown> | null = null;

        try {
          current = await strapi.documents(uid).findOne(draftQuery);
        } catch (error) {
          if (params.status === 'published') throw error;
          strapi.log.warn(
            `[mdx validation] Не удалось получить текущий черновик ${uid}/${params.documentId} для сравнения: ${error}`
          );
        }

        if (params.status === 'published') {
          const merged = mergeMdxPublicationData(strapi, contentType.attributes, current, incoming);
          await validate(findMdxFields(strapi, contentType.attributes, merged));
        } else {
          const currentValues = new Map(
            findMdxFields(strapi, contentType.attributes, current).map((field) => [
              JSON.stringify(field.path),
              field.value,
            ])
          );
          await validate(
            incomingMdxFields.filter(
              (field) => currentValues.get(JSON.stringify(field.path)) !== field.value
            )
          );
        }
      }

      if (action === 'publish') {
        const drafts =
          params.locale === '*'
            ? await strapi.documents(uid).findMany({
                status: draftQuery.status,
                locale: draftQuery.locale,
                populate: draftQuery.populate,
                filters: { documentId: params.documentId },
              })
            : await strapi.documents(uid).findOne(draftQuery);
        const entries = Array.isArray(drafts) ? drafts : [drafts];
        for (const draft of entries) {
          await validate(findMdxFields(strapi, contentType.attributes, draft));
        }
      }
    }

    if (fieldErrors.length > 0) {
      throw new errors.ValidationError(fieldErrors[0].message, { errors: fieldErrors });
    }

    try {
      return await next();
    } catch (error) {
      throw mapDatabaseError(error);
    }
  };
};
