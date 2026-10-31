import { describe, expect, it } from "vitest";
import { publicBotId } from "./bot-id";
import { contentSecurityPolicy } from "./csp";

describe("website sign-in", () => {
  it("takes only the public numeric id from the token", () => {
    expect(publicBotId("1234567890:AAH-secret_part")).toBe(1234567890);
    expect(publicBotId("")).toBeNull();
    expect(publicBotId(undefined)).toBeNull();
    expect(publicBotId("not-a-token")).toBeNull();
  });

  it("lets the popup fallback reach oauth.telegram.org without allowing eval", () => {
    const csp = contentSecurityPolicy("n");
    expect(csp).toMatch(/connect-src [^;]*https:\/\/oauth\.telegram\.org/);
    expect(csp).not.toContain("unsafe-eval");
  });
});
