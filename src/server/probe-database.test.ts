import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("postgres", () => ({ default: () => mock.query }));
vi.mock("./cluster-ipc", () => ({ broadcast: vi.fn(), onBroadcast: vi.fn() }));
vi.mock("@/lib/profile-locations", () => ({ normalizeProfileLocations: vi.fn() }));
vi.mock("@/lib/concierge-brief", () => ({ normalizeConciergeBrief: vi.fn() }));
vi.mock("./data-crypto", () => ({ dataKeyReady: vi.fn(), openRow: vi.fn() }));
vi.mock("./lead-contact-seal", () => ({ sealedContact: vi.fn() }));

const pool = globalThis as typeof globalThis & { __trumpCurvesSql?: unknown };
const originalPool = pool.__trumpCurvesSql;

describe("readiness database probe diagnostics", () => {
  beforeEach(() => {
    vi.resetModules();
    mock.query.mockReset();
    delete pool.__trumpCurvesSql;
    vi.stubEnv("DATABASE_URL", "postgres://synthetic.invalid/readiness");
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    if (originalPool === undefined) delete pool.__trumpCurvesSql;
    else pool.__trumpCurvesSql = originalPool;
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("logs a fixed diagnostic rather than the database error message", async () => {
    mock.query.mockRejectedValueOnce(new Error("synthetic-private-connection-marker"));
    const { probeDatabase } = await import("./db");
    expect(await probeDatabase()).toEqual({ ok: false, latencyMs: 0 });
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith("[readyz] database probe failed");
    expect(mock.query).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not pass an arbitrary rejected object to diagnostics", async () => {
    const hostile = {
      secret: "synthetic-private-object-marker",
      toString: vi.fn(() => "synthetic-private-string-marker"),
    };
    mock.query.mockRejectedValueOnce(hostile);
    const { probeDatabase } = await import("./db");
    expect(await probeDatabase()).toEqual({ ok: false, latencyMs: 0 });
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith("[readyz] database probe failed");
    expect(hostile.toString).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retains the timeout result and clears the timer", async () => {
    mock.query.mockImplementationOnce(() => new Promise(() => undefined));
    const { probeDatabase } = await import("./db");
    const result = probeDatabase(25);
    await vi.advanceTimersByTimeAsync(25);
    expect(await result).toEqual({ ok: false, latencyMs: 25 });
    expect(mock.query).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith("[readyz] database probe failed");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retains successful readiness and no error log", async () => {
    mock.query.mockResolvedValueOnce([{ "?column?": 1 }]);
    const { probeDatabase } = await import("./db");
    expect(await probeDatabase()).toEqual({ ok: true, latencyMs: 0 });
    expect(mock.query).toHaveBeenCalledTimes(1);
    expect(mock.query.mock.calls[0][0][0]).toBe("SELECT 1");
    expect(console.error).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves unconfigured readiness unavailable without querying", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const { probeDatabase } = await import("./db");
    expect(await probeDatabase()).toEqual({ ok: false, latencyMs: 0 });
    expect(mock.query).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
