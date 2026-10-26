import { describe, expect, it } from "vitest";
import { DESCRIPTION_MAX, SHORT_MAX, isStaleProfileText, profileTexts } from "./profile-text";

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

  it("never offer deleting data, and replace older texts that did", () => {
    for (const lang of ["ru", "en"] as const) {
      const t = profileTexts(lang);
      expect(`${t.description} ${t.short}`).not.toMatch(/forget|удал|delete|erase/i);
      expect(isStaleProfileText(t.description)).toBe(false);
    }
    expect(
      isStaleProfileText(
        "✦ Конфиденциально: ваши данные видят только менеджеры, удалить их можно командой /forget",
      ),
    ).toBe(true);
  });
});
