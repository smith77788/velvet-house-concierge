import { describe, expect, it } from "vitest";
import { describeMessage, taskReminderRecipients, taskReminderText } from "./relay";

describe("describeMessage", () => {
  it("keeps text, caption and media kind for the archive", () => {
    expect(describeMessage({ text: "Привет" })).toEqual({
      text: "Привет",
      media: null,
      fileId: null,
    });
    expect(
      describeMessage({ caption: "фото", photo: [{ file_id: "s" }, { file_id: "big" }] }),
    ).toEqual({
      text: "фото",
      media: "фото",
      fileId: "big",
    });
    expect(describeMessage({ voice: { file_id: "v" } }).media).toBe("голосовое");
  });
});

describe("task reminders", () => {
  it("deduplicates admin recipients while keeping an assignment private", () => {
    expect(taskReminderRecipients(null, [10, 10, 20])).toEqual([10, 20]);
    expect(taskReminderRecipients(20, [10, 20])).toEqual([20]);
  });

  it("escapes client and task text before using Telegram HTML", () => {
    expect(
      taskReminderText({
        display_name: "Иван <VIP>",
        tg_username: null,
        text: "Позвонить & уточнить",
      }),
    ).toBe("⏰ <b>Напоминание</b> · Иван &lt;VIP&gt;\nПозвонить &amp; уточнить");
  });
});
