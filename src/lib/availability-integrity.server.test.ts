import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  hold: vi.fn(async () => ({ ok: true })),
  confirm: vi.fn(async () => ({ ok: true })),
  release: vi.fn(async () => true),
  slot: vi.fn(async () => null),
  reservation: vi.fn(async () => null),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    validator: (validate: (d: unknown) => unknown) => ({
      handler: (handler: (args: { data: unknown }) => unknown) => (args: { data: unknown }) =>
        handler({ data: validate(args.data) }),
    }),
  }),
}));
vi.mock("@/server/telegram-auth", () => ({
  requireAdmin: (s: string) => {
    if (s !== "admin") throw new Error("UNAUTHORIZED");
    return { id: 1 };
  },
}));
vi.mock("@/server/availability-integrity", () => ({
  createAvailabilityHold: state.hold,
  confirmAvailability: state.confirm,
  releaseAvailabilityReservation: state.release,
  getAvailabilitySlot: state.slot,
  getAvailabilityReservation: state.reservation,
}));

const fns = await import("./availability-integrity.server");
const id = "00000000-0000-4000-8000-000000000001";
const hold = {
  resourceKey: "profile:1",
  startAt: "2026-10-20T10:00:00Z",
  endAt: "2026-10-20T12:00:00Z",
  idempotencyKey: "key-12345678",
};

beforeEach(() => vi.clearAllMocks());

describe("availability endpoints require an admin", () => {
  it("rejects anonymous callers before touching reservations", async () => {
    await expect(async () => fns.availabilityHold({ data: hold })).rejects.toThrow("UNAUTHORIZED");
    await expect(async () =>
      fns.availabilityConfirm({ data: { reservationId: id, idempotencyKey: "key-12345678" } }),
    ).rejects.toThrow("UNAUTHORIZED");
    await expect(async () =>
      fns.availabilityRelease({ data: { reservationId: id } }),
    ).rejects.toThrow("UNAUTHORIZED");
    await expect(async () => fns.availabilitySlot({ data: hold })).rejects.toThrow("UNAUTHORIZED");
    await expect(async () =>
      fns.availabilityReservation({ data: { reservationId: id } }),
    ).rejects.toThrow("UNAUTHORIZED");
    for (const fn of Object.values(state)) expect(fn).not.toHaveBeenCalled();
  });

  it("passes the request through for an admin without the initData field", async () => {
    await fns.availabilityHold({ data: { ...hold, initData: "admin" } });
    expect(state.hold).toHaveBeenCalledWith(hold);
    await fns.availabilityRelease({ data: { reservationId: id, initData: "admin" } });
    expect(state.release).toHaveBeenCalledWith(id);
  });
});
