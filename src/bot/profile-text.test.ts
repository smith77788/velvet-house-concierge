import { describe, expect, it } from "vitest";
import { DESCRIPTION_MAX, SHORT_MAX, profileTexts } from "./profile-text";

describe("bot profile texts", () => {
  it("fit Telegram's limits and keep the project's rules", () => {
    for (const lang of ["ru", "en"] as const) {
      const t = profileTexts(lang);
      expect(t.description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
      expect(t.short.length).toBeLessThanOrEqual(SHORT_MAX);
      expect(t.description).toMatch(/18\+/);
      expect(t.short).toMatch(/18\+/);
      expect(`${t.description} ${t.short}`).not.toMatch(/rasputin|velvet|golden dolls|интим|sex/i);
    }
  });
});
