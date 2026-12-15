import { isFrontendPrNumber, PR_NUMBER_PLACEHOLDER } from '../../../shared/frontendPr';
import { ServiceConfig, TypeConfig, getConfigValue } from '../constants';
import { PLUGIN_ID } from '../pluginId';
import { isMdxManifest, mergeMdxManifests } from '../validation/mdx-manifest';

const fetchStandComponents = async (url: string | URL, authHeader?: string) => {
  try {
    const result = await fetch(url, {
      headers: {
        Accept: 'application/json',
        Authorization: authHeader ? authHeader : undefined,
      },
      redirect: 'manual',
    });

    if (!result.ok) {
      console.error(`Error while fetching MDX components: ${result.status} ${result.statusText}`);
      return null;
    }

    const parsed = await result.json();

    if (!isMdxManifest(parsed)) {
      console.error('Invalid MDX component manifest');
      return null;
    }
    return parsed;
  } catch (e) {
    console.error(`Error while fetching MDX components`);
    return null;
  }
};

const authProxyTokenQuery = 'pr_auth_proxy_token';

export default () => ({
  services: async function listServices(ctx: { send(val: any): void }) {
    const services = getConfigValue<Record<string, ServiceConfig>>('services') || {};
    ctx.send(
      Object.entries(services).map(([id, service]) => ({
        id,
        label: service.label || id,
        storybookUrl: service.storybookUrl,
        ...(service.pr ? { prStorybookUrl: service.pr.storybookUrl } : {}),
        ...(getConfigValue<string>('defaultStorybookService') === id
          ? { defaultStorybook: true }
          : {}),
      }))
    );
  },
  prComponents: async function fetchPrComponents(ctx: {
    query?: { service?: unknown; pr?: unknown };
    set(name: string, value: string): void;
    send(val: any): void;
    badRequest(message: string): void;
  }) {
    const { service, pr } = ctx.query ?? {};
    const services = getConfigValue<Record<string, ServiceConfig>>('services');
    const source =
      typeof service === 'string' &&
      services &&
      Object.prototype.hasOwnProperty.call(services, service)
        ? services[service].pr
        : undefined;
    if (!source || !isFrontendPrNumber(pr)) {
      ctx.badRequest('Invalid frontend PR or unsupported MDX service');
      return;
    }
    const url = new URL(source.typesUrl.replace(PR_NUMBER_PLACEHOLDER, pr));
    if (source.authProxyToken) url.searchParams.set(authProxyTokenQuery, source.authProxyToken);
    ctx.set('Cache-Control', 'private, no-store');
    ctx.send(await fetchStandComponents(url, source.authHeader));
  },
  index: async function fetchComponents(ctx: {
    query?: { service?: unknown; pr?: unknown };
    send(val: any): void;
    badRequest(message: string): void;
  }) {
    const services = getConfigValue<Record<string, ServiceConfig>>('services');
    const ids = Object.keys(services || {});
    const requested = ctx.query?.service;
    if (ctx.query?.pr !== undefined) {
      ctx.badRequest('Use the authenticated endpoint for frontend PRs');
      return;
    }
    if (requested !== undefined || ids.length > 0) {
      if (
        requested !== undefined &&
        (typeof requested !== 'string' ||
          !services ||
          !Object.prototype.hasOwnProperty.call(services, requested))
      ) {
        ctx.badRequest('Unknown MDX service');
        return;
      }
      const defaultTypes = getConfigValue<string>('defaultTypesService');
      const selected =
        requested === undefined ? (defaultTypes ? [defaultTypes] : ids) : [requested as string];
      const supplemental =
        requested === undefined && !defaultTypes
          ? getConfigValue<TypeConfig[]>('typesConfigs') || []
          : [];
      const sources = [
        ...selected.map((id) => ({
          url: services![id].typesUrl,
          authProxyToken: services![id].authProxyToken,
          authHeader: services![id].authHeader,
        })),
        ...supplemental,
      ];
      const manifests = await Promise.all(
        sources.map((source) => {
          const url = new URL(source.url);
          if (source.authProxyToken)
            url.searchParams.set(authProxyTokenQuery, source.authProxyToken);
          return fetchStandComponents(url, source.authHeader);
        })
      );
      ctx.send(requested === undefined ? mergeMdxManifests(manifests) : manifests[0]);
      return;
    }
    const configUrl: string = getConfigValue('typesUrl');
    const authHeader: string = getConfigValue('typesAuthHeader');

    const typesConfigs: TypeConfig[] = getConfigValue('typesConfigs');

    if (!configUrl && !typesConfigs) {
      throw new Error(`mdx.config.typesUrl and mdx.config.typesConfigs weren't defined!`);
    }

    if (typesConfigs && Array.isArray(typesConfigs) && typesConfigs.length > 0) {
      const componentInfos = await Promise.all(
        typesConfigs.map(async (config) => {
          const typesUrl = new URL(config.url);
          if (config.authProxyToken) {
            typesUrl.searchParams.set(authProxyTokenQuery, config.authProxyToken as string);
          }

          return fetchStandComponents(typesUrl, config.authHeader);
        })
      );

      ctx.send(mergeMdxManifests(componentInfos));

      return;
    } else if (!configUrl) {
      throw new Error(`mdx.config.typesUrl and mdx.config.typesConfigs weren't defined properly!`);
    }

    const authProxyToken: string =
      getConfigValue('typesAuthProxyToken') || process.env.FRONTEND_AUTH_PROXY_TOKEN;

    const finalUrl = new URL(configUrl);

    if (authProxyToken) {
      finalUrl.searchParams.set(authProxyTokenQuery, authProxyToken);
    }

    const mdxComponents = await fetchStandComponents(finalUrl, authHeader);

    ctx.send(mdxComponents);
  },
});
