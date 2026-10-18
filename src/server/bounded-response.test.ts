import { describe, expect, it } from "vitest";
import { readBoundedResponse } from "./bounded-response";

describe("readBoundedResponse", () => {
  it("reads a body up to the configured limit", async () => {
    const body = await readBoundedResponse(new Response("hello"), 5);
    expect(body?.toString()).toBe("hello");
  });

  it("rejects a declared body above the limit", async () => {
    const response = new Response("hello", { headers: { "content-length": "6" } });
    expect(await readBoundedResponse(response, 5)).toBeNull();
  });

  it("rejects a streamed body that grows beyond the limit", async () => {
    const response = new Response(new Blob(["123", "456"]));
    expect(await readBoundedResponse(response, 5)).toBeNull();
  });
});
