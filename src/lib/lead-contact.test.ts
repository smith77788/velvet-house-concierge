import { describe, expect, it } from "vitest";
import { isUrgent, leadContactLinks, waitingFor } from "./lead-contact";

describe("lead contact links", () => {
  it("opens Telegram by @username", () => {
    expect(leadContactLinks({ method: "telegram", contact: "@john_doe" })).toEqual([
      { kind: "telegram", label: "Telegram", href: "https://t.me/john_doe" },
    ]);
  });

  it("prefers the method the client chose for a phone number", () => {
    const links = leadContactLinks({ method: "whatsapp", contact: "+7 (999) 123-45-67" });
    expect(links.map((l) => l.href)).toEqual(["https://wa.me/79991234567", "tel:+79991234567"]);
  });

  it("adds the signed-in Telegram account first and never repeats a link", () => {
    const links = leadContactLinks({
      method: "telegram",
      contact: "@anna_k",
      tg_username: "anna_k",
    });
    expect(links).toHaveLength(1);
  });

  it("handles e-mail and junk", () => {
    expect(leadContactLinks({ method: "email", contact: "a@b.co" })[0].href).toBe("mailto:a@b.co");
    expect(leadContactLinks({ method: "phone", contact: "позвоните вечером" })).toEqual([]);
  });

  it("tells how long the client has been waiting", () => {
    const now = Date.parse("2026-10-13T12:00:00Z");
    expect(waitingFor("2026-10-13T11:55:00Z", now)).toBe("5 мин");
    expect(waitingFor("2026-10-13T09:50:00Z", now)).toBe("2 ч 10 мин");
    expect(waitingFor("2026-10-10T12:00:00Z", now)).toBe("3 дн");
    expect(isUrgent("2026-10-13T11:50:00Z", now)).toBe(false);
    expect(isUrgent("2026-10-13T11:40:00Z", now)).toBe(true);
  });
});
