import { getConfigValue, type ServiceConfig } from '../constants';
import { PLUGIN_ID } from '../pluginId';

type Attribute = { type: string; customField?: string; component?: string; components?: string[] };
type Schema = { attributes: Record<string, Attribute> };
type Context = {
  params: { uid: string };
  state: { userAbility?: { can(action: string): boolean } };
  request: { body?: { service?: unknown } };
  send(data: unknown): void;
  notFound(): void;
  forbidden(): void;
  badRequest(message: string): void;
};

function hasMdx(schema: Schema, visited = new Set<string>()): boolean {
  return Object.values(schema.attributes).some((attribute) => {
    if (attribute.customField === 'plugin::mdx.mdx') return true;
    const children =
      attribute.type === 'component' && attribute.component
        ? [attribute.component]
        : attribute.type === 'dynamiczone'
          ? attribute.components ?? []
          : [];
    return children.some((uid) => {
      if (visited.has(uid)) return false;
      visited.add(uid);
      const component = strapi.components[uid];
      return Boolean(component && hasMdx(component, visited));
    });
  });
}

function getContentType(uid: string) {
  if (!Object.prototype.hasOwnProperty.call(strapi.contentTypes, uid)) return undefined;
  return strapi.contentTypes[uid];
}

function canConfigure(ctx: Context, kind?: string) {
  const type = kind === 'singleType' ? 'single-types' : 'collection-types';
  return ctx.state.userAbility?.can(`plugin::content-manager.${type}.configure-view`) ?? false;
}

function viewStore(uid: string) {
  return strapi.store({ type: 'plugin', name: PLUGIN_ID, key: `collection-service:${uid}` });
}

export default () => ({
  async find(ctx: Context) {
    const { uid } = ctx.params;
    const contentType = getContentType(uid);
    if (!contentType) return ctx.notFound();
    if (!hasMdx(contentType)) return ctx.send({ hasMdx: false });
    const view = (await viewStore(uid).get()) as { service?: string } | null;
    const schemaService = (contentType.pluginOptions?.mdx as { service?: string } | undefined)
      ?.service;
    ctx.send({
      hasMdx: true,
      canConfigure: canConfigure(ctx, contentType.kind),
      ...(schemaService && { schemaService }),
      ...(view?.service && { viewService: view.service }),
    });
  },

  async update(ctx: Context) {
    const { uid } = ctx.params;
    const contentType = getContentType(uid);
    if (!contentType || !hasMdx(contentType)) return ctx.notFound();
    if (!canConfigure(ctx, contentType.kind)) return ctx.forbidden();
    const service = ctx.request.body?.service;
    const services = getConfigValue<Record<string, ServiceConfig>>('services') ?? {};
    if (
      service !== null &&
      (typeof service !== 'string' ||
        (service !== '__all__' && !Object.prototype.hasOwnProperty.call(services, service)))
    ) {
      return ctx.badRequest('Unknown MDX service');
    }
    await viewStore(uid).set({ value: { service } });
    ctx.send({ service });
  },
});
