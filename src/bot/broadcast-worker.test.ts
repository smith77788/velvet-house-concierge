import { describe, expect, it } from "vitest";
import { broadcastMessage, OPT_OUT } from "./broadcast-worker";

describe("broadcastMessage", () => {
  it("escapes the owner's text and always offers a way out", () => {
    const m = broadcastMessage(
      { text: "Новые анкеты <b>сегодня</b> & завтра", button: "catalog" },
      "https://tc.example",
    );
    expect(m.text).toBe("Новые анкеты &lt;b&gt;сегодня&lt;/b&gt; &amp; завтра");
    const rows = m.kb.inline_keyboard.flat();
    expect(rows[0]).toMatchObject({ web_app: { url: "https://tc.example/profiles" } });
    expect(rows.at(-1)).toMatchObject({ callback_data: OPT_OUT });
  });

  it("drops the app button without a https app url", () => {
    const m = broadcastMessage({ text: "x", button: "premium" }, "");
    expect(m.kb.inline_keyboard.flat()).toHaveLength(1);
  });
});
