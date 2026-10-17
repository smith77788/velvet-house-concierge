import { z } from "zod";
import { isDayKey } from "./calendar";

export const conciergeLegSchema = z
  .object({
    city: z.string().trim().min(1).max(80),
    date: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine(isDayKey),
  })
  .strict();

export type ConciergeLeg = z.infer<typeof conciergeLegSchema>;

/** Structured matching context handed from quick match to the concierge. */
export const conciergeBriefSchema = z
  .object({
    city: z.string().trim().max(80).nullish(),
    date: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullish(),
    budget: z.string().trim().max(120).nullish(),
    services: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
    /** Ordered city/date legs for a single multi-city request. */
    legs: z.array(conciergeLegSchema).max(6).optional(),
    locale: z.enum(["ru", "en", "ar"]).default("ru"),
  })
  .strict();

export type ConciergeBrief = z.infer<typeof conciergeBriefSchema>;

/** Drop empty values and reject malformed legacy rows before rendering them. */
export function normalizeConciergeBrief(value: unknown): ConciergeBrief | null {
  const parsed = conciergeBriefSchema.safeParse(value);
  if (!parsed.success) return null;
  const brief = parsed.data;
  const legs = (brief.legs ?? [])
    .map((leg) => ({ city: leg.city.trim().toLowerCase(), date: leg.date }))
    .filter(
      (leg, index, all) =>
        all.findIndex((item) => item.city === leg.city && item.date === leg.date) === index,
    );
  return {
    city: brief.city || null,
    date: brief.date || null,
    budget: brief.budget || null,
    services: [...new Set(brief.services.map((service) => service.trim()).filter(Boolean))],
    ...(legs.length ? { legs } : {}),
    locale: brief.locale,
  };
}

export function hasConciergeBrief(brief: ConciergeBrief | null | undefined): boolean {
  return Boolean(
    brief &&
      (brief.city ||
        brief.date ||
        brief.budget ||
        brief.services.length > 0 ||
        (brief.legs?.length ?? 0) > 0),
  );
}
