/** The entry last visited in a list. Its index is kept for when an edit makes that entry disappear. */
export type ListCursor = { key: string; index: number } | null;

export function wrapIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return ((index % count) + count) % count;
}

export function cursorIndex(keys: readonly string[], cursor: ListCursor): number | null {
  if (!cursor) return null;
  // The stored index is right unless the list changed, which spares a scan of long lists.
  const index = keys[cursor.index] === cursor.key ? cursor.index : keys.indexOf(cursor.key);
  return index < 0 ? null : index;
}

/** Steps from the current entry or, once it is gone, from the place it left: nothing is skipped. */
export function stepCursor(keys: readonly string[], cursor: ListCursor, step: 1 | -1): number {
  const current = cursorIndex(keys, cursor);
  if (current != null) return wrapIndex(current + step, keys.length);
  const start = cursor?.index ?? 0;
  return wrapIndex(step > 0 ? start : start - 1, keys.length);
}
