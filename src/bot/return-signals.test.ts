import { describe, expect, it } from "vitest";
import { returnSignalText } from "./warm-signals";

describe("return signal text", () => {
  it("names repeat views, the screen now and the history", () => {
    const text = returnSignalText({
      clientId: "c",
      tgUserId: 5,
      name: "Иван <x>",
      username: "ivan",
      managerId: null,
      live: true,
      screenLabel: "Анкета",
      profileName: "Ева",
      views: ["Ева", "Мила"],
      repeatViews: [{ name: "Ева", times: 3 }],
      booking: true,
      visits7d: 4,
      hoursSincePrev: 26,
      leads: 0,
    });
    expect(text).toContain("Клиент снова в приложении");
    expect(text).toContain("Иван &lt;x&gt; @ivan");
    expect(text).toContain("анкета <b>Ева</b>");
    expect(text).toContain("Ева (уже 3 раза до этого)");
    expect(text).toContain("Смотрит впервые: Мила");
    expect(text).toContain("Открывал форму заявки");
    expect(text).toContain("Заходов за 7 дней: 4 · прошлый 1 дн. назад");
  });
});
