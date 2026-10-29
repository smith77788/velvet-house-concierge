import { describe, expect, it } from "vitest";
import { todayQueue, type Attention, type Tab } from "./admin-shell-model";

const allQueueTabs = new Set<Tab>([
  "chats",
  "leads",
  "imports",
  "trust",
  "reviews",
  "placement",
  "health",
]);

describe("todayQueue", () => {
  it("groups loaded attention counts and keeps their destinations", () => {
    const sections = todayQueue(
      {
        chats: 2,
        leads: 4,
        leadsNoOutcome: 2,
        importReview: 3,
        trust: 1,
        reviews: 5,
        placement: 6,
        pendingAccess: 7,
        healthAlerts: 1,
      },
      allQueueTabs,
    );

    expect(sections.map((section) => section.id)).toEqual([
      "urgent",
      "leads",
      "review",
      "access",
      "health",
    ]);
    expect(
      sections.flatMap((section) => section.items).map((item) => [item.id, item.count]),
    ).toEqual([
      ["flagged-chats", 2],
      ["new-leads", 4],
      ["no-outcome", 2],
      ["import-review", 3],
      ["trust-review", 1],
      ["placement-review", 6],
      ["pending-reviews", 5],
      ["pending-access", 7],
      ["health-alerts", 1],
    ]);
  });

  it("does not expose tabs outside the manager's permissions", () => {
    const counts: Attention = {
      chats: 2,
      leads: 4,
      importReview: 3,
      trust: 1,
      reviews: 5,
      placement: 6,
      pendingAccess: 7,
      healthAlerts: 1,
    };

    const sections = todayQueue(counts, new Set<Tab>(["leads", "trust"]));

    expect(sections).toEqual([
      {
        id: "leads",
        label: "Новые заявки",
        items: [
          expect.objectContaining({ id: "new-leads", tab: "leads" }),
          expect.objectContaining({ id: "no-outcome", tab: "leads" }),
        ],
      },
      {
        id: "review",
        label: "Импорт и доверие",
        items: [expect.objectContaining({ id: "trust-review", tab: "trust" })],
      },
    ]);
  });

  it("retains zero and loading counts so the UI can render empty/loading states", () => {
    const sections = todayQueue(
      { chats: 0, leads: undefined, healthAlerts: 0 },
      new Set<Tab>(["chats", "leads", "health"]),
    );

    expect(sections.flatMap((section) => section.items)).toEqual([
      expect.objectContaining({ id: "flagged-chats", count: 0 }),
      expect.objectContaining({ id: "new-leads", count: undefined }),
      expect.objectContaining({ id: "no-outcome", count: undefined }),
      expect.objectContaining({ id: "health-alerts", count: 0 }),
    ]);
  });
});
