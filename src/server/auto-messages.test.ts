import { describe, expect, it } from "vitest";
import { fillAuto, textSettingKey } from "./auto-messages";

describe("fillAuto", () => {
  it("fills placeholders", () => {
    expect(fillAuto("Встреча {дата}.", { дата: "завтра, 6 ноября" })).toBe(
      "Встреча завтра, 6 ноября.",
    );
  });

  it("drops an optional part whose placeholder is empty", () => {
    const t = "Сейчас нерабочее время[ (мы на связи {часы})], менеджер напишет.";
    expect(fillAuto(t, { часы: "" })).toBe("Сейчас нерабочее время, менеджер напишет.");
    expect(fillAuto(t, { часы: "10–23" })).toBe(
      "Сейчас нерабочее время (мы на связи 10–23), менеджер напишет.",
    );
  });

  it("keeps unknown braces and keeps line breaks", () => {
    expect(fillAuto("{x}\nВторая строка", {})).toBe("{x}\nВторая строка");
  });
});

describe("textSettingKey", () => {
  it("keeps the out-of-hours reply in the CRM setting", () => {
    expect(textSettingKey("offhours")).toBe("crm_offhours_text");
    expect(textSettingKey("received")).toBe("auto_text_received");
  });
});
