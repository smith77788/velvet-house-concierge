import { describe, expect, it } from "vitest";
import { createIntentCapsule, upsertIntentField } from "@/server/intent-capsule";
import { briefKeyboard, briefText } from "./intent-capsule";

const APP = "https://app.example";

function activeCapsule() {
  const now = new Date();
  let capsule = createIntentCapsule({ ownerKey: "telegram:42", now, id: "intent-test-1234" });
  capsule = upsertIntentField(capsule, {
    expectedRevision: capsule.revision,
    value: { kind: "city", citySlug: "dubai" },
    source: "user",
    visibility: "shared",
    confidence: 1,
    now,
  });
  return capsule;
}

describe("bot private brief surface", () => {
  it("starts with one consent action and does not expose app links before consent", () => {
    const keyboard = briefKeyboard("ru", APP, null);
    expect(keyboard.inline_keyboard).toEqual([
      [{ text: "Включить приватный бриф", callback_data: "brief:consent" }],
    ]);
    expect(briefText("ru", null)).toContain("Сохраните город и язык");
    expect(JSON.stringify(keyboard)).not.toContain(APP);
  });

  it("keeps the Telegram brief aligned with the app and offers compact follow-up controls", () => {
    const capsule = activeCapsule();
    const keyboard = briefKeyboard("en", APP, capsule);
    const buttons = keyboard.inline_keyboard.flat();
    expect(buttons.some((button) => "web_app" in button && button.web_app?.url === APP)).toBe(true);
    expect(
      buttons.some((button) => "callback_data" in button && button.callback_data === "brief:off"),
    ).toBe(false);
    expect(
      buttons.some(
        (button) => "callback_data" in button && button.callback_data?.startsWith("brief:lang:"),
      ),
    ).toBe(true);
    expect(briefText("en", capsule)).toContain("Dubai");
    expect(briefText("en", capsule)).toContain("Active until");
  });
});
