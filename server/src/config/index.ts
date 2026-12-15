import { PR_NUMBER_PLACEHOLDER } from '../../../shared/frontendPr';
import { PluginConfig } from '../constants';

function parseServices(value: string | undefined): PluginConfig['services'] {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    throw new Error('MDX_SERVICES must contain a JSON object.');
  }
}

export default {
  default: ({ env }) => {
    const environment = env('SERVICE_ENVIRONMENT');
    const validateKnownComponents =
      environment !== undefined && !['dev', 'pr'].includes(environment);

    return {
      typesUrl: env('MDX_TYPES_URL'),
      typesConfigs: undefined,
      services: parseServices(env('MDX_SERVICES')),
      validationEnabled: true,
      validateKnownComponents,
    } satisfies PluginConfig;
  },
  validator: (config: PluginConfig) => {
    if (config.services !== undefined) {
      if (
        !config.services ||
        typeof config.services !== 'object' ||
        Array.isArray(config.services)
      ) {
        throw new Error('config.mdx.services should be an object');
      }
      for (const [id, service] of Object.entries(config.services)) {
        if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) || !service || typeof service !== 'object') {
          throw new Error('config.mdx.services contains an invalid service');
        }
        for (const key of ['storybookUrl', 'typesUrl'] as const) {
          let url: URL;
          try {
            url = new URL(service[key]);
          } catch {
            throw new Error(`config.mdx.services.${id}.${key} should be an HTTP(S) URL`);
          }
          if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
            throw new Error(
              `config.mdx.services.${id}.${key} should be an HTTP(S) URL without credentials`
            );
          }
        }
        if (service.pr !== undefined) {
          if (!service.pr || typeof service.pr !== 'object' || Array.isArray(service.pr)) {
            throw new Error(`config.mdx.services.${id}.pr should be an object`);
          }
          for (const key of ['storybookUrl', 'typesUrl'] as const) {
            const template = service.pr[key];
            const field = `config.mdx.services.${id}.pr.${key}`;
            if (
              typeof template !== 'string' ||
              !/^https:\/\/pr-\{pr\}-[a-z0-9-]+\./i.test(template) ||
              template.split(PR_NUMBER_PLACEHOLDER).length !== 2
            ) {
              throw new Error(`${field} should be an HTTPS URL with pr-{pr}- in the hostname`);
            }
            const url = new URL(template.replace(PR_NUMBER_PLACEHOLDER, '123'));
            if (!url.hostname.startsWith('pr-123-') || url.username || url.password) {
              throw new Error(`${field} should be an HTTPS URL without credentials`);
            }
          }
          for (const key of ['authHeader', 'authProxyToken'] as const) {
            if (service.pr[key] !== undefined && typeof service.pr[key] !== 'string') {
              throw new Error(`config.mdx.services.${id}.pr.${key} should be a string`);
            }
          }
        }
        for (const key of ['label', 'authHeader', 'authProxyToken'] as const) {
          if (service[key] !== undefined && typeof service[key] !== 'string') {
            throw new Error(`config.mdx.services.${id}.${key} should be a string`);
          }
        }
      }
    }
    for (const key of ['defaultStorybookService', 'defaultTypesService'] as const) {
      const id = config[key];
      if (
        id !== undefined &&
        (typeof id !== 'string' ||
          !config.services ||
          !Object.prototype.hasOwnProperty.call(config.services, id))
      ) {
        throw new Error(`config.mdx.${key} should reference a configured service`);
      }
    }
    if (config.typesUrl && typeof config.typesUrl !== 'string') {
      throw new Error('config.mdx.typesUrl should be a string or undefined');
    }

    if (config.validationEnabled !== undefined && typeof config.validationEnabled !== 'boolean') {
      throw new Error('config.mdx.validationEnabled should be a boolean or undefined');
    }

    if (
      config.validateKnownComponents !== undefined &&
      typeof config.validateKnownComponents !== 'boolean'
    ) {
      throw new Error('config.mdx.validateKnownComponents should be a boolean or undefined');
    }

    if (config.typesAuthHeader && typeof config.typesAuthHeader !== 'string') {
      throw new Error('config.mdx.typesAuthHeader should be a string or undefined');
    }

    if (config.typesAuthProxyToken && typeof config.typesAuthProxyToken !== 'string') {
      throw new Error('config.mdx.typesAuthProxyToken should be a string or undefined');
    }

    if (config.typesConfigs) {
      if (!Array.isArray(config.typesConfigs)) {
        throw new Error(`config.mdx.typesConfig should be an array of TypeConfig`);
      }

      config.typesConfigs.forEach((val, index) => {
        if (typeof val !== 'object' || !('url' in val)) {
          throw new Error(
            `config.mdx.typesConfig[${index}] should have type "object" and properties [url, authProxyToken (optional)]`
          );
        }

        if (typeof val.url !== 'string') {
          throw new Error(`config.mdx.typesConfig[${index}].url should be a string`);
        }

        if (val.authProxyToken && typeof val.authProxyToken !== 'string') {
          throw new Error(
            `config.mdx.typesConfig[${index}].authProxyToken should be a string or undefined`
          );
        }

        if (val.authHeader && typeof val.authHeader !== 'string') {
          throw new Error(
            `config.mdx.typesConfig[${index}].authHeader should be a string or undefined`
          );
        }
      });
    }
  },
};
