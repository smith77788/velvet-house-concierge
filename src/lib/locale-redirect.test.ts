import { describe, expect, it } from "vitest";
import { isAutomatedAgent, localeRedirectScript } from "./locale-redirect";

type Env = {
  href?: string;
  language?: string;
  userAgent?: string;
  saved?: string | null;
  framed?: boolean;
  telegramSession?: boolean;
  storageThrows?: boolean;
};

const CHROME = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130.0 Safari/537.36";

/** Runs the inline script against a fake window; returns the redirect target, if any. */
function run(env: Env): string | null {
  const href = env.href ?? "https://example.com/profiles";
  const url = new URL(href);
  let replaced: string | null = null;
  const storage = (value: string | null) => ({
    getItem: () => {
      if (env.storageThrows) throw new Error("blocked");
      return value;
    },
  });
  const win: Record<string, unknown> = {};
  win.parent = env.framed ? {} : win;
  const location = {
    href,
    search: url.search,
    hash: url.hash,
    replace: (to: string) => {
      replaced = to;
    },
  };
  const navigator = { language: env.language ?? "en-US", userAgent: env.userAgent ?? CHROME };
  new Function(
    "window",
    "location",
    "navigator",
    "localStorage",
    "sessionStorage",
    "URL",
    localeRedirectScript("vh_locale"),
  )(
    win,
    location,
    navigator,
    storage(env.saved ?? null),
    storage(env.telegramSession ? "{}" : null),
    URL,
  );
  return replaced;
}

describe("early language redirect", () => {
  it("sends an English browser to ?lang=en, keeping query and hash", () => {
    expect(run({ href: "https://example.com/profiles?city=dubai#top" })).toBe(
      "https://example.com/profiles?city=dubai&lang=en#top",
    );
    expect(run({ language: "ar-AE" })).toBe("https://example.com/profiles?lang=ar");
  });

  it("stays on Russian and unknown languages", () => {
    expect(run({ language: "ru-RU" })).toBeNull();
    expect(run({ language: "de-DE" })).toBeNull();
    expect(run({ language: "" })).toBeNull();
  });

  it("prefers the saved choice, including an explicit Russian", () => {
    expect(run({ saved: "ru" })).toBeNull();
    expect(run({ saved: "ar", language: "ru-RU" })).toBe("https://example.com/profiles?lang=ar");
    expect(run({ saved: "xx", language: "en-GB" })).toBe("https://example.com/profiles?lang=en");
  });

  it("never touches a URL that already has a language (no loops)", () => {
    expect(run({ href: "https://example.com/?lang=en" })).toBeNull();
    expect(run({ href: "https://example.com/?lang=ru" })).toBeNull();
    expect(run({ href: "https://example.com/?lang=zz" })).toBeNull();
  });

  it("leaves Telegram, frames and crawlers to the URL language", () => {
    expect(run({ href: "https://example.com/#tgWebAppData=x" })).toBeNull();
    expect(run({ telegramSession: true })).toBeNull();
    expect(run({ framed: true })).toBeNull();
    expect(run({ userAgent: "Mozilla/5.0 (compatible; Googlebot/2.1)" })).toBeNull();
    expect(run({ userAgent: "Mozilla/5.0 HeadlessChrome/130.0" })).toBeNull();
  });

  it("falls back to the browser language when storage is blocked", () => {
    expect(run({ storageThrows: true })).toBe("https://example.com/profiles?lang=en");
  });

  it("is safe to inline in a <script>", () => {
    expect(localeRedirectScript("vh_locale")).not.toMatch(/<\/script/i);
  });
});

describe("isAutomatedAgent", () => {
  it("spots crawlers and audit tools only", () => {
    expect(isAutomatedAgent("YandexBot/3.0")).toBe(true);
    expect(isAutomatedAgent("Chrome-Lighthouse")).toBe(true);
    expect(isAutomatedAgent(CHROME)).toBe(false);
  });
});
