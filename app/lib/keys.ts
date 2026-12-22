/**
 * Pairs each item with a React key derived from its content, made unique when
 * items repeat ("Phone", "Phone#2"). Stable across re-renders of the same data
 * and independent of position, unlike array-index keys.
 */
export function withContentKeys<T>(items: readonly T[], keyOf: (item: T) => string): { key: string; item: T }[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = keyOf(item);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: n === 1 ? base : `${base}#${n}`, item };
  });
}
