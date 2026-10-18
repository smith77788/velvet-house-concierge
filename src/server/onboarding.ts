import { dbAvailable, ensureSchema, sql } from "./db";

/**
 * The path a person wants to use right now. This is deliberately not an
 * authorization role: choosing "model" or "agency" only changes navigation.
 * Listing ownership, staff access and private catalogue access are checked by
 * their existing server-side boundaries.
 */
export type OnboardingPersona = "client" | "model" | "agency";

const PERSONAS = new Set<OnboardingPersona>(["client", "model", "agency"]);

let ready: Promise<void> | null = null;

function ensureOnboardingSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await ensureSchema();
      await sql()`
        CREATE TABLE IF NOT EXISTS bot_onboarding (
          tg_user_id BIGINT PRIMARY KEY,
          persona TEXT NOT NULL CHECK (persona IN ('client', 'model', 'agency')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await sql()`;
        CREATE INDEX IF NOT EXISTS idx_bot_onboarding_persona
        ON bot_onboarding(persona)
      `;
    })().catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

export function isOnboardingPersona(value: unknown): value is OnboardingPersona {
  return typeof value === "string" && PERSONAS.has(value as OnboardingPersona);
}

/** Null means that the person has not chosen a path yet. */
export async function getOnboardingPersona(userId: number): Promise<OnboardingPersona | null> {
  if (!dbAvailable()) return null;
  await ensureOnboardingSchema();
  const [row] = await sql()<{ persona: string }[]>`
    SELECT persona FROM bot_onboarding WHERE tg_user_id = ${userId}
  `;
  return isOnboardingPersona(row?.persona) ? row.persona : null;
}

/** Persist a navigation preference without granting any capability. */
export async function setOnboardingPersona(
  userId: number,
  persona: OnboardingPersona,
): Promise<void> {
  if (!isOnboardingPersona(persona)) throw new Error("INVALID_ONBOARDING_PERSONA");
  if (!dbAvailable()) return;
  await ensureOnboardingSchema();
  await sql()`
    INSERT INTO bot_onboarding (tg_user_id, persona)
    VALUES (${userId}, ${persona})
    ON CONFLICT (tg_user_id) DO UPDATE
      SET persona = EXCLUDED.persona, updated_at = now()
  `;
}

export async function clearOnboardingPersona(userId: number): Promise<void> {
  if (!dbAvailable()) return;
  await ensureOnboardingSchema();
  await sql()`DELETE FROM bot_onboarding WHERE tg_user_id = ${userId}`;
}
