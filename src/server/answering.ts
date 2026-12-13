// Who is writing to a client right now. Bot and admin app run in one process,
// so a small in-memory map is enough: a manager who opens the reply field
// (bot «✍️ Ответить» or typing in the app) holds the mark for a few minutes,
// and the others see «@anna отвечает…» instead of answering the same guest.

export const ANSWERING_TTL_MS = 3 * 60_000;

type Mark = { managerId: number; name: string; until: number };

const marks = new Map<string, Mark>();

export function markAnswering(
  clientId: string,
  managerId: number,
  name: string,
  now = Date.now(),
): void {
  marks.set(clientId, { managerId, name, until: now + ANSWERING_TTL_MS });
}

/** The manager's answer went out: the client is free again. */
export function clearAnswering(clientId: string, managerId?: number): void {
  const m = marks.get(clientId);
  if (m && (managerId === undefined || m.managerId === managerId)) marks.delete(clientId);
}

/** Clear only the exact draft mark observed before starting an asynchronous reply. */
export function captureAnsweringClear(clientId: string, managerId: number): () => void {
  const captured = marks.get(clientId);
  return () => {
    if (captured?.managerId === managerId && marks.get(clientId) === captured)
      marks.delete(clientId);
  };
}

/** Someone other than `exceptId` writing to this client now, or null. */
export function answeringNow(
  clientId: string,
  exceptId?: number,
  now = Date.now(),
): { managerId: number; name: string } | null {
  const m = marks.get(clientId);
  if (!m) return null;
  if (m.until <= now) {
    marks.delete(clientId);
    return null;
  }
  return m.managerId === exceptId ? null : { managerId: m.managerId, name: m.name };
}

/** Every live mark, for the admin app's inbox: client id → manager name. */
export function answeringAll(
  now = Date.now(),
): Record<string, { managerId: number; name: string }> {
  const out: Record<string, { managerId: number; name: string }> = {};
  for (const [id, m] of marks) {
    if (m.until <= now) marks.delete(id);
    else out[id] = { managerId: m.managerId, name: m.name };
  }
  return out;
}
