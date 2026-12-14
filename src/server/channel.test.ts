import { describe, expect, it } from "vitest";
import {
  channelCaption,
  channelChatId,
  channelUrl,
  channelSourceKey,
  channelSourceLabel,
  channelSourceProvenance,
  updateChannelSource,
  MAX_CHANNEL_CAPTION_LENGTH,
  profileStartLink,
} from "./channel";

describe("channelChatId", () => {
  it("accepts the usual ways to write a channel", () => {
    expect(channelChatId("@trumpcurves_club")).toBe("@trumpcurves_club");
    expect(channelChatId("t.me/trumpcurves_club")).toBe("@trumpcurves_club");
    expect(channelChatId("https://t.me/trumpcurves_club/12")).toBe("@trumpcurves_club");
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
    expect(channelUrl("@trumpcurves_club")).toBe("https://t.me/trumpcurves_club");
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

  it("shows the price guide when the agency set one", () => {
    const caption = channelCaption({
      name: "Алиса",
      age: 24,
      city_slug: "moscow",
      short_intro: "",
      price_from: 30000,
      price_currency: "RUB",
      price_unit: "2h",
    });
    expect(caption).toContain("💎 от 30 000 ₽ за 2 часа");
    expect(
      channelCaption({ name: "Б", age: 25, city_slug: "moscow", short_intro: "" }),
    ).not.toContain("💎");
  });

  it("opens the profile through the bot", () => {
    expect(profileStartLink("trumpcurves_bot", "abc")).toBe(
      "https://t.me/trumpcurves_bot?start=c_abc",
    );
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

describe("channel source provenance", () => {
  const origin = (message_id: number, extra: Record<string, unknown> = {}) => ({
    type: "channel",
    chat: { id: -100123, title: "Private <source>", username: "source_channel" },
    message_id,
    ...extra,
  });

  it("keeps every source message and the album identity", () => {
    const source = channelSourceProvenance([
      { message_id: 90, media_group_id: "album-7", forward_origin: origin(12) },
      { message_id: 91, media_group_id: "album-7", forward_origin: origin(10) },
      { message_id: 92, media_group_id: "album-7", forward_origin: origin(12) },
    ]);
    expect(source).toEqual({
      chatId: -100123,
      messageIds: [10, 12],
      primaryMessageId: 10,
      albumId: "album-7",
      title: "Private <source>",
      username: "source_channel",
    });
    expect(channelSourceKey(source!)).toBe("-100123:album-7");
  });

  it("preserves provenance on a retry and replaces it for a new source", () => {
    const first = channelSourceProvenance([{ message_id: 1, forward_origin: origin(20) }])!;
    const retry = channelSourceProvenance([{ message_id: 2, forward_origin: origin(21) }])!;
    expect(updateChannelSource(first, null)).toEqual(first);
    expect(updateChannelSource(first, retry)).toEqual(retry);

    const album = channelSourceProvenance([
      { message_id: 3, media_group_id: "a", forward_origin: origin(30) },
    ])!;
    const albumRetry = channelSourceProvenance([
      { message_id: 4, media_group_id: "a", forward_origin: origin(31) },
    ])!;
    expect(channelSourceKey(album)).toBe(channelSourceKey(albumRetry));
    expect(updateChannelSource(album, albumRetry)?.messageIds).toEqual([30, 31]);
  });

  it("renders an operator label with escaped channel metadata", () => {
    const source = channelSourceProvenance([{ message_id: 1, forward_origin: origin(8) }])!;
    expect(channelSourceLabel(source)).toContain("@source_channel");
    expect(channelSourceLabel(source)).toContain("сообщения 8");
    expect(channelSourceLabel({ ...source, username: null })).toContain("-100123");
  });
});
