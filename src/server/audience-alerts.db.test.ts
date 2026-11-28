import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("audience service-channel notifications", () => {
  let alerts: typeof import("./audience-alerts");
  let db: typeof import("./db");
  const fetcher = vi.fn(async () => Response.json({ ok: true, result: { message_id: 1 } }));
  const user = { id: 12, first_name: "A < B", username: "guest" };
  beforeAll(async () => {
    vi.stubEnv("BOT_TOKEN", "1:unit-test");
    vi.stubGlobal("fetch", fetcher);
    process.env.DATABASE_URL = await freshDatabase(url!, "audience_alerts");
    db = await import("./db");
    alerts = await import("./audience-alerts");
    await db.setSetting(alerts.AUDIENCE_CHANNEL, "@service_channel");
    await alerts.notifyAudienceEvent({ kind: "bot", user, botUsername: "main_bot" });
  });
  beforeEach(async () => {
    fetcher.mockClear();
    await db.sql()`DELETE FROM audience_alert_events`;
    await db.setSetting(alerts.AUDIENCE_CHANNEL, "@service_channel");
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("sends one escaped service notice across concurrent deliveries", async () => {
    const event = { kind: "bot" as const, user, botUsername: "mirror_bot" };
    await Promise.all([alerts.notifyAudienceEvent(event), alerts.notifyAudienceEvent(event)]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const call = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(call[1].body));
    expect(body.chat_id).toBe("@service_channel");
    expect(body.text).toContain("@mirror_bot");
    expect(body.text).toContain("A &lt; B");
    expect(body.reply_markup).toBeUndefined();
    await alerts.notifyAudienceEvent(event);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("deduplicates a subscriber update but permits a later rejoin", async () => {
    const event = {
      kind: "join" as const,
      user,
      channel: { id: -10022222, title: "News" },
      date: 100,
    };
    await alerts.notifyAudienceEvent(event);
    await alerts.notifyAudienceEvent(event);
    await alerts.notifyAudienceEvent({ ...event, date: 200 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("is opt-in and ignores bots and joins in the service channel itself", async () => {
    await alerts.notifyAudienceEvent({
      kind: "bot",
      user: { ...user, is_bot: true },
      botUsername: "bot",
    });
    await alerts.notifyAudienceEvent({
      kind: "join",
      user,
      channel: { id: -10012345, username: "SERVICE_CHANNEL" },
      date: 1,
    });
    await db.setSetting(alerts.AUDIENCE_CHANNEL, "");
    await alerts.notifyAudienceEvent({ kind: "bot", user, botUsername: "bot" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
