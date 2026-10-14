import { describe, expect, it } from "vitest";
import { nextUnannouncedMatches, pairKey } from "./photo-hash";

const match = (id: string, distance = 0) => ({
  key: pairKey(`photo-${id}-a`, `photo-${id}-b`),
  a: {
    photoId: `photo-${id}-a`,
    profileId: `profile-${id}-a`,
    profileName: `A ${id}`,
    fileName: `${id}-a.jpg`,
    hash: "0000000000000000",
  },
  b: {
    photoId: `photo-${id}-b`,
    profileId: `profile-${id}-b`,
    profileName: `B ${id}`,
    fileName: `${id}-b.jpg`,
    hash: "0000000000000000",
  },
  distance,
});

describe("nextUnannouncedMatches", () => {
  it("does not mark or skip matches beyond the notification batch", () => {
    const matches = [match("1"), match("2"), match("3")];

    expect(nextUnannouncedMatches(matches, new Set(), 2)).toEqual(matches.slice(0, 2));
    expect(nextUnannouncedMatches(matches, new Set([matches[0].key]), 2)).toEqual(
      matches.slice(1),
    );
  });

  it("ignores already reviewed pairs and handles an exhausted queue", () => {
    const matches = [match("1"), match("2")];

    expect(nextUnannouncedMatches(matches, new Set(matches.map((item) => item.key)))).toEqual([]);
    expect(nextUnannouncedMatches(matches, new Set(), 0)).toEqual([]);
  });
});
