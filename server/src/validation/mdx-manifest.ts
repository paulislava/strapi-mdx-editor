type ValueDescription = { value: string | number | boolean; description: string };

type Attribute = Record<string, unknown> & {
  name: string;
  description?: string;
  required?: boolean;
  possibleValues?: unknown[];
  valueDescriptions?: ValueDescription[];
};

type DocumentedComponent = { description: string; attributes: Attribute[] };
type Component = Attribute[] | DocumentedComponent;
export type MdxManifest = Record<string, Component>;

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isAttributes(value: unknown): value is Attribute[] {
  return (
    Array.isArray(value) &&
    value.every(
      (prop) =>
        isRecord(prop) &&
        typeof prop.name === 'string' &&
        (prop.description === undefined || typeof prop.description === 'string') &&
        (prop.required === undefined || typeof prop.required === 'boolean') &&
        (prop.possibleValues === undefined || Array.isArray(prop.possibleValues)) &&
        (prop.valueDescriptions === undefined ||
          isValueDescriptions(prop.valueDescriptions, prop.possibleValues))
    )
  );
}

function isValueDescriptions(labels: unknown, possibleValues: unknown): boolean {
  return (
    Array.isArray(labels) &&
    labels.every(
      (label) =>
        isRecord(label) &&
        typeof label.description === 'string' &&
        ['string', 'number', 'boolean'].includes(typeof label.value) &&
        Array.isArray(possibleValues) &&
        possibleValues.includes(label.value)
    )
  );
}

/** Accept both legacy lists of props and components that include documentation. */
export function isMdxManifest(value: unknown): value is MdxManifest {
  return (
    isRecord(value) &&
    Object.values(value).every(
      (component) =>
        isAttributes(component) ||
        (isRecord(component) &&
          typeof component.description === 'string' &&
          isAttributes(component.attributes))
    )
  );
}

function mergeComponents(previous: Component, current: Component): Component {
  const previousProps = Array.isArray(previous) ? previous : previous.attributes;
  const currentProps = Array.isArray(current) ? current : current.attributes;
  const props = [...previousProps, ...currentProps];
  const description =
    (Array.isArray(current) ? undefined : current.description) ??
    (Array.isArray(previous) ? undefined : previous.description);
  if (
    description === undefined &&
    !props.some(
      (prop) => prop.required !== undefined || prop.description || prop.valueDescriptions?.length
    )
  ) {
    return props;
  }

  const attributes = new Map<string, Attribute>();

  for (const prop of props) {
    const existing = attributes.get(prop.name);
    if (!existing) {
      attributes.set(prop.name, prop);
      continue;
    }

    const merged = { ...existing, ...prop };
    for (const key of ['possibleTypes', 'possibleValues'] as const) {
      const before = existing[key];
      const after = prop[key];
      if (Array.isArray(before) && Array.isArray(after))
        merged[key] = [...new Set([...before, ...after])];
    }
    if (existing.valueDescriptions && prop.valueDescriptions) {
      const labels = [...existing.valueDescriptions, ...prop.valueDescriptions];
      merged.valueDescriptions = [...new Map(labels.map((label) => [label.value, label])).values()];
    }
    attributes.set(prop.name, merged);
  }

  const merged = [...attributes.values()];
  return description === undefined ? merged : { description, attributes: merged };
}

export function mergeMdxManifests(manifests: (MdxManifest | null)[]): MdxManifest {
  const components = new Map<string, Component>();
  for (const manifest of manifests) {
    for (const [name, component] of Object.entries(manifest ?? {})) {
      const previous = components.get(name);
      components.set(name, previous ? mergeComponents(previous, component) : component);
    }
  }

  return Object.fromEntries(components);
}
