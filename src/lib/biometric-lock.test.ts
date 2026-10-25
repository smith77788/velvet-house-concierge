import { describe, expect, it } from "vitest";
import {
  AWAY_MS,
  BIO_LOCK_SCRIPT,
  LOCK_STORAGE_KEY,
  kindOf,
  shouldFailOpen,
  shouldRelock,
} from "./biometric-lock";

describe("biometric lock", () => {
  it("asks again only after a real absence, and only when on", () => {
    expect(shouldRelock(true, AWAY_MS + 1)).toBe(true);
    expect(shouldRelock(true, 5_000)).toBe(false);
    expect(shouldRelock(false, AWAY_MS * 10)).toBe(false);
  });

  it("fails open when an enabled lock loses biometric capability or permission", () => {
    expect(shouldFailOpen(true, false, true)).toBe(true);
    expect(shouldFailOpen(true, true, false)).toBe(true);
    expect(shouldFailOpen(true, true, true)).toBe(false);
    expect(shouldFailOpen(false, false, false)).toBe(false);
  });

  it("knows the kinds Telegram reports", () => {
    expect(kindOf("face")).toBe("face");
    expect(kindOf("finger")).toBe("finger");
    expect(kindOf(undefined)).toBe("unknown");
  });

  it("covers the page before paint only inside Telegram with the switch on", () => {
    const run = (stored: string | null, hash: string) => {
      const classes = new Set<string>();
      const env = {
        localStorage: { getItem: (k: string) => (k === LOCK_STORAGE_KEY ? stored : null) },
        sessionStorage: { getItem: () => null },
        location: { hash, search: "" },
        document: { documentElement: { classList: { add: (c: string) => classes.add(c) } } },
      };
      const win = { parent: null as unknown };
      win.parent = win;
      new Function(
        "localStorage",
        "sessionStorage",
        "location",
        "document",
        "window",
        BIO_LOCK_SCRIPT,
      )(env.localStorage, env.sessionStorage, env.location, env.document, win);
      return classes.has("bio-locked");
    };
    expect(run("1", "#tgWebAppData=x")).toBe(true);
    expect(run(null, "#tgWebAppData=x")).toBe(false);
    expect(run("1", "")).toBe(false);
  });
});
