import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  adoptBotStatus,
  getBotStatus,
  markStatus,
  recordBotError,
  recordConflict,
  redact,
  type BotStatus,
} from "./status";

const AT = "2026-12-30T12:00:00.000Z";
const PRIVATE = "SYNTHETIC_PRIVATE_ERROR_1645";
const PRIVATE_URL = "https://fixture.invalid/private/" + PRIVATE + "?secret=" + PRIVATE;

// This is the exact JSON projection used in /healthz; no server or bot starts.
const healthReceipt = () => JSON.stringify({ ok: true, web: true, bot: getBotStatus() });

describe("bot status error projection", () => {
  beforeEach(() => {
    vi.stubEnv("BOT_TOKEN", "synthetic-test-token");
    vi.stubEnv("DATABASE_URL", "synthetic-test-database");
    vi.useFakeTimers();
    vi.setSystemTime(new Date(AT));
    adoptBotStatus({
      started: true,
      polling: true,
      conflict: false,
      conflicts: 2,
      lastConflictAt: AT,
      username: "fixturebot",
      startedAt: AT,
      pollingSince: AT,
      lastError: null,
    });
  });

  afterEach(() => {
    adoptBotStatus({
      started: false,
      polling: false,
      conflict: false,
      conflicts: 0,
      lastConflictAt: null,
      username: null,
      startedAt: null,
      pollingSince: null,
      lastError: null,
    });
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("preserves polling and conflict evidence while projecting a private connection error", () => {
    recordConflict(new Date(AT));
    recordBotError(Object.assign(new Error(PRIVATE_URL), { code: "ECONNRESET" }));
    const st = getBotStatus();
    expect(st).toMatchObject({
      enabled: true,
      dbAvailable: true,
      started: true,
      polling: true,
      conflict: false,
      conflicts: 3,
      lastConflictAt: AT,
      username: "fixturebot",
      startedAt: AT,
      pollingSince: AT,
      lastError: { message: "Ошибка соединения", at: AT },
    });
    expect(healthReceipt()).not.toContain(PRIVATE);
    expect(healthReceipt()).not.toContain("fixture.invalid");
    markStatus({ polling: false, conflict: true });
    expect(getBotStatus()).toMatchObject({
      polling: false,
      conflict: true,
      conflicts: 3,
      lastError: { message: "Ошибка соединения", at: AT },
    });
  });

  it("keeps fixed Telegram, timeout and database categories, never raw fields", () => {
    for (const [error, label] of [
      [{ error_code: 403, description: PRIVATE }, "Telegram: доступ запрещён (403)"],
      [{ error_code: 429, description: PRIVATE }, "Telegram: ограничение частоты (429)"],
      [{ code: "ETIMEDOUT", message: PRIVATE_URL }, "Превышен таймаут"],
      [{ code: "53300", detail: PRIVATE }, "Ошибка доступности базы данных"],
      [{ code: PRIVATE, message: PRIVATE_URL }, "Неизвестная ошибка"],
      [PRIVATE_URL, "Неизвестная ошибка"],
    ] as const) {
      recordBotError(error);
      expect(getBotStatus().lastError).toEqual({ message: label, at: AT });
      expect(healthReceipt()).not.toContain(PRIVATE);
    }
  });

  it("does not read arbitrary error getters or coerce the thrown object", () => {
    let reads = 0;
    const error = {
      code: "ETIMEDOUT",
      get message() {
        reads++;
        return PRIVATE_URL;
      },
      get stack() {
        reads++;
        return PRIVATE;
      },
      get toJSON() {
        reads++;
        return () => PRIVATE;
      },
      toString() {
        reads++;
        return PRIVATE;
      },
    };
    recordBotError(error);
    expect(reads).toBe(0);
    expect(getBotStatus().lastError).toEqual({ message: "Превышен таймаут", at: AT });
  });

  it("reprojects legacy IPC errors and preserves a safe category from a newer leader", () => {
    adoptBotStatus({ polling: false, conflict: true, lastError: { message: PRIVATE_URL, at: AT } });
    expect(getBotStatus()).toMatchObject({
      started: true,
      polling: false,
      conflict: true,
      conflicts: 2,
      lastError: { message: "Неизвестная ошибка", at: AT },
    });
    expect(healthReceipt()).not.toContain(PRIVATE);
    adoptBotStatus({ lastError: { message: "Превышен таймаут", at: AT } });
    expect(getBotStatus().lastError).toEqual({ message: "Превышен таймаут", at: AT });
    adoptBotStatus({ polling: true });
    expect(getBotStatus().lastError).toEqual({ message: "Превышен таймаут", at: AT });
    adoptBotStatus({ lastError: null });
    expect(getBotStatus().lastError).toBeNull();
  });

  it("does not trust a legacy lastError accessor or timestamp", () => {
    let reads = 0;
    adoptBotStatus({
      lastError: {
        get message() {
          reads++;
          return PRIVATE_URL;
        },
        at: PRIVATE,
      },
    });
    expect(getBotStatus().lastError).toEqual({ message: "Неизвестная ошибка", at: "" });
    expect(reads).toBe(0);
    expect(healthReceipt()).not.toContain(PRIVATE);
  });

  it("protects the serialization boundary even for a pre-update global status", () => {
    const g = globalThis as typeof globalThis & { __trumpCurvesBotStatus?: BotStatus };
    g.__trumpCurvesBotStatus!.lastError = { message: PRIVATE_URL, at: AT };
    expect(getBotStatus().lastError).toEqual({ message: "Неизвестная ошибка", at: AT });
    expect(healthReceipt()).not.toContain(PRIVATE);
  });

  it("leaves the existing redact helper usable for other diagnostics", () => {
    expect(redact("synthetic-test-token synthetic-test-database")).toBe(
      "<BOT_TOKEN> <DATABASE_URL>",
    );
  });
});
