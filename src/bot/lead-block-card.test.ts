import { describe, expect, it, vi } from "vitest";
import { recheckLeadBlockCard } from "./lead-block-card";

describe("blocked lead card recheck", () => {
  it("explains a confirmed block without editing the card", async () => {
    const at = new Date("2026-12-20T03:35:00Z");
    const restore = vi.fn(async () => true);
    const explain = vi.fn(() => "Подтверждённая блокировка");
    expect(await recheckLeadBlockCard(async () => at, restore, explain)).toBe(
      "Подтверждённая блокировка",
    );
    expect(explain).toHaveBeenCalledWith(at);
    expect(restore).not.toHaveBeenCalled();
  });

  it("does not mutate the card if the reachability query is unavailable", async () => {
    const restore = vi.fn(async () => true);
    for (const observe of [
      async () => undefined,
      async () => {
        throw new Error("fixture database outage");
      },
    ]) {
      expect(await recheckLeadBlockCard(observe, restore, () => "")).toContain("Карточка не изменена");
    }
    expect(restore).not.toHaveBeenCalled();
  });

  it("waits for card edit to confirm success", async () => {
    let finish!: (value: boolean) => void;
    const edit = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    const restore = vi.fn(() => edit);
    const report = vi.fn();
    const pending = recheckLeadBlockCard(async () => null, restore, () => "").then(report);
    await Promise.resolve();
    await Promise.resolve();
    expect(restore).toHaveBeenCalledOnce();
    expect(report).not.toHaveBeenCalled();
    finish(true);
    await pending;
    expect(report).toHaveBeenCalledWith(expect.stringContaining("Карточка обновлена"));
  });

  it("never reports successful restoration after a rejected edit or a missing lead", async () => {
    for (const restore of [
      async () => false,
      async () => {
        throw new Error("fixture Telegram timeout");
      },
    ]) {
      expect(await recheckLeadBlockCard(async () => null, restore, () => "")).toContain(
        "Обновление карточки не подтверждено",
      );
    }
  });
});
