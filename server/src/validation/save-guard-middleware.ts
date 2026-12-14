import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { getConfigValue } from '../constants';
import { checkMdxCompiles } from './mdx-compile-check';
import { getKnownMdxComponents } from './components-whitelist';
import { mapDatabaseError } from './db-error-mapper';

const MDX_CUSTOM_FIELD = 'plugin::mdx.mdx';
const MDX_ACTIONS = ['create', 'update', 'publish'];

type FieldError = { path: (string | number)[]; message: string };
type MdxField = { path: (string | number)[]; value: string };

// В исходном schema.json атрибут объявлен как {"type": "customField", "customField": "plugin::mdx.mdx"},
// но на рантайме Strapi нормализует его в реальный тип колонки (registered в customFields.register
// как "richtext") — т.е. contentType.attributes.MDX.type становится "richtext", а не "customField".
// Проверено на живом Strapi: единственный надёжный маркер на рантайме — сам customField,
// поэтому type здесь намеренно не проверяем (проверка type === 'customField' никогда не
// срабатывает и молча отключает всю MDX-валидацию).
const isMdxAttribute = (attribute: unknown): boolean =>
  !!attribute &&
  typeof attribute === 'object' &&
  (attribute as { customField?: string }).customField === MDX_CUSTOM_FIELD;

const hasMdxAttributes = (
  attributes: Record<string, any> | undefined,
  visitedComponents = new Set<string>()
): boolean => {
  if (!attributes) {
    return false;
  }

  for (const attribute of Object.values(attributes)) {
    if (!attribute || typeof attribute !== 'object') {
      continue;
    }

    if (isMdxAttribute(attribute)) {
      return true;
    }

    const componentUids =
      attribute.type === 'component'
        ? [attribute.component]
        : attribute.type === 'dynamiczone'
          ? attribute.components
          : [];

    for (const componentUid of componentUids || []) {
      if (!componentUid || visitedComponents.has(componentUid)) {
        continue;
      }

      visitedComponents.add(componentUid);

      if (hasMdxAttributes(strapi.getModel(componentUid)?.attributes, visitedComponents)) {
        return true;
      }
    }
  }

  return false;
};

const findMdxFields = (
  attributes: Record<string, any> | undefined,
  data: Record<string, unknown> | undefined,
  pathPrefix: (string | number)[],
  mdxFields: MdxField[]
) => {
  if (!attributes || !data || typeof data !== 'object') {
    return;
  }

  for (const [name, attribute] of Object.entries(attributes)) {
    if (!attribute || typeof attribute !== 'object') {
      continue;
    }

    const value = data[name];

    if (value === undefined || value === null) {
      continue;
    }

    if (isMdxAttribute(attribute)) {
      if (typeof value === 'string' && value.trim()) {
        mdxFields.push({ path: [...pathPrefix, name], value });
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
          findMdxFields(componentSchema.attributes, item, [...pathPrefix, name, index], mdxFields);
        });
      } else {
        findMdxFields(
          componentSchema.attributes,
          value as Record<string, unknown>,
          [...pathPrefix, name],
          mdxFields
        );
      }
      continue;
    }

    if (attribute.type === 'dynamiczone' && Array.isArray(value)) {
      value.forEach((item, index) => {
        const componentUid = item && item.__component;
        const componentSchema = componentUid && strapi.getModel(componentUid);

        if (componentSchema) {
          findMdxFields(componentSchema.attributes, item, [...pathPrefix, name, index], mdxFields);
        }
      });
    }
  }
};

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
  getKnownComponentsOnce: () => Promise<Set<string> | null>
) => {
  for (const { path, value } of mdxFields) {
    const knownComponents = await getKnownComponentsOnce();
    const result = await checkMdxCompiles(value, knownComponents);

    if (!result.ok && result.error) {
      const error = result.error;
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

    const hasMdxFields = hasMdxAttributes(contentType.attributes);

    if (hasMdxFields) {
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

      if (action === 'create') {
        const mdxFields: MdxField[] = [];
        findMdxFields(contentType.attributes, params.data || {}, [], mdxFields);
        await validateMdxFields(mdxFields, fieldErrors, getKnownComponentsOnce);
      }

      if (action === 'update') {
        const incoming = (params.data || {}) as Record<string, unknown>;
        const incomingMdxFields: MdxField[] = [];
        findMdxFields(contentType.attributes, incoming, [], incomingMdxFields);

        if (incomingMdxFields.length > 0) {
          let current: Record<string, unknown> = {};

          try {
            current =
              (await strapi.documents(uid).findOne({
                documentId: params.documentId,
                status: 'draft',
                locale: params.locale,
                populate: '*' as never,
              })) || {};
          } catch (error) {
            strapi.log.warn(
              `[mdx validation] Не удалось получить текущий черновик ${uid}/${params.documentId} для сравнения: ${error}`
            );
          }

          const currentMdxFields: MdxField[] = [];
          findMdxFields(contentType.attributes, current, [], currentMdxFields);
          const currentValues = new Map(
            currentMdxFields.map((field) => [JSON.stringify(field.path), field.value])
          );
          const changed = incomingMdxFields.filter(
            (field) => currentValues.get(JSON.stringify(field.path)) !== field.value
          );

          await validateMdxFields(changed, fieldErrors, getKnownComponentsOnce);
        }
      }

      if (action === 'publish') {
        let current: Record<string, unknown> = {};

        try {
          current =
            (await strapi.documents(uid).findOne({
              documentId: params.documentId,
              status: 'draft',
              locale: params.locale,
              populate: '*' as never,
            })) || {};
        } catch (error) {
          strapi.log.warn(
            `[mdx validation] Не удалось получить черновик ${uid}/${params.documentId} перед публикацией: ${error}`
          );
        }

        const mdxFields: MdxField[] = [];
        findMdxFields(contentType.attributes, current, [], mdxFields);
        await validateMdxFields(mdxFields, fieldErrors, getKnownComponentsOnce);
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
