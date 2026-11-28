import { describe, expect, it } from "vitest";
import {
  ADMIN_INIT_DATA_MAX_LENGTH,
  adminAuthInput,
  adminCreateProfileSchema,
  adminProfilePatchSchema,
  adminReorderPhotosSchema,
  adminSettingsInputSchema,
  previewAdminSettings,
} from "./admin.server";

const id = "00000000-0000-4000-8000-000000000001";

describe("admin input boundaries", () => {
  it("validates the trusted contact list for save and preview", () => {
    const parse = (value: string) =>
      adminSettingsInputSchema.safeParse({
        initData: "",
        values: { trusted_manager_contacts: value },
      });
    expect(parse("@manager_one\n@manager_two\n+79991234567").success).toBe(true);
    expect(parse("@manager_one\nhttps://evil.com/manager_two").success).toBe(false);
    expect(parse("").success).toBe(true);
  });
  it("caps Telegram initData before it reaches an admin handler", () => {
    expect(
      adminAuthInput.safeParse({ initData: "x".repeat(ADMIN_INIT_DATA_MAX_LENGTH) }).success,
    ).toBe(true);
    expect(
      adminAuthInput.safeParse({ initData: "x".repeat(ADMIN_INIT_DATA_MAX_LENGTH + 1) }).success,
    ).toBe(false);
  });

  it("rejects oversized profile text and unbounded lists", () => {
    expect(
      adminProfilePatchSchema.safeParse({
        initData: "",
        id,
        patch: { bio: "x".repeat(10_001) },
      }).success,
    ).toBe(false);
    expect(
      adminProfilePatchSchema.safeParse({
        initData: "",
        id,
        patch: { languages: Array.from({ length: 51 }, () => "en") },
      }).success,
    ).toBe(false);
  });

  it("lets the owner edit the public parameters, within sane bounds", () => {
    const patch = (p: Record<string, unknown>) =>
      adminProfilePatchSchema.safeParse({ initData: "", id, patch: p }).success;
    expect(
      patch({
        weight_kg: 54,
        bust: "2",
        measurements: "86-60-90",
        details: [{ label: "Тату", value: "нет" }],
      }),
    ).toBe(true);
    expect(patch({ weight_kg: null, bust: "", measurements: "", details: [] })).toBe(true);
    expect(patch({ weight_kg: 540 })).toBe(false);
    expect(patch({ measurements: "x".repeat(41) })).toBe(false);
    expect(patch({ details: [{ label: "Тату", value: "" }] })).toBe(false);
    expect(patch({ details: Array.from({ length: 13 }, () => ({ label: "a", value: "b" })) })).toBe(
      false,
    );
  });

  it("keeps create, settings and reorder payloads bounded", () => {
    expect(
      adminCreateProfileSchema.safeParse({
        initData: "",
        profile: {
          name: "Ann",
          age: 25,
          city_slug: "dubai",
          languages: [],
          interests: [],
          short_intro: "",
          bio: "",
          height_cm: null,
          availability: "available",
          travel_available: true,
          featured: false,
          status: "draft",
        },
      }).success,
    ).toBe(true);
    expect(
      adminSettingsInputSchema.safeParse({
        initData: "",
        values: { telegram: "x".repeat(16_385) },
      }).success,
    ).toBe(false);
    expect(
      adminReorderPhotosSchema.safeParse({
        initData: "",
        profileId: id,
        orderedIds: Array.from({ length: 1_001 }, () => id),
      }).success,
    ).toBe(false);
    expect(
      adminReorderPhotosSchema.safeParse({
        initData: "",
        profileId: id,
        orderedIds: [id, id],
      }).success,
    ).toBe(false);
  });

  it("requires UUID entity identifiers", () => {
    expect(adminProfilePatchSchema.safeParse({ initData: "", id: "1", patch: {} }).success).toBe(
      false,
    );
  });

  it("accepts distinct known cities with exactly one primary", () => {
    expect(
      adminProfilePatchSchema.safeParse({
        initData: "",
        id,
        patch: {
          locations: [
            { city_slug: "dubai", is_primary: true, sort_order: 0 },
            { city_slug: "abu-dhabi", is_primary: false, sort_order: 1 },
          ],
        },
      }).success,
    ).toBe(true);
    expect(
      adminProfilePatchSchema.safeParse({
        initData: "",
        id,
        patch: {
          locations: [
            { city_slug: "dubai", is_primary: true, sort_order: 0 },
            { city_slug: "dubai", is_primary: false, sort_order: 1 },
          ],
        },
      }).success,
    ).toBe(false);
  });

  it("returns a bounded redacted diff for settings confirmation", () => {
    const preview = previewAdminSettings(
      {
        club_payment_rub_details: "old bank details",
        telegram: "@old",
      },
      {
        club_payment_rub_details: "new bank details",
        telegram: "@new",
        unknown_key: "must be ignored",
      },
    );

    expect(preview.changedCount).toBe(2);
    expect(preview.changes).toEqual([
      {
        key: "club_payment_rub_details",
        before: "•••• (16 симв.)",
        after: "•••• (16 симв.)",
        sensitive: true,
      },
      { key: "telegram", before: "@old", after: "@new", sensitive: false },
    ]);
  });

  it("masks every wallet's payment details, not only roubles and generic crypto", () => {
    const preview = previewAdminSettings({}, { club_payment_usdt_details: "TXYZ-wallet" });
    expect(preview.changes).toEqual([
      {
        key: "club_payment_usdt_details",
        before: "—",
        after: "•••• (11 симв.)",
        sensitive: true,
      },
    ]);
  });
});
