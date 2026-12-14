import { dbAvailable, heldProfilesWithChannelPost, sweepComplianceHolds } from "./db";

// Leader job for the 18+/consent gate (see ensurePublicationGate in db.ts).
// The database hides a profile the moment a record is cleared or revoked; this
// timer also catches records that simply expired, and removes the channel post
// of every profile the gate is holding back, so its name and photo do not stay
// public in the info channel either.

const holder = globalThis as typeof globalThis & {
  __vhcComplianceGateTimer?: ReturnType<typeof setInterval>;
};

/** One pass: apply expiries, then retract channel posts of held profiles. */
export async function runComplianceGate(): Promise<void> {
  if (!dbAvailable()) return;
  try {
    await sweepComplianceHolds();
    const held = await heldProfilesWithChannelPost();
    if (!held.length) return;
    const { retractAnnouncement } = await import("./channel");
    for (const id of held) await retractAnnouncement(id);
  } catch (e) {
    console.error("[compliance] gate run failed:", (e as Error).message);
  }
}

/** Start the gate timer once per process (leader only; idempotent). */
export function startComplianceGate(intervalMs = 10 * 60_000): void {
  if (holder.__vhcComplianceGateTimer) return;
  holder.__vhcComplianceGateTimer = setInterval(() => void runComplianceGate(), intervalMs);
  holder.__vhcComplianceGateTimer.unref?.();
  void runComplianceGate();
}
