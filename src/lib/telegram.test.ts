import { afterEach, describe, expect, it, vi } from "vitest";
import {
  confirmAction,
  externalLinkTarget,
  ensureBotCanWrite,
  requestReplyPermissionOnEntry,
  getInitData,
  invoiceIsOpen,
  openExternal,
  openInvoice,
  mainButtonLabel,
  inquiryPayloadKey,
  sendInquiry,
  serializeInquiry,
  type InquiryPayload,
  waitForInitData,
} from "./telegram";

const payload: InquiryPayload = {
  type: "inquiry",
  profileId: "profile-1",
  profileName: "Анна",
  name: "Гость",
  city: "Москва",
  method: "telegram",
  contact: "@guest",
  locale: "ru",
};

describe("Telegram WebApp payloads", () => {
  const originalWindow = (globalThis as typeof globalThis & { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
  });
  it("uses sendData only for unsigned (reply-keyboard) launches", () => {
    const sent: string[] = [];
    const webApp = { initData: "", platform: "android", sendData: (d: string) => sent.push(d) };
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { Telegram: { WebApp: webApp } },
    });
    expect(sendInquiry(payload)).toBe(true);
    webApp.initData = "user=%7B%7D&hash=x";
    expect(sendInquiry(payload)).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it("reads launch data from the Telegram hash fallback before initData is ready", () => {
    const raw = "auth_date=1700000000&user=%7B%22id%22%3A42%7D&hash=abc";
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { hash: `#tgWebAppData=${encodeURIComponent(raw)}`, search: "" },
        sessionStorage: { getItem: () => null },
        Telegram: { WebApp: { platform: "android", initData: "" } },
      },
    });
    expect(getInitData()).toBe(raw);
  });

  it("waits for a lazily populated SDK initData value", async () => {
    const webApp = { platform: "android", initData: "" };
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { hash: "", search: "" },
        sessionStorage: { getItem: () => null },
        Telegram: { WebApp: webApp },
        setInterval,
        clearInterval,
      },
    });

    const pending = waitForInitData(300, 5);
    setTimeout(() => {
      webApp.initData = "auth_date=1700000000&hash=late";
    }, 15);

    await expect(pending).resolves.toBe("auth_date=1700000000&hash=late");
  });

  it("uses Telegram's native link opener even when the launch is unsigned", () => {
    const openTelegramLink = vi.fn();
    const openLink = vi.fn();
    const openWindow = vi.fn();
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { href: "https://app.example/" },
        open: openWindow,
        Telegram: {
          WebApp: { platform: "android", initData: "", openTelegramLink, openLink },
        },
      },
    });

    openExternal("https://t.me/velvet_house_bot");
    openExternal("https://velvet-house.example/terms");

    expect(openTelegramLink).toHaveBeenCalledWith("https://t.me/velvet_house_bot");
    expect(openLink).toHaveBeenCalledWith("https://velvet-house.example/terms");
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("does not trust launch fallbacks in an ordinary browser", () => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { hash: "#tgWebAppData=stale", search: "?tgWebAppData=stale" },
        sessionStorage: { getItem: () => "tgWebAppData=stale" },
        Telegram: undefined,
      },
    });
    expect(getInitData()).toBe("");
  });

  it("keeps sendData within Telegram's byte limit for non-ASCII notes", () => {
    const json = serializeInquiry({ ...payload, notes: "я".repeat(2000) });
    expect(json).not.toBeNull();
    expect(new TextEncoder().encode(json!).byteLength).toBeLessThanOrEqual(4096);
    expect(JSON.parse(json!).notes.length).toBeLessThan(2000);
  });

  it("carries the structured brief through the legacy Telegram hand-off", () => {
    const json = serializeInquiry({
      ...payload,
      brief: {
        city: "dubai",
        date: "2026-10-20",
        budget: "up to 700$",
        services: ["social-companionship"],
        locale: "en",
      },
    });
    expect(JSON.parse(json!).brief).toMatchObject({
      city: "dubai",
      services: ["social-companionship"],
    });
  });

  it("returns null when the fixed fields alone exceed the limit", () => {
    const json = serializeInquiry({ ...payload, name: "x".repeat(5000), notes: "" });
    expect(json).toBeNull();
  });

  it("creates a stable retry key without exposing contact data", () => {
    const key = inquiryPayloadKey(payload);
    expect(key).toBe(inquiryPayloadKey({ ...payload }));
    expect(key).not.toContain(payload.contact);
    expect(key).not.toBe(inquiryPayloadKey({ ...payload, city: "Дубай" }));
  });
});

describe("mainButtonLabel", () => {
  it("keeps a short label as is, trimmed", () => {
    expect(mainButtonLabel("  Оставить запрос ")).toBe("Оставить запрос");
  });

  it("is empty for a blank label, so the button stays hidden", () => {
    expect(mainButtonLabel("   ")).toBe("");
  });

  it("caps a long label at Telegram's 64 characters without splitting emoji", () => {
    const label = mainButtonLabel("🌹".repeat(80));
    expect(label.length).toBeLessThanOrEqual(64);
    expect(label.endsWith("…")).toBe(true);
    expect(label.startsWith("🌹")).toBe(true);
    expect(label.slice(0, -1)).toBe("🌹".repeat(31));
  });
});

describe("Telegram-native links, popups and invoices", () => {
  const originalWindow = (globalThis as typeof globalThis & { window?: unknown }).window;
  afterEach(() => {
    if (originalWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
  });

  function install(webApp: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    const opened: string[] = [];
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { href: "https://example.com/profiles", origin: "https://example.com" },
        open: (u: string) => opened.push(`window:${u}`),
        confirm: () => {
          opened.push("window.confirm");
          return true;
        },
        Telegram: { WebApp: webApp },
        ...extra,
      },
    });
    return opened;
  }

  it("opens t.me natively in a reply-keyboard launch (no initData)", () => {
    const calls: string[] = [];
    const opened = install({
      initData: "",
      platform: "ios",
      openTelegramLink: (u: string) => calls.push(`tg:${u}`),
      openLink: (u: string) => calls.push(`link:${u}`),
    });
    openExternal("https://telegram.me/some_bot?start=x");
    openExternal("https://example.org/page");
    expect(calls).toEqual(["tg:https://t.me/some_bot?start=x", "link:https://example.org/page"]);
    expect(opened).toEqual([]);
  });

  it("uses a new tab in a plain browser with the SDK loaded", () => {
    const calls: string[] = [];
    const opened = install({ initData: "", platform: "unknown", openLink: () => calls.push("x") });
    openExternal("https://t.me/some_bot");
    expect(calls).toEqual([]);
    expect(opened).toEqual(["window:https://t.me/some_bot"]);
  });

  it("picks which link clicks leave for the native opener", () => {
    const click = (href: string | null, attrs: Record<string, string> = {}, init = {}) => {
      const anchor = {
        getAttribute: (k: string) => (k === "href" ? href : (attrs[k] ?? null)),
        hasAttribute: (k: string) => k in attrs,
      };
      return externalLinkTarget(
        {
          defaultPrevented: false,
          button: 0,
          metaKey: false,
          ctrlKey: false,
          shiftKey: false,
          altKey: false,
          target: { closest: () => (href === null ? null : anchor) },
          ...init,
        } as unknown as MouseEvent,
        "https://example.com",
      );
    };
    expect(click("https://t.me/bot")).toBe("https://t.me/bot");
    expect(click("https://instagram.com/x")).toBe("https://instagram.com/x");
    expect(click("/cities/dubai", { target: "_blank" })).toBe("https://example.com/cities/dubai");
    expect(click("/profiles/p1")).toBeNull();
    expect(click("#top")).toBeNull();
    expect(click("tel:+100")).toBeNull();
    expect(click("mailto:a@b.c")).toBeNull();
    expect(click("https://x.org/file.pdf", { download: "" })).toBeNull();
    expect(click("https://t.me/bot", {}, { defaultPrevented: true })).toBeNull();
    expect(click("https://t.me/bot", {}, { metaKey: true })).toBeNull();
    expect(click(null)).toBeNull();
  });

  it("asks one native question at a time and fits Telegram's 256 characters", async () => {
    const shown: string[] = [];
    let answer: ((ok: boolean) => void) | undefined;
    const opened = install({
      initData: "",
      platform: "android",
      isVersionAtLeast: () => true,
      showConfirm: (m: string, cb: (ok: boolean) => void) => {
        shown.push(m);
        answer = cb;
      },
    });
    const first = confirmAction("Удалить?".repeat(60));
    // A double tap while the popup is up neither stacks a browser dialog nor confirms.
    await expect(confirmAction("Удалить?")).resolves.toBe(false);
    expect(shown).toHaveLength(1);
    expect(shown[0].length).toBeLessThanOrEqual(256);
    answer!(true);
    await expect(first).resolves.toBe(true);
    // The next question opens again once the first one closed.
    void confirmAction("Ещё?");
    expect(shown).toHaveLength(2);
    expect(opened).toEqual([]);
  });

  it("opens one invoice at a time and never in a plain browser", () => {
    let close: ((s: string) => void) | undefined;
    const opens: string[] = [];
    const webApp = {
      initData: "user=%7B%7D&hash=x",
      platform: "tdesktop",
      openInvoice: (u: string, cb: (s: string) => void) => {
        opens.push(u);
        close = cb;
      },
    };
    install(webApp);
    const statuses: string[] = [];
    expect(openInvoice("https://t.me/$abc", (s) => statuses.push(s))).toBe(true);
    expect(invoiceIsOpen()).toBe(true);
    expect(openInvoice("https://t.me/$abc", () => {})).toBe(false);
    close!("paid");
    expect(statuses).toEqual(["paid"]);
    expect(invoiceIsOpen()).toBe(false);
    webApp.platform = "unknown";
    expect(openInvoice("https://t.me/$abc", () => {})).toBe(false);
    expect(opens).toHaveLength(1);
  });
});

describe("permission to receive a bot reply", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("prompts once on shared entry and joins a submit while the prompt is open", async () => {
    const callbacks: Array<(granted: boolean) => void> = [];
    const requestWriteAccess = vi.fn((callback: (granted: boolean) => void) =>
      callbacks.push(callback),
    );
    const webApp = {
      initData: "signed-launch-fixture",
      initDataUnsafe: { user: { id: 100 } },
      isVersionAtLeast: () => true,
      requestWriteAccess,
    };
    vi.stubGlobal("window", { Telegram: { WebApp: webApp } });
    requestReplyPermissionOnEntry();
    requestReplyPermissionOnEntry();
    const whileOpening = ensureBotCanWrite();
    expect(requestWriteAccess).toHaveBeenCalledTimes(1);
    callbacks[0](false);
    await expect(whileOpening).resolves.toBe(false);
    requestReplyPermissionOnEntry();
    expect(requestWriteAccess).toHaveBeenCalledTimes(1);
    const onExplicitRetry = ensureBotCanWrite();
    expect(requestWriteAccess).toHaveBeenCalledTimes(2);
    callbacks[1](true);
    await expect(onExplicitRetry).resolves.toBe(true);
    await expect(ensureBotCanWrite()).resolves.toBe(true);
    expect(requestWriteAccess).toHaveBeenCalledTimes(2);
  });

  it("does not prompt an already permitted or unsupported client", async () => {
    const write = vi.fn();
    vi.stubGlobal("window", {
      Telegram: {
        WebApp: {
          initData: "signed-launch-fixture",
          initDataUnsafe: { user: { id: 101, allows_write_to_pm: true } },
          isVersionAtLeast: () => true,
          requestWriteAccess: write,
        },
      },
    });
    requestReplyPermissionOnEntry();
    await expect(ensureBotCanWrite()).resolves.toBe(true);
    expect(write).not.toHaveBeenCalled();
    vi.stubGlobal("window", {
      Telegram: {
        WebApp: {
          initDataUnsafe: { user: { id: 102 } },
          isVersionAtLeast: () => false,
          requestWriteAccess: write,
        },
      },
    });
    await expect(ensureBotCanWrite()).resolves.toBeNull();
    expect(write).not.toHaveBeenCalled();
  });

  it("does not apply an older grant after the signed-in guest changes", async () => {
    let respond: (allowed: boolean) => void = () => {};
    const webApp = {
      initData: "old",
      initDataUnsafe: { user: { id: 150 } },
      isVersionAtLeast: () => true,
      requestWriteAccess: (callback: (allowed: boolean) => void) => {
        respond = callback;
      },
    };
    vi.stubGlobal("window", { Telegram: { WebApp: webApp } });
    const waiting = ensureBotCanWrite();
    webApp.initDataUnsafe.user = { id: 151 };
    respond(true);
    await expect(waiting).resolves.toBeNull();
  });
});
