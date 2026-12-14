/** A manifest maps component names to their prop definitions. */
export function isMdxManifest(value: unknown): value is Record<string, unknown[]> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    Object.values(value).every(
      (props) =>
        Array.isArray(props) &&
        props.every(
          (prop) =>
            prop &&
            typeof prop === 'object' &&
            typeof prop.name === 'string' &&
            (prop.possibleValues === undefined || Array.isArray(prop.possibleValues))
        )
    )
  );
}
