import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertHealthPayload, assertReadyPayload, assertResponseHeaders } from "./smoke-checks.mjs";

describe("release smoke assertions", () => {
  it("accepts a safe liveness payload", () => {
    assert.doesNotThrow(() =>
      assertHealthPayload({ ok: true, web: true, bot: { enabled: false } }),
    );
  });

  it("rejects secret markers in health responses", () => {
    assert.throws(
      () => assertHealthPayload({ ok: true, web: true, detail: "DATABASE_URL is missing" }),
      /DATABASE_URL/,
    );
  });

  it("accepts a healthy readiness payload and rejects a missing database", () => {
    assert.doesNotThrow(() =>
      assertReadyPayload({
        ok: true,
        checks: { database: { ok: true }, bot: { ok: true, enabled: false } },
      }),
    );
    assert.throws(
      () =>
        assertReadyPayload({
          ok: false,
          checks: { database: { ok: false }, bot: { ok: true } },
        }),
      /healthy database and bot/,
    );
  });

  it("rejects readiness when the bot check is absent or unhealthy", () => {
    assert.throws(
      () => assertReadyPayload({ ok: true, checks: { database: { ok: true } } }),
      /healthy database and bot/,
    );
    assert.throws(
      () =>
        assertReadyPayload({
          ok: true,
          checks: { database: { ok: true }, bot: { ok: false, enabled: true } },
        }),
      /healthy database and bot/,
    );
  });

  it("requires no-store and baseline security headers", () => {
    const headers = new Headers({
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    assert.doesNotThrow(() => assertResponseHeaders("/healthz", headers));
    assert.doesNotThrow(() => assertResponseHeaders("/readyz", headers));
    assert.throws(() => assertResponseHeaders("/", new Headers()), /x-content-type-options/);
  });
});
