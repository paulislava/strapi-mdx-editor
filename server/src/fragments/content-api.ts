import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { createFragmentExpander, mayContainFragmentReference } from './expand';
import { findMdxFields, isMdxAttribute } from './mdx-fields';

const restActions = new Set(['findOne', 'findFirst', 'findMany', 'create', 'update']);

export function registerFragmentContentApi(strapi: Core.Strapi) {
  const graphql = strapi.plugin('graphql');
  const graphqlEndpoint = graphql?.config('endpoint') ?? '/graphql';
  const requestExpanders = new WeakMap<object, ReturnType<typeof createFragmentExpander>>();

  async function expand(value: unknown): Promise<unknown> {
    if (typeof value !== 'string' || !mayContainFragmentReference(value)) return value;

    const request = strapi.requestContext.get();
    let resolver = request && requestExpanders.get(request);
    if (!resolver) {
      resolver = createFragmentExpander(strapi);
      if (request) requestExpanders.set(request, resolver);
    }

    try {
      return await resolver(value, {
        onReference: () => {
          if (request) {
            request.state.mdxFragmentReferences = true;
            request.set('Cache-Control', 'no-store');
          }
        },
        onUnavailable: (error) => strapi.log.warn(`[mdx fragments] ${error.message}`),
      });
    } catch (error) {
      strapi.log.warn(`[mdx fragments] ${error}`);
      throw new errors.ApplicationError('Не удалось раскрыть MDX-фрагменты.');
    }
  }

  strapi.documents.use((async ({ action, contentType }, next) => {
    const result = await next();
    const request = strapi.requestContext.get();
    if (
      request?.state.route?.info?.type !== 'content-api' ||
      request.request.path.replace(/\/$/, '') === graphqlEndpoint ||
      !restActions.has(action) ||
      (request.request.method !== 'GET' && action.startsWith('find'))
    ) {
      return result;
    }

    let output = result;
    for (const field of findMdxFields(strapi, contentType.attributes, result, true)) {
      const expanded = await expand(field.value);
      if (expanded === field.value) continue;

      if (output === result) output = structuredClone(result);
      const parent = field.path.slice(0, -1).reduce((item, key) => item[key], output);
      parent[field.path[field.path.length - 1]] = expanded;
    }
    return output;
  }) as Parameters<typeof strapi.documents.use>[0]);

  graphql?.service('extension').use(() => {
    const { naming } = graphql.service('utils');
    const resolversConfig: Record<string, unknown> = {};
    const expandMdxField = async (resolve, parent, args, context, info) =>
      expand(await resolve(parent, args, context, info));

    // At schema generation all registered custom fields have their runtime type.
    for (const model of [
      ...Object.values(strapi.contentTypes),
      ...Object.values(strapi.components),
    ]) {
      for (const [field, attribute] of Object.entries(model.attributes)) {
        if (!isMdxAttribute(attribute)) continue;
        const type =
          model.modelType === 'component'
            ? naming.getComponentName(model)
            : naming.getTypeName(model);
        resolversConfig[`${type}.${field}`] = { middlewares: [expandMdxField] };
      }
    }
    return { resolversConfig };
  });
}
