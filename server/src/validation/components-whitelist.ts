import { ServiceConfig, TypeConfig, getConfigValue } from '../constants';
import { isMdxManifest, type MdxManifest } from './mdx-manifest';

/**
 * Тот же mdx-components.json (typesUrl/typesConfigs), что уже используется в
 * components.controller.ts для автокомплита в MDX-редакторе — переиспользуем
 * его же как источник правды для проверки "компонент существует на фронтенде".
 * Небольшой in-memory TTL-кэш нужен, чтобы не дёргать фронтенд по сети на
 * каждое сохранение/публикацию в админке.
 */
const CACHE_TTL_MS = 60_000;
const authProxyTokenQuery = 'pr_auth_proxy_token';

let cache: { expiresAt: number; components: Set<string> | null } | null = null;

const fetchStandComponents = async (
  url: string | URL,
  authHeader?: string
): Promise<MdxManifest | null> => {
  try {
    const result = await fetch(url, {
      headers: {
        Accept: 'application/json',
        Authorization: authHeader ? authHeader : undefined,
      },
      redirect: 'manual',
    });

    if (!result.ok) {
      strapi.log.warn(
        `[mdx validation] Не удалось получить список MDX-компонентов: ${result.status} ${result.statusText}`
      );
      return null;
    }

    const manifest: unknown = await result.json();
    if (!isMdxManifest(manifest)) {
      strapi.log.warn('[mdx validation] Некорректный список MDX-компонентов');
      return null;
    }
    return manifest;
  } catch (e) {
    strapi.log.warn(`[mdx validation] Ошибка запроса списка MDX-компонентов`);
    return null;
  }
};

const fetchAllComponents = async (): Promise<MdxManifest | null> => {
  const services = getConfigValue<Record<string, ServiceConfig>>('services');
  const configuredServices = Object.values(services || {});
  if (configuredServices.length > 0) {
    const supplemental = getConfigValue<TypeConfig[]>('typesConfigs') || [];
    const sources = [
      ...configuredServices.map((service) => ({
        url: service.typesUrl,
        authProxyToken: service.authProxyToken,
        authHeader: service.authHeader,
      })),
      ...supplemental,
    ];
    const manifests = await Promise.all(
      sources.map((source) => {
        const url = new URL(source.url);
        if (source.authProxyToken) url.searchParams.set(authProxyTokenQuery, source.authProxyToken);
        return fetchStandComponents(url, source.authHeader);
      })
    );
    if (manifests.some((manifest) => !manifest)) return null;
    return Object.assign(Object.create(null), ...manifests);
  }
  const configUrl: string = getConfigValue('typesUrl');
  const authHeader: string = getConfigValue('typesAuthHeader');
  const typesConfigs: TypeConfig[] = getConfigValue('typesConfigs');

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

    const merged = Object.assign(Object.create(null), ...componentInfos);

    return Object.keys(merged).length > 0 ? merged : null;
  }

  if (!configUrl) {
    return null;
  }

  const authProxyToken: string =
    getConfigValue('typesAuthProxyToken') || process.env.FRONTEND_AUTH_PROXY_TOKEN;

  const finalUrl = new URL(configUrl);

  if (authProxyToken) {
    finalUrl.searchParams.set(authProxyTokenQuery, authProxyToken);
  }

  return fetchStandComponents(finalUrl, authHeader);
};

/**
 * Возвращает множество имён MDX-компонентов, зарегистрированных на фронтенде(ах),
 * настроенных в config.mdx.typesUrl/typesConfigs. `null` означает, что манифест
 * получить не удалось (сеть недоступна, фронтенд лежит и т.п.) — в этом случае
 * вызывающий код обязан пропустить проверку "неизвестный компонент" (fail-open),
 * а не блокировать сохранение из-за временной недоступности фронтенда.
 */
export const getKnownMdxComponents = async (): Promise<Set<string> | null> => {
  const now = Date.now();

  if (cache && cache.expiresAt > now) {
    return cache.components;
  }

  const raw = await fetchAllComponents();
  const components = raw ? new Set(Object.keys(raw)) : null;

  cache = { expiresAt: now + CACHE_TTL_MS, components };

  return components;
};

/** Только для тестов/диагностики — сбросить кэш. */
export const resetKnownMdxComponentsCache = () => {
  cache = null;
};
