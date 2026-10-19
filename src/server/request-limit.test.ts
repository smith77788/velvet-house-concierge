import { describe, expect, it } from "vitest";
import { bodyOverflowed, limitRequestBody } from "./request-limit";

const url = "https://example.test/_serverFn/x";

function chunked(bytes: number): Request {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new Uint8Array(bytes));
      c.close();
    },
  });
  return new Request(url, { method: "POST", body, duplex: "half" } as RequestInit);
}

describe("limitRequestBody", () => {
  it("passes requests without a body untouched", () => {
    const req = new Request(url);
    expect(limitRequestBody(req, 10)).toBe(req);
  });

  it("refuses a declared length over the limit before reading anything", async () => {
    const req = new Request(url, {
      method: "POST",
      body: "x".repeat(11),
      headers: { "content-length": "11" },
    });
    const res = limitRequestBody(req, 10);
    expect(res).toBeInstanceOf(Response);
    expect((res as Response).status).toBe(413);
  });

  it("keeps a declared length within the limit as is", async () => {
    const req = new Request(url, {
      method: "POST",
      body: '{"a":1}',
      headers: { "content-length": "7" },
    });
    const out = limitRequestBody(req, 10);
    expect(out).toBe(req);
    expect(await (out as Request).json()).toEqual({ a: 1 });
  });

  it("streams a small chunked body through intact", async () => {
    const out = limitRequestBody(chunked(8), 10) as Request;
    expect((await out.arrayBuffer()).byteLength).toBe(8);
  });

  it("aborts a chunked body once it passes the limit", async () => {
    const out = limitRequestBody(chunked(11), 10) as Request;
    expect(bodyOverflowed(out)).toBe(false);
    await expect(out.arrayBuffer()).rejects.toThrow();
    expect(bodyOverflowed(out)).toBe(true);
  });
});
