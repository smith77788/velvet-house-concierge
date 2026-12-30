import { readFileSync } from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

// Evaluate the exact server entry with an explicit import allowlist. No real
// background jobs, bot, database, HTTP client, or error reporter are loaded.
function fixture() {
  const status = { enabled: true, started: false, polling: false, conflict: false };
  const error = vi.fn((..._args: unknown[]) => undefined);
  const startBot = vi.fn();
  const noOp = vi.fn();
  const imports: Record<string, object> = {
    "./lib/error-capture": {},
    "./lib/error-page": {},
    "node:async_hooks": { AsyncLocalStorage },
    "./lib/csp": { CSP_DEV_FALLBACK: "default-src 'none'" },
    "./server/uploads": {},
    "./server/story-card": { STORY_PATH: /^\/story\// },
    "./server/share-card": {},
    "./server/client-errors": { CLIENT_ERROR_PATH: "/client-error" },
    "./bot": { startBot },
    "./bot/status": { getBotStatus: () => ({ ...status }) },
    "./server/crm": {},
    "./server/retention": {},
    "./server/reminders": {},
    "./server/compress": { maybeCompress: (_: Request, response: Response) => response },
    "./server/alerts": {},
    "./server/crypto-pay": { CRYPTO_IPN_PATH: "/crypto-ipn" },
    "./server/db": {},
    "./server/geography": { startGeographySync: noOp },
    "./server/client-ban": { startBanSync: noOp },
    "./server/crm-automation": {},
    "./server/marketing/module": {},
    "./server/pass": {},
    "./server/request-limit": {},
    "./server/staff": { startStaffSync: noOp },
    "./server/session-revoke": { startSessionRevokeSync: noOp },
    "./server/mirror-tokens": { startMirrorTokenSync: noOp },
    "./bot/mirror-run": {},
    "./server/server-fn-guard": {},
    "./server/cluster-ipc": { runsBackgroundWork: () => false },
    "./server/compliance-gate": {},
    "./server/canonical-host": { canonicalRedirect: () => null },
    "./server/session-cookie-migration": {},
  };
  const source = readFileSync(new URL("./server.ts", import.meta.url), "utf8");
  const script = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: {
    default?: { fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> };
  } = {};
  runInNewContext(script, {
    exports,
    require: (name: string) => {
      if (!Object.prototype.hasOwnProperty.call(imports, name)) throw new Error("Unmocked import");
      return imports[name];
    },
    process: { env: { NODE_ENV: "test" } },
    console: { log: noOp, error, warn: noOp },
    Request,
    Response,
    URL,
  });
  expect(startBot).toHaveBeenCalledTimes(1);
  startBot.mockClear();
  const get = (method = "GET") =>
    exports.default!.fetch(new Request("https://example.invalid/healthz", { method }), {}, {});
  return { status, startBot, error, get };
}

describe("healthz synchronous start diagnostics", () => {
  it.each(["GET", "HEAD"])("does not log a raw startup rejection on %s", async (method) => {
    const f = fixture();
    const raw = new Error("synthetic-private-startup-marker");
    f.startBot.mockImplementationOnce(() => {
      throw raw;
    });
    const response = await f.get(method);
    expect(f.startBot).toHaveBeenCalledTimes(1);
    expect(f.error).toHaveBeenCalledTimes(1);
    expect(f.error.mock.calls[0].length).toBe(1);
    expect(f.error.mock.calls[0][0]).toBe("[bot] startBot() threw from /healthz");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    expect(await response.json()).toEqual({ ok: true, web: true, bot: f.status });
  });

  it("never inspects or passes an arbitrary rejected object to the logger", async () => {
    const f = fixture();
    const inspect = vi.fn(() => {
      throw new Error("synthetic-private-property");
    });
    const raw = Object.defineProperties(
      {},
      {
        name: { get: inspect },
        message: { get: inspect },
        toString: { value: inspect },
      },
    );
    f.startBot.mockImplementationOnce(() => {
      throw raw;
    });
    await f.get();
    expect(inspect).not.toHaveBeenCalled();
    expect(f.error).toHaveBeenCalledTimes(1);
    expect(f.error.mock.calls[0].length).toBe(1);
    expect(f.error.mock.calls[0][0]).toBe("[bot] startBot() threw from /healthz");
  });

  it("returns updated actual status after successful mock startup", async () => {
    const f = fixture();
    f.startBot.mockImplementationOnce(() => {
      f.status.started = true;
      f.status.polling = true;
    });
    const response = await f.get();
    expect(f.startBot).toHaveBeenCalledTimes(1);
    expect(await response.json()).toEqual({ ok: true, web: true, bot: f.status });
    expect(f.status.polling).toBe(true);
    expect(f.error).not.toHaveBeenCalled();
  });

  it("does not start an already started bot", async () => {
    const f = fixture();
    f.status.started = true;
    const response = await f.get();
    expect(f.startBot).not.toHaveBeenCalled();
    expect(await response.json()).toEqual({ ok: true, web: true, bot: f.status });
    expect(f.error).not.toHaveBeenCalled();
  });
});
