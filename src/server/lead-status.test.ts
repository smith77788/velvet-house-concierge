import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const leads = new Map<
  string,
  {
    status: string;
    tg_user_id: number | null;
    locale: string;
    profile_name?: string;
    city?: string;
    created_at?: string;
  }
>();
vi.mock("./db", () => ({
  dbAvailable: () => true,
  insertLead: async () => "id",
  getLeadById: async (id: string) => (leads.has(id) ? { id, ...leads.get(id) } : null),
  updateLeadStatus: async (id: string, status: string) => {
    const lead = leads.get(id)!;
    const changed = lead.status !== status;
    lead.status = status;
    return changed;
  },
}));

vi.mock("./dialogs", () => ({ logBotMessage: async () => {} }));
vi.mock("./crm", () => ({
  linkNewLead: async () => {},
  recordLeadStatusEvent: async () => {},
  wantsStatusUpdates: async () => true,
}));
const statusLog: [string, string][] = [];
vi.mock("./analytics", () => ({
  recordLeadStatus: async (id: string, status: string) => {
    statusLog.push([id, status]);
  },
}));

const { changeLeadStatus, clientText, leadStatusMessage } = await import("./inquiry");

describe("changeLeadStatus", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    process.env.BOT_TOKEN = "1:abc";
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset().mockResolvedValue(new Response("{}", { status: 200 }));
    leads.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.BOT_TOKEN;
  });

  it("tells the guest when a new lead is taken into work, in their language", async () => {
    leads.set("a", { status: "new", tg_user_id: 42, locale: "en" });
    await changeLeadStatus("a", "in_progress");
    expect(leads.get("a")!.status).toBe("in_progress");
    expect(statusLog).toContainEqual(["a", "in_progress"]);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({ chat_id: 42, text: clientText("in_progress", "en") });
  });

  it('does not repeat "a manager has it" for a request made minutes ago', async () => {
    const fresh = new Date(Date.now() - 6 * 60_000).toISOString();
    leads.set("f", { status: "new", tg_user_id: 42, locale: "ru", created_at: fresh });
    await changeLeadStatus("f", "in_progress");
    expect(leads.get("f")!.status).toBe("in_progress");
    expect(fetchMock).not.toHaveBeenCalled();
    await changeLeadStatus("f", "closed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("notifies Telegram guests on close and stays quiet for website leads", async () => {
    leads.set("web", { status: "new", tg_user_id: null, locale: "ru" });
    leads.set("tg", { status: "in_progress", tg_user_id: 42, locale: "ru" });
    await changeLeadStatus("web", "in_progress");
    await changeLeadStatus("tg", "closed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({ chat_id: 42, text: clientText("closed", "ru") });
    expect(leads.get("tg")!.status).toBe("closed");
    await changeLeadStatus("tg", "closed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("still changes the status when the guest cannot be messaged", async () => {
    leads.set("b", { status: "new", tg_user_id: 7, locale: "ru" });
    fetchMock.mockResolvedValue(new Response("{}", { status: 403 }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await changeLeadStatus("b", "in_progress");
    expect(leads.get("b")!.status).toBe("in_progress");
  });

  it("does not alert the owner when a guest has blocked the bot", async () => {
    process.env.ADMIN_IDS = "1";
    try {
      leads.set("c", { status: "new", tg_user_id: 8, locale: "ru" });
      fetchMock.mockResolvedValue(new Response("{}", { status: 403 }));
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      await changeLeadStatus("c", "in_progress");
      await new Promise((r) => setTimeout(r, 0));
      // Only the guest message itself: no retry and no "server error" alert.
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      delete process.env.ADMIN_IDS;
    }
  });

  it("names the request and links to all requests when the app is configured", async () => {
    process.env.WEBAPP_URL = "app.example.com";
    try {
      const lead = {
        status: "new",
        tg_user_id: 5,
        locale: "ru",
        profile_name: "Анна",
        city: "dubai",
      };
      leads.set("d", lead);
      await changeLeadStatus("d", "in_progress");
      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body.text).toContain(clientText("in_progress", "ru"));
      expect(body.text).toContain("Запрос: Анна");
      expect(body.reply_markup.inline_keyboard[0][0]).toEqual({
        text: "✦ Мои заявки",
        web_app: { url: "https://app.example.com/me" },
      });
    } finally {
      delete process.env.WEBAPP_URL;
    }
  });
});

describe("leadStatusMessage", () => {
  it("escapes the request details and works without the app", () => {
    const m = leadStatusMessage("closed", { profile_name: "<b>X</b>", city: null, locale: "en" });
    expect(m.text).toContain("Request: &lt;b&gt;X&lt;/b&gt;");
    expect(m.replyMarkup).toBeUndefined();
    expect(leadStatusMessage("closed", { locale: "en" }).text).toBe(clientText("closed", "en"));
  });
});
