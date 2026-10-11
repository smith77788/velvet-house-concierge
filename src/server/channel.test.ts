import { describe, expect, it } from "vitest";
import {
  channelCaption,
  channelChatId,
  channelUrl,
  MAX_CHANNEL_CAPTION_LENGTH,
  profileStartLink,
} from "./channel";

describe("channelChatId", () => {
  it("accepts the usual ways to write a channel", () => {
    expect(channelChatId("@rasputin_club")).toBe("@rasputin_club");
    expect(channelChatId("t.me/rasputin_club")).toBe("@rasputin_club");
    expect(channelChatId("https://t.me/rasputin_club/12")).toBe("@rasputin_club");
    expect(channelChatId("-1001234567890")).toBe("-1001234567890");
  });

  it("treats empty, a dash and junk as not set", () => {
    expect(channelChatId("")).toBeNull();
    expect(channelChatId("-")).toBeNull();
    expect(channelChatId(undefined)).toBeNull();
    expect(channelChatId("<b>x</b>")).toBeNull();
  });
});

describe("channelUrl", () => {
  it("links only channels that have a username", () => {
    expect(channelUrl("@rasputin_club")).toBe("https://t.me/rasputin_club");
    expect(channelUrl("-1001234567890")).toBeNull();
  });
});

describe("channel post", () => {
  it("escapes the profile text and names the city", () => {
    const caption = channelCaption({
      name: "Алиса <b>",
      age: 24,
      city_slug: "moscow",
      short_intro: "Тонкий вкус & такт",
    });
    expect(caption).toContain("Алиса &lt;b&gt;, 24");
    expect(caption).toContain("📍 Москва");
    expect(caption).toContain("Тонкий вкус &amp; такт");
  });

  it("opens the profile through the bot", () => {
    expect(profileStartLink("rasputin_bot", "abc")).toBe("https://t.me/rasputin_bot?start=p_abc");
  });

  it("keeps escaped captions within Telegram's 1024-character limit", () => {
    const caption = channelCaption({
      name: "<".repeat(200),
      age: 24,
      city_slug: "moscow",
      short_intro: "&".repeat(600),
    });
    expect(caption.length).toBeLessThanOrEqual(MAX_CHANNEL_CAPTION_LENGTH);
    expect(caption).not.toMatch(/&(amp|lt|gt)$/);
  });
});
