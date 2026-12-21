import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BACKUP_FORMAT,
  CAPTION_MAX,
  backupCaption,
  backupFileName,
  orderByDependencies,
  sendToAdmins,
  validateBackup,
} from "./backup";

describe("backup branding", () => {
  it("uses the current product name while keeping a stable extension", () => {
    expect(BACKUP_FORMAT).toBe("trump-curves-backup");
    expect(backupFileName("2026-10-11")).toBe("trump-curves-backup-2026-10-11.vhb");
  });
});

describe("orderByDependencies", () => {
  it("puts referenced tables first", () => {
    const order = orderByDependencies(
      ["photos", "leads", "profiles", "settings"],
      [
        ["photos", "profiles"],
        ["leads", "profiles"],
      ],
    );
    expect(order.indexOf("profiles")).toBeLessThan(order.indexOf("photos"));
    expect(order.indexOf("profiles")).toBeLessThan(order.indexOf("leads"));
    expect(order).toHaveLength(4);
  });

  it("survives self-references and cycles", () => {
    const order = orderByDependencies(
      ["a", "b"],
      [
        ["a", "a"],
        ["a", "b"],
        ["b", "a"],
      ],
    );
    expect(order.sort()).toEqual(["a", "b"]);
  });
});

describe("backup envelope", () => {
  const valid = {
    format: BACKUP_FORMAT,
    version: 1,
    createdAt: "2026-10-11T00:00:00.000Z",
    tables: [{ name: "profiles", rows: [{ id: "p1" }] }],
  };

  it("accepts the current version and rejects malformed or future payloads", () => {
    expect(() => validateBackup(valid)).not.toThrow();
    expect(() => validateBackup({ ...valid, version: 2 })).toThrow("unsupported backup version: 2");
    expect(() =>
      validateBackup({ ...valid, tables: [{ name: "profiles;drop", rows: [] }] }),
    ).toThrow("invalid table name");
    expect(() =>
      validateBackup({
        ...valid,
        tables: [
          { name: "profiles", rows: [] },
          { name: "profiles", rows: [] },
        ],
      }),
    ).toThrow("duplicate table");
  });
});

describe("backup delivery", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("keeps the caption under Telegram's limit however many tables there are", () => {
    const tables = Array.from({ length: 120 }, (_, i) => ({
      name: `table_with_a_long_name_${i}`,
      rows: Array.from({ length: 3 }, () => ({})),
    }));
    tables.push({ name: "profiles", rows: [{}, {}] }, { name: "leads", rows: [{}] });
    const caption = backupCaption("2026-10-13", tables);
    expect(caption.length).toBeLessThanOrEqual(CAPTION_MAX);
    expect(caption).toContain("2026-10-13");
    expect(caption).toContain("Таблиц: 122, записей: 363.");
    expect(caption).toContain("анкет: 2 · заявок: 1");
    expect(caption).not.toContain("клиентов");
  });

  it("sends to every owner and reports Telegram's reason for the ones that failed", async () => {
    vi.stubEnv("BOT_TOKEN", "1:x");
    vi.stubEnv("ADMIN_IDS", "11, 22");
    const fetchMock = vi.fn(async (_url: string, init: { body: FormData }) =>
      init.body.get("chat_id") === "11"
        ? new Response(JSON.stringify({ ok: true }), { status: 200 })
        : new Response(JSON.stringify({ ok: false, description: "Bad Request: chat not found" }), {
            status: 400,
          }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await sendToAdmins(Buffer.from("x"), "f.vhb", "caption");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res).toEqual({ sent: 1, failed: ["22: HTTP 400 (Bad Request: chat not found)"] });
  });
  it("does not put upstream response or exception text into the backup report", async () => {
    vi.stubEnv("BOT_TOKEN", "1:x");
    vi.stubEnv("ADMIN_IDS", "11, 22");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          '{"ok":false,"description":"Bad Request: chat not found synthetic-hidden-response"}',
          { status: 400 },
        ),
      )
      .mockRejectedValueOnce(new Error("synthetic-hidden-transport"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(sendToAdmins(Buffer.from("x"), "f.vhb", "caption")).resolves.toEqual({
      sent: 0,
      failed: ["11: HTTP 400", "22: приём файла не подтверждён"],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
