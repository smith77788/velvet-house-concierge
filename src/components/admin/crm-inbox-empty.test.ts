import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const inbox = readFileSync(new URL("./ClientsAdmin.tsx", import.meta.url), "utf8")
  .split("export function InboxPanel(")[1];
const emptyExpression = inbox.match(/\{([^{}\n]+) && \(\s*<div className="py-10 text-center text-sm text-ivory\/60">\s*✨ Никто/);
const evaluateEmpty = new Function("loading", "waiting", "open", "emptyRows", "unread", "fresh", "requests",
  "return " + (emptyExpression?.[1] ?? "undefined"));

describe("CRM inbox empty-state predicate", () => {
  const success = { isSuccess: true, isError: false, isFetching: false, fetchStatus: "idle" };
  const failed = { isSuccess: false, isError: true, isFetching: false, fetchStatus: "idle" };
  const pending = { isSuccess: false, isError: false, isFetching: true, fetchStatus: "fetching" };
  const fetching = { ...success, isFetching: true, fetchStatus: "fetching" };
  const paused = { ...success, fetchStatus: "paused" };
  const initialPaused = { ...pending, isFetching: false, fetchStatus: "paused" };
  const empty = (waiting: object, open: object, loading = false, rows: unknown[] = []) =>
    evaluateEmpty(loading, waiting, open, rows.length === 0, rows, [], []);
  it("requires both successful reads before saying nobody waits", () => {
    expect(empty(success, success)).toBe(true);
    expect(empty(failed, success)).toBe(false);
    expect(empty(success, failed)).toBe(false);
    expect(empty(failed, failed)).toBe(false);
    expect(empty(success, pending, true)).toBe(false);
    expect(empty(success, success, false, [{}])).toBe(false);
    expect(empty(fetching, success)).toBe(false);
    expect(empty(success, fetching)).toBe(false);
    expect(empty(fetching, fetching)).toBe(false);
    expect(empty(failed, fetching, false, [{}])).toBe(false);
    expect(empty(paused, success)).toBe(false);
    expect(empty(success, paused)).toBe(false);
    expect(empty(initialPaused, success)).toBe(false);
  });
  it("shows a refresh status for cached-empty reads, not for a populated or failed list", () => {
    const checkExpression = inbox.match(/\{([^{}\n]+) && \(\s*<div role="status" className="py-3 text-sm text-ivory\/70">Проверяем/);
    const check = new Function("loading", "waiting", "open", "emptyRows",
      "return " + (checkExpression?.[1] ?? "undefined"));
    expect(check(false, fetching, success, true)).toBe(true);
    expect(check(false, success, fetching, true)).toBe(true);
    expect(check(false, success, success, true)).toBe(false);
    expect(check(false, failed, fetching, true)).toBe(false);
    expect(check(false, fetching, success, false)).toBe(false);
    expect(check(false, fetching, paused, true)).toBe(false);
    expect(inbox).toContain("waiting.isError || open.isError");
    expect(inbox).toContain("mine(unread)");
    expect(inbox).toContain("mine(fresh)");
    expect(inbox).toContain("mine(requests)");
  });
  it("reports paused verification for cached or initial offline reads", () => {
    const pausedExpression = inbox.match(/\{([^{}\n]+) && \(\s*<div role="status" className="py-3 text-sm text-ivory\/70">\s*Проверка приостановлена/);
    const report = new Function("waiting", "open",
      "return " + (pausedExpression?.[1] ?? "undefined"));
    expect(report(paused, success)).toBe(true);
    expect(report(success, paused)).toBe(true);
    expect(report(initialPaused, success)).toBe(true);
    expect(report(success, success)).toBe(false);
    expect(report(failed, paused)).toBe(false);
  });
});
