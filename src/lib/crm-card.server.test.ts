import { beforeEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  requirePerm: vi.fn((_initData: string, _permission: string) => ({ id: 41 })),
  getCard: vi.fn(async () => ({ botReachability: "unknown" })),
}));
vi.mock("@tanstack/react-start", async (load) => ({
  ...(await load<typeof import("@tanstack/react-start")>()),
  createServerFn: () => ({
    validator: (validate: (input: unknown) => unknown) => ({
      handler: (handler: (args: { data: unknown }) => unknown) => (args: { data: unknown }) =>
        handler({ data: validate(args.data) }),
    }),
  }),
}));
vi.mock("@/server/telegram-auth", async (load) => ({
  ...(await load<typeof import("@/server/telegram-auth")>()),
  requirePerm: fixture.requirePerm,
}));
vi.mock("@/server/db", async (load) => ({
  ...(await load<typeof import("@/server/db")>()),
  dbAvailable: () => true,
}));
vi.mock("@/server/crm", async (load) => ({
  ...(await load<typeof import("@/server/crm")>()),
  getClientCard: fixture.getCard,
}));

const { crmCard } = await import("./crm.server");
const id = "00000000-0000-4000-8000-000000000010";

beforeEach(() => vi.clearAllMocks());

it("asks for bound status only after the existing leads permission check", async () => {
  expect(await crmCard({ data: { initData: "fixture", id } })).toEqual({
    botReachability: "unknown",
  });
  expect(fixture.requirePerm).toHaveBeenCalledWith("fixture", "leads");
  expect(fixture.getCard).toHaveBeenCalledWith(id, { primaryBotStatus: true });
});

it("does not load a card or its status when access is denied", async () => {
  fixture.requirePerm.mockImplementationOnce(() => {
    throw new Error("FORBIDDEN");
  });
  await expect(crmCard({ data: { initData: "", id } })).rejects.toThrow("FORBIDDEN");
  expect(fixture.getCard).not.toHaveBeenCalled();
});
