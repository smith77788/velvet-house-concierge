import { z } from "zod";
import { dbAvailable, sql } from "./db";
import { ensureRequestRoomSchema, type RequestRoomState } from "./request-room";

/**
 * Minimal owner-scoped projection for the bot. It intentionally excludes
 * commitment amounts, payment references, notes and manager-only evidence.
 */
export type RequestRoomBotStatus = {
  id: string;
  state: RequestRoomState;
  version: number;
  profileName: string;
  city: string;
  updatedAt: string;
};

const snapshot = z.object({
  profileName: z.string().trim().min(1).max(120),
  city: z.string().trim().min(1).max(120),
});

type RoomStatusRow = {
  id: string;
  state: RequestRoomState;
  version: number;
  snapshot: unknown;
  updated_at: string | Date;
};

export async function listRequestRoomBotStatuses(
  actorId: number,
  limit = 5,
): Promise<RequestRoomBotStatus[]> {
  if (!Number.isSafeInteger(actorId) || actorId <= 0) return [];
  if (!dbAvailable()) return [];
  await ensureRequestRoomSchema();
  const safeLimit = Math.max(1, Math.min(10, Math.trunc(limit)));
  const client = sql();
  const rows = await client<RoomStatusRow[]>`
    SELECT id, state, version, snapshot, updated_at
    FROM request_rooms
    WHERE actor_tg_id = ${actorId}
    ORDER BY updated_at DESC, id DESC
    LIMIT ${safeLimit}`;
  return rows.flatMap((row) => {
    // Stored via JSON.stringify, so the JSONB value may come back as text.
    let raw = row.snapshot;
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch {
        return [];
      }
    }
    const parsed = snapshot.safeParse(raw);
    if (!parsed.success) return [];
    return [
      {
        id: row.id,
        state: row.state,
        version: row.version,
        profileName: parsed.data.profileName,
        city: parsed.data.city,
        updatedAt: new Date(row.updated_at).toISOString(),
      },
    ];
  });
}
