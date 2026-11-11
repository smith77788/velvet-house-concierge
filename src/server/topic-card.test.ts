import { describe, expect, it } from "vitest";
import { TOPIC_CARD_KEYS, serveTopicCard } from "./topic-card";

// Every system card the bot shows inline has its own on-brand picture; this
// checks each one renders to a real JPEG (valid SVG, sharp available).

describe("topic card images", () => {
  it("renders a branded JPEG for every system card", async () => {
    expect(TOPIC_CARD_KEYS.length).toBeGreaterThanOrEqual(11);
    for (const topic of TOPIC_CARD_KEYS) {
      const res = await serveTopicCard(`/share/card/${topic}.jpg`);
      expect(res.status, topic).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/jpeg");
      const buf = Buffer.from(await res.arrayBuffer());
      expect(buf.length, topic).toBeGreaterThan(1000);
      // JPEG magic bytes — a real image, not an empty or error body.
      expect(buf[0]).toBe(0xff);
      expect(buf[1]).toBe(0xd8);
    }
  });

  it("404s an unknown or malformed topic", async () => {
    expect((await serveTopicCard("/share/card/unknown.jpg")).status).toBe(404);
    expect((await serveTopicCard("/share/card/.jpg")).status).toBe(404);
  });
});
