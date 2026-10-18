import { describe, expect, it } from "vitest";
import {
  deriveRequestMission,
  intentToConciergeSearch,
  type RequestMissionInput,
} from "./request-mission";

const base: RequestMissionInput = {
  intent: { city: "all", date: "", budget: "", services: [], legs: [] },
  isLoading: false,
  hereCount: 0,
  travelCount: 0,
};

describe("request mission", () => {
  it("starts as an intent-capture operation without pretending to search", () => {
    expect(deriveRequestMission(base)).toMatchObject({
      state: "draft",
      operation: "capture_intent",
      canOpenRequest: false,
      canShowCatalog: false,
    });
  });

  it("binds a live catalog scan to the request state", () => {
    expect(
      deriveRequestMission({
        ...base,
        intent: { ...base.intent, city: "dubai", date: "2026-10-20" },
        isLoading: true,
        hereCount: 0,
      }),
    ).toMatchObject({
      state: "checking",
      operation: "scan_catalog",
      canOpenRequest: false,
      steps: [
        { id: "intent", state: "complete" },
        { id: "signal", state: "active" },
        { id: "request", state: "waiting" },
      ],
    });
  });

  it("blocks handoff until every route leg is complete", () => {
    expect(
      deriveRequestMission({
        ...base,
        intent: {
          ...base.intent,
          city: "dubai",
          date: "2026-10-20",
          legs: [{ city: "abu-dhabi", date: "" }],
        },
        hereCount: 4,
      }),
    ).toMatchObject({
      state: "route_incomplete",
      operation: "complete_route",
      canOpenRequest: false,
    });
  });

  it("makes the concierge handoff explicit when a personal selection is needed", () => {
    expect(
      deriveRequestMission({
        ...base,
        intent: {
          ...base.intent,
          city: "dubai",
          budget: "up to 700$",
          services: ["social-companionship"],
        },
        hereCount: 3,
      }),
    ).toMatchObject({
      state: "concierge",
      operation: "handoff_request",
      canOpenRequest: true,
      canShowCatalog: true,
    });
  });

  it("serializes the same brief for the existing contact route", () => {
    expect(
      intentToConciergeSearch({
        city: "dubai",
        date: "2026-10-20",
        budget: " up to 700$ ",
        services: ["social-companionship", "english"],
        legs: [{ city: "abu-dhabi", date: "2026-10-21" }],
      }),
    ).toEqual({
      city: "dubai",
      date: "2026-10-20",
      budget: "up to 700$",
      services: "social-companionship,english",
      route: "dubai:2026-10-20,abu-dhabi:2026-10-21",
    });
  });
});
