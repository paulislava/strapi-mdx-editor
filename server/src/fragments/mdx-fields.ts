import type { Core } from '@strapi/strapi';

type Attributes = Record<string, any> | undefined;
export type FieldPath = (string | number)[];
export type MdxField = { path: FieldPath; value: string };
type Population = Record<string, unknown>;
type Entry = Record<string, unknown>;

// Strapi normalizes the declared customField type to richtext at runtime.
export const isMdxAttribute = (attribute: unknown): boolean =>
  !!attribute &&
  typeof attribute === 'object' &&
  (attribute as { customField?: string }).customField === 'plugin::mdx.mdx';

export function getMdxFieldPopulation(
  strapi: Core.Strapi,
  attributes: Attributes,
  ancestorComponents = new Set<string>()
): {
  hasMdx: boolean;
  populate: Population;
} {
  let hasMdx = false;
  const populate: Population = {};
  const componentPopulation = (uid: Parameters<Core.Strapi['getModel']>[0]) =>
    ancestorComponents.has(uid)
      ? { hasMdx: false, populate: {} }
      : getMdxFieldPopulation(
          strapi,
          strapi.getModel(uid)?.attributes,
          new Set([...ancestorComponents, uid])
        );

  for (const [name, attribute] of Object.entries(attributes ?? {})) {
    if (isMdxAttribute(attribute)) hasMdx = true;

    if (attribute?.type === 'component') {
      const child = componentPopulation(attribute.component);
      if (child.hasMdx) {
        hasMdx = true;
        populate[name] = { populate: child.populate };
      }
    }

    if (attribute?.type === 'dynamiczone') {
      const on: Population = {};
      let zoneHasMdx = false;
      for (const uid of attribute.components) {
        const child = componentPopulation(uid);
        zoneHasMdx ||= child.hasMdx;
        // Keep all component IDs in their original order for validation paths.
        on[uid] = child.hasMdx ? { populate: child.populate } : { fields: ['id'] };
      }
      if (zoneHasMdx) {
        hasMdx = true;
        populate[name] = { on };
      }
    }
  }

  return { hasMdx, populate };
}

function asEntry(value: unknown): Entry | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Entry) : undefined;
}

/** Strapi updates component fields by ID but replaces repeatable membership with the incoming array. */
export function mergeMdxPublicationData(
  strapi: Core.Strapi,
  attributes: Attributes,
  current: Entry | null,
  incoming: Entry
): Entry {
  const merged = { ...current, ...incoming };

  for (const [name, attribute] of Object.entries(attributes ?? {})) {
    const patch = incoming[name];
    if (patch === undefined) {
      merged[name] = current?.[name];
      continue;
    }
    if (attribute?.type !== 'component' && attribute?.type !== 'dynamiczone') continue;

    const isZone = attribute.type === 'dynamiczone';
    const getUid = (entry: Entry) => {
      const uid = isZone ? entry.__component : attribute.component;
      return typeof uid === 'string' && (!isZone || attribute.components.includes(uid))
        ? (uid as Parameters<Core.Strapi['getModel']>[0])
        : undefined;
    };
    const getKey = (entry: Entry) => {
      const uid = getUid(entry);
      const { id } = entry;
      return uid && (typeof id === 'number' || typeof id === 'string') ? `${uid}:${id}` : undefined;
    };

    const stored = current?.[name];
    const previous = new Map<string, Entry>();
    for (const value of Array.isArray(stored) ? stored : [stored]) {
      const entry = asEntry(value);
      const key = entry && getKey(entry);
      if (key) previous.set(key, entry);
    }

    const mergeComponent = (value: unknown) => {
      const entry = asEntry(value);
      const key = entry && getKey(entry);
      const existing = key && previous.get(key);
      return existing
        ? mergeMdxPublicationData(
            strapi,
            strapi.getModel(getUid(entry))?.attributes,
            existing,
            entry
          )
        : value;
    };
    merged[name] = Array.isArray(patch) ? patch.map(mergeComponent) : mergeComponent(patch);
  }

  return merged;
}

export function findMdxFields(
  strapi: Core.Strapi,
  attributes: Attributes,
  data: unknown,
  includeRelations = false
): MdxField[] {
  const fields: MdxField[] = [];
  const ancestors = new Set<object>();

  function collect(schema: Attributes, value: unknown, path: FieldPath) {
    if (!schema || !value || typeof value !== 'object' || ancestors.has(value)) return;
    ancestors.add(value);

    for (const [name, attribute] of Object.entries(schema)) {
      if (includeRelations && attribute?.private) continue;
      const child = (value as Record<string, unknown>)[name];
      if (child === undefined || child === null) continue;

      const childPath = [...path, name];
      if (isMdxAttribute(attribute) && typeof child === 'string' && child.trim()) {
        fields.push({ path: childPath, value: child });
      }

      if (attribute?.type === 'component' || (includeRelations && attribute?.type === 'relation')) {
        const uid = attribute.component ?? attribute.target;
        const childSchema =
          typeof uid === 'string'
            ? strapi.getModel(uid as Parameters<Core.Strapi['getModel']>[0])?.attributes
            : undefined;
        if (Array.isArray(child)) {
          child.forEach((item, index) => collect(childSchema, item, [...childPath, index]));
        } else {
          collect(childSchema, child, childPath);
        }
      }

      if (attribute?.type === 'dynamiczone' && Array.isArray(child)) {
        child.forEach((item, index) => {
          const uid = item?.__component;
          if (uid && attribute.components.includes(uid)) {
            collect(strapi.getModel(uid)?.attributes, item, [...childPath, index]);
          }
        });
      }
    }

    ancestors.delete(value);
  }

  if (Array.isArray(data)) {
    data.forEach((item, index) => collect(attributes, item, [index]));
  } else {
    collect(attributes, data, []);
  }

  return fields;
}
