import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertHealthPayload, assertResponseHeaders } from "./smoke-checks.mjs";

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

  it("requires no-store and baseline security headers", () => {
    const headers = new Headers({
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    assert.doesNotThrow(() => assertResponseHeaders("/healthz", headers));
    assert.throws(() => assertResponseHeaders("/", new Headers()), /x-content-type-options/);
  });
});
