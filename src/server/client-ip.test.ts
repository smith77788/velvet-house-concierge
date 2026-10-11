import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeader: () => undefined,
  getRequestIP: () => undefined,
}));

const { clientIpFrom, MAX_CLIENT_IP_LENGTH } = await import("./client-ip");

describe("clientIpFrom", () => {
  it("ignores the spoofable first X-Forwarded-For entry", () => {
    expect(clientIpFrom(null, "6.6.6.6, 203.0.113.7")).toBe("203.0.113.7");
    expect(clientIpFrom(null, "1.1.1.1, 2.2.2.2, 203.0.113.7")).toBe("203.0.113.7");
  });

  it("prefers the proxy's X-Real-IP", () => {
    expect(clientIpFrom("203.0.113.7", "6.6.6.6, 198.51.100.1")).toBe("203.0.113.7");
  });

  it("falls back to the socket address", () => {
    expect(clientIpFrom(undefined, undefined, "10.0.0.2")).toBe("10.0.0.2");
    expect(clientIpFrom("", " , ")).toBe("unknown");
  });

  it("does not keep oversized proxy values as rate-limit keys", () => {
    const oversized = "x".repeat(MAX_CLIENT_IP_LENGTH + 1);
    expect(clientIpFrom(oversized, "203.0.113.7", "10.0.0.2")).toBe("203.0.113.7");
    expect(clientIpFrom(oversized, oversized, "10.0.0.2")).toBe("10.0.0.2");
  });
});
