import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Api } from "grammy";
import { emptyBooking, type ReceptionState } from "@/server/ai-staff/reception";
import { runReception } from "./ai-reception";

const h = vi.hoisted(() => ({
  managerAt: null as Date | null,
  plan: "auto" as "auto" | "draft",
  turn: vi.fn(),
  save: vi.fn(async () => "2026-12-26 23:00:01.123456+00"),
  deliver: vi.fn(),
  send: vi.fn(async (_id: number, _text: string, _options?: unknown) => ({ message_id: 1 })),
  state: {} as ReceptionState,
}));
vi.mock("@/server/db", async (original) => ({
  ...(await original<object>()),
  dbAvailable: () => true,
  sql: () => async () => [{ at: h.managerAt }],
  getSettings: async () => ({}),
  listProfiles: async () => [],
}));
vi.mock("@/server/ai-staff/settings", async (original) => ({
  ...(await original<object>()),
  readAiStaffSettings: async () => ({
    enabled: true,
    modes: { reception: h.plan, cashier: "off", crm: "off" },
    name: "fixture",
    depositPercent: 0,
  }),
}));
vi.mock("@/server/ai-staff/reception", async (original) => ({
  ...(await original<object>()),
  loadState: async () => h.state,
  receptionTurn: h.turn,
  saveState: h.save,
}));
vi.mock("@/server/crm-plus", () => ({ recentMessages: async () => [] }));
vi.mock("@/server/inquiry", async (original) => ({
  ...(await original<object>()),
  deliverInquiry: h.deliver,
}));
vi.mock("@/server/telegram-auth", async (original) => ({
  ...(await original<object>()),
  adminIdsWith: () => [900],
}));
const clientId = "11111111-1111-4111-8111-111111111111";
const input = { clientId, guest: { id: 123 }, text: "Синтетическая заявка", media: null };
const api = { sendMessage: h.send } as unknown as Api;
beforeEach(() => {
  vi.clearAllMocks();
  h.managerAt = null;
  h.plan = "auto";
  h.state = {
    clientId,
    stage: "collect",
    booking: emptyBooking(),
    leadId: null,
    pendingReply: "",
    pausedUntil: null,
  };
  h.turn.mockReset();
});
const confirmed = () => ({
  ok: true,
  step: {
    state: { ...h.state, stage: "booked", booking: { ...h.state.booking, city: "Москва" } },
    fileLead: true,
    handoff: false,
    reply: "Дата подтверждена",
  },
});
describe("AI reception respects operator ownership", () => {
  it("rechecks queued admission before model or external effects", async () => {
    h.managerAt = new Date();
    await runReception(api, { ...input, plan: "auto" }, vi.fn());
    expect(h.turn).not.toHaveBeenCalled();
    expect(h.deliver).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
  });
  it("discards an in-flight model confirmation when the operator replied during inference", async () => {
    h.turn.mockImplementationOnce(async () => {
      h.managerAt = new Date();
      return confirmed();
    });
    await runReception(api, { ...input, plan: "auto" }, vi.fn());
    expect(h.turn).toHaveBeenCalledOnce();
    expect(h.deliver).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
  });
  it("draft mode saves a neutral suggestion without filing or confirming a booking", async () => {
    h.plan = "draft";
    h.turn.mockResolvedValueOnce(confirmed());
    await runReception(api, { ...input, plan: "draft" }, vi.fn());
    expect(h.deliver).not.toHaveBeenCalled();
    expect(h.save).toHaveBeenCalledWith(
      expect.objectContaining({
        stage: "collect",
        leadId: null,
        pendingReply: "Менеджер подтвердит дату и детали отдельно.",
        booking: expect.objectContaining({ city: "Москва" }),
      }),
    );
    expect(h.send).toHaveBeenCalledOnce();
    expect(h.send.mock.calls[0][0]).toBe(900);
    expect(h.send.mock.calls[0][1]).not.toContain("Дата подтверждена");
  });
});
