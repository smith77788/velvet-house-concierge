export type BulkSelection = { scope: string; ids: ReadonlySet<string> };

export function currentBulkSelection(
  previous: BulkSelection,
  scope: string,
  visible: ReadonlySet<string> | null,
): BulkSelection {
  if (previous.scope !== scope) return { scope, ids: new Set() };
  if (!visible || [...previous.ids].every((id) => visible.has(id))) return previous;
  return { scope, ids: new Set([...previous.ids].filter((id) => visible.has(id))) };
}

export function sameBulkSnapshot(
  live: { ready: boolean; ids: ReadonlySet<string>; text: string } | null,
  selected: ReadonlySet<string>,
  text?: string,
): boolean {
  return !!live?.ready && live.ids === selected && (text === undefined || live.text === text);
}
