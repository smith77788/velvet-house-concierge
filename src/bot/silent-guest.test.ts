import { describe, expect, it } from "vitest";
import { silentNudge } from "./silent-guest";
import { CHOICE_RE } from "./client-choices";

const base = {
  leadId: "11111111-1111-4111-8111-111111111111",
  clientId: "0b5c2c1e-1b2a-4c3d-9e8f-0123456789ab",
  tgUserId: 7,
};

describe("follow-up for a guest who went quiet", () => {
  it("names the request and offers the one-tap answers", () => {
    const n = silentNudge({ ...base, profileName: "Анна", city: "moscow", locale: "ru" });
    expect(n.text).toContain("всё ещё открыта");
    expect(n.text).toContain("Анна · ");
    expect(n.text).toContain("закроем заявку");
    const buttons = n.keyboard.inline_keyboard.flat() as { callback_data: string }[];
    expect(buttons).toHaveLength(3);
    for (const b of buttons) expect(CHOICE_RE.exec(b.callback_data)?.[2]).toBe(base.clientId);
  });

  it("works without a profile and escapes what the guest typed", () => {
    const n = silentNudge({ ...base, profileName: "<b>x", city: null, locale: "en" });
    expect(n.text).toContain("&lt;b&gt;x");
    const bare = silentNudge({ ...base, profileName: null, city: null, locale: "ar" });
    expect(bare.text).not.toContain("<b>");
  });
});
