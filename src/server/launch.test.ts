import { describe, expect, it } from "vitest";
import { MIN_PUBLISHED, evaluateLaunch, launchText, type LaunchFacts } from "./launch";

const READY: LaunchFacts = {
  db: true,
  botPolling: true,
  webAppUrl: "https://app.example",
  siteUrl: "https://example.com",
  admins: 1,
  published: MIN_PUBLISHED,
  publishedNoPhoto: 0,
  publishedNoPrice: 0,
  cities: 2,
  privateProfiles: 3,
  contacts: 1,
  infoChannel: true,
  manualMethods: 1,
  cryptoAuto: false,
  inlineMode: true,
  leadsWaiting: 0,
};
const esc = (s: string) => s.replace(/</g, "&lt;");

describe("launch checklist", () => {
  it("is all green for a ready project", () => {
    const items = evaluateLaunch(READY);
    expect(items.every((i) => i.ok)).toBe(true);
    expect(items.every((i) => i.fix === "")).toBe(true);
    expect(launchText(items, esc)).toContain("Всё готово");
  });

  it("names each gap with what to do, important ones first", () => {
    const items = evaluateLaunch({
      ...READY,
      published: 2,
      publishedNoPhoto: 1,
      privateProfiles: 0,
      contacts: 0,
      inlineMode: false,
      leadsWaiting: 3,
      webAppUrl: "http://app.example",
    });
    const bad = Object.fromEntries(items.filter((i) => !i.ok).map((i) => [i.id, i]));
    expect(Object.keys(bad).sort()).toEqual(
      ["catalogue", "contacts", "inline", "leads", "photos", "private", "webapp"].sort(),
    );
    expect(bad.catalogue.fix).toContain("2");
    expect(bad.leads.fix).toContain("3");
    const text = launchText(items, esc);
    expect(text.indexOf("Без этого")).toBeLessThan(text.indexOf("Желательно"));
    expect(text).toContain("/setinline");
  });

  it("asks for price guides on public profiles", () => {
    const item = evaluateLaunch({ ...READY, publishedNoPrice: 4 }).find((i) => i.id === "prices")!;
    expect(item.ok).toBe(false);
    expect(item.fix).toContain("4");
  });

  it("does not nag about inline mode when Telegram can't be asked", () => {
    expect(evaluateLaunch({ ...READY, inlineMode: null }).find((i) => i.id === "inline")!.ok).toBe(
      true,
    );
  });

  it("accepts automatic crypto instead of manual payment details", () => {
    const pay = (f: Partial<LaunchFacts>) =>
      evaluateLaunch({ ...READY, ...f }).find((i) => i.id === "pay")!.ok;
    expect(pay({ manualMethods: 0, cryptoAuto: false })).toBe(false);
    expect(pay({ manualMethods: 0, cryptoAuto: true })).toBe(true);
  });
});
