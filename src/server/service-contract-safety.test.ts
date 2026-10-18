import { describe, expect, it } from "vitest";
import {
  clientRequestRoomView,
  diffCommitment,
  type CommitmentConditions,
  type RequestRoomView,
} from "./request-room";

const serviceContract = [
  {
    slug: "social-companionship",
    title: { ru: "Сопровождение", en: "Companionship", ar: "مرافقة" },
    description: { ru: "Описание", en: "Description", ar: "الوصف" },
    includedWithTime: true,
  },
];

const base: CommitmentConditions = {
  city: "Dubai",
  date: "2026-10-20",
  duration: "2 hours",
  availability: "confirmed",
  amountMinor: 1000,
  currency: "AED",
  paymentReference: null,
  paymentVerifiedAt: null,
  validUntil: "2026-10-21T00:00:00.000Z",
  notes: null,
  plannerAcknowledged: false,
  plannerSnapshotHash: null,
  serviceContract,
};

describe("service contract compatibility boundary", () => {
  it("includes contract changes in the immutable commitment diff", () => {
    const next = {
      ...base,
      serviceContract: [{ ...serviceContract[0], includedWithTime: false }],
    };
    expect(diffCommitment(base, next).serviceContract).toEqual({
      before: serviceContract,
      after: next.serviceContract,
    });
    expect(JSON.stringify(diffCommitment(base, next))).not.toMatch(/createdBy|actor/);
  });

  it("does not report a false change for an equivalent contract copy", () => {
    const next = { ...base, serviceContract: serviceContract.map((service) => ({ ...service })) };
    expect(diffCommitment(base, next)).not.toHaveProperty("serviceContract");
  });

  it("keeps the contract visible while redacting manager payment references", () => {
    const room = {
      id: "11111111-1111-4111-8111-111111111111",
      leadId: "22222222-2222-4222-8222-222222222222",
      state: "quote" as const,
      version: 2,
      snapshot: {
        profileId: null,
        profileName: "Profile",
        city: "Dubai",
        date: null,
        duration: null,
        language: null,
        notes: null,
        locale: "en" as const,
      },
      createdAt: "2026-10-15T00:00:00.000Z",
      updatedAt: "2026-10-15T00:00:00.000Z",
      currentCommitmentVersion: 1,
      commitments: [
        {
          ...base,
          paymentReference: "internal-payment-reference",
          version: 1,
          status: "active" as const,
          diff: {},
          createdAt: "2026-10-15T00:00:00.000Z",
        },
      ],
      planner: null,
      availabilityHold: null,
    } as RequestRoomView;

    const client = clientRequestRoomView(room);
    expect(client.commitments[0]?.serviceContract).toEqual(serviceContract);
    expect(client.commitments[0]?.paymentReference).toBeNull();
    expect(room.commitments[0]?.paymentReference).toBe("internal-payment-reference");
  });
});
