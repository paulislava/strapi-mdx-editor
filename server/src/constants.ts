import { PLUGIN_ID } from './pluginId';

export const fragmentTypeId = `plugin::${PLUGIN_ID}.fragment`;

export type TypeConfig = {
  url: string;
  authProxyToken?: string;
  authHeader?: string;
};

export type ServiceSource = {
  storybookUrl: string;
  typesUrl: string;
  authProxyToken?: string;
  authHeader?: string;
};

export type ServiceConfig = ServiceSource & {
  label?: string;
  pr?: ServiceSource;
};

export type PluginConfig = {
  services?: Record<string, ServiceConfig>;
  defaultStorybookService?: string;
  defaultTypesService?: string;
  typesUrl?: string;
  typesAuthProxyToken?: string;
  typesAuthHeader?: string;
  typesConfigs?: TypeConfig[];
  /**
   * Включает проверку MDX-полей и понятные ошибки БД при save/publish (см. server/src/validation).
   * По умолчанию включено; можно выключить без деплоя кода, если проверка мешает работе.
   */
  validationEnabled?: boolean;
  /**
   * Проверяет, что JSX-компоненты из MDX присутствуют в mdx-components.json.
   * Не влияет на компиляцию и проверку синтаксиса MDX.
   */
  validateKnownComponents?: boolean;
};

export function getConfigValue<T>(key: keyof PluginConfig): T {
  return strapi.plugin(PLUGIN_ID).config(key);
}
