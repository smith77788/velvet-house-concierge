import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(fileURLToPath(new URL("./me.tsx", import.meta.url)), "utf8");

describe("Mini App profile hand-off", () => {
  it("does not close the Telegram WebApp after opening the bot", () => {
    expect(source).toContain("openExternal(`https://t.me/${bot}?start=profile`)");
    expect(source).not.toContain("tg()?.close()");
    expect(source).not.toContain("setTimeout(() => tg");
  });
});
