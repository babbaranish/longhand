/** Enough for a whole book's paragraphs. The oldest goes first. */
const LIMIT = 20_000;

/** Results keyed by a paragraph's text, so an edit only costs the paragraph it touched. */
export function remember<T>(cache: Map<string, T>, text: string, work: () => T): T {
  const known = cache.get(text);
  if (known !== undefined) return known;
  const value = work();
  if (cache.size >= LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(text, value);
  return value;
}
