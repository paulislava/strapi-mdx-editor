import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Box, Button, Field, Flex } from '@strapi/design-system';
import { getFetchClient, useAuth, useNotification } from '@strapi/strapi/admin';
import { useParams } from 'react-router-dom';
import type { RouteObject } from 'react-router-dom';
import type { StrapiApp } from '@strapi/strapi/admin';
import { ALL_SERVICES, ServiceSelect, useMdxServices } from './ServiceSelect';

type CollectionServiceSettings = {
  hasMdx: boolean;
  canConfigure?: boolean;
  schemaService?: string;
  viewService?: string;
};

const requests = new Map<string, Promise<CollectionServiceSettings>>();
const preferenceChange = 'strapi-mdx:page-service-change';

function endpoint(model: string) {
  return `/mdx/collection-service/${encodeURIComponent(model)}`;
}

function useCollectionService(model?: string) {
  const [loaded, setLoaded] = useState<{ model: string; data: CollectionServiceSettings }>();
  useEffect(() => {
    if (!model) return;
    let active = true;
    let request = requests.get(model);
    if (!request) {
      request = getFetchClient()
        .get<CollectionServiceSettings>(endpoint(model))
        .then(({ data }) => data)
        .finally(() => requests.delete(model));
      requests.set(model, request);
    }
    request
      .then((data) => {
        if (active) setLoaded({ model, data });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [model]);
  return loaded?.model === model ? loaded?.data : undefined;
}

function pageKey(userId: string | number | undefined, model: string, id?: string) {
  return userId == null
    ? undefined
    : `strapi-mdx:page-service:${JSON.stringify([userId, model, id ?? 'create'])}`;
}

function subscribePreference(listener: () => void) {
  window.addEventListener(preferenceChange, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(preferenceChange, listener);
    window.removeEventListener('storage', listener);
  };
}

export function writePageService(
  userId: string | number | undefined,
  model: string,
  id: string | undefined,
  value: string
) {
  const key = pageKey(userId, model, id);
  if (!key) return;
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    return;
  }
  window.dispatchEvent(new Event(preferenceChange));
}

function usePagePreference(model?: string, id?: string, userId?: string | number) {
  const key = model && pageKey(userId, model, id);
  const service = useSyncExternalStore(
    subscribePreference,
    () => {
      try {
        return key ? window.localStorage.getItem(key) ?? undefined : undefined;
      } catch {
        return undefined;
      }
    },
    () => undefined
  );
  return service;
}

export function usePageService(model?: string, id?: string, userId?: string | number) {
  const settings = useCollectionService(model);
  const service = usePagePreference(model, id, userId);
  return { service, viewService: settings?.viewService, schemaService: settings?.schemaService };
}

function PageServiceSelect({
  model,
  id,
  services,
  settings,
}: {
  model: string;
  id?: string;
  services: NonNullable<ReturnType<typeof useMdxServices>>;
  settings: CollectionServiceSettings;
}) {
  const userId = useAuth('MdxPageService', ({ user }) => user?.id);
  const service = usePagePreference(model, id, userId);
  const selected = [service, settings.viewService, settings.schemaService].find(
    (value) => value === ALL_SERVICES || services.some((item) => item.id === value)
  );
  return (
    <Field.Root name="mdx-page-service">
      <ServiceSelect
        services={services}
        value={selected ?? ALL_SERVICES}
        label="Сервис MDX"
        onChange={(value) => writePageService(userId, model, id, value)}
      />
      {service && (
        <Button
          type="button"
          variant="tertiary"
          onClick={() => writePageService(userId, model, id, '')}
        >
          Сбросить выбор
        </Button>
      )}
    </Field.Root>
  );
}

export function usePageServiceId() {
  const { id, origin } = useParams<{ id: string; origin: string }>();
  return origin ? `clone:${origin}` : id === 'create' ? undefined : id;
}

function PageServicePanel({ model }: { model: string }) {
  const id = usePageServiceId();
  const services = useMdxServices();
  const settings = useCollectionService(services && services.length > 1 ? model : undefined);
  if (!services || !settings?.hasMdx) return null;
  return {
    id: 'mdx-page-service',
    title: 'Сервис MDX',
    content: <PageServiceSelect model={model} id={id} services={services} settings={settings} />,
  };
}

const INHERIT = '__inherit__';

function ViewServiceSettings() {
  const { slug } = useParams<{ slug: string }>();
  const services = useMdxServices();
  const settings = useCollectionService(services && services.length > 1 ? slug : undefined);
  const { toggleNotification } = useNotification();
  const [saved, setSaved] = useState<string>();
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  if (!slug || !services || !settings?.hasMdx || !settings.canConfigure) return null;
  const current = saved ?? settings.viewService ?? INHERIT;
  const selected = draft ?? current;
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await getFetchClient().put(endpoint(slug), {
        service: selected === INHERIT ? null : selected,
      });
      setSaved(selected);
      setDraft(undefined);
      toggleNotification({ type: 'success', message: 'Сервис MDX сохранён' });
    } catch {
      toggleNotification({ type: 'danger', message: 'Не удалось сохранить сервис MDX' });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Box paddingLeft={10} paddingRight={10} paddingBottom={8} minWidth={0}>
      <Box
        background="neutral0"
        borderColor="neutral150"
        hasRadius
        padding={6}
        shadow="filterShadow"
      >
        <form onSubmit={save}>
          <Flex alignItems="end" gap={4}>
            <Field.Root name="mdx-view-service">
              <Field.Label>Сервис MDX</Field.Label>
              <ServiceSelect
                services={services}
                value={selected}
                onChange={setDraft}
                label="Сервис MDX"
                inheritOption={{ value: INHERIT, label: 'По настройке типа контента' }}
                disabled={saving}
              />
            </Field.Root>
            <Button type="submit" loading={saving} disabled={selected === current}>
              Сохранить
            </Button>
          </Flex>
        </form>
      </Box>
    </Box>
  );
}

export function withMdxViewSettings(routes: RouteObject[]): RouteObject[] {
  return routes.map((route) => {
    if (route.path !== 'content-manager/*' || !route.children) return route;
    return {
      ...route,
      children: route.children.map((child) => {
        const ConfigurationPage = child.Component;
        if (child.path !== ':collectionType/:slug/configurations/edit' || !ConfigurationPage)
          return child;
        return {
          ...child,
          Component: function MdxEditConfiguration() {
            const { slug } = useParams();
            return (
              <>
                <ConfigurationPage />
                <ViewServiceSettings key={slug} />
              </>
            );
          },
        };
      }),
    };
  });
}

export function registerCollectionService(app: StrapiApp) {
  const apis = app.getPlugin('content-manager')?.apis as
    | {
        addEditViewSidePanel?: (panels: (typeof PageServicePanel)[]) => void;
      }
    | undefined;
  apis?.addEditViewSidePanel?.([PageServicePanel]);
}
