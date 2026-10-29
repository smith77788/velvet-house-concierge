import { describe, expect, it } from "vitest";
import { hamming, MATCH_DISTANCE, matchPairs, nextUnannouncedMatches, pairKey } from "./photo-hash";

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
    expect(nextUnannouncedMatches(matches, new Set([matches[0].key]), 2)).toEqual(matches.slice(1));
  });

  it("ignores already reviewed pairs and handles an exhausted queue", () => {
    const matches = [match("1"), match("2")];

    expect(nextUnannouncedMatches(matches, new Set(matches.map((item) => item.key)))).toEqual([]);
    expect(nextUnannouncedMatches(matches, new Set(), 0)).toEqual([]);
  });
});

describe("matchPairs at catalogue scale", () => {
  it("finds the same pairs as comparing every photo, and fast", () => {
    let seed = 3;
    const r = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const hex = () => Array.from({ length: 16 }, () => Math.floor(r() * 16).toString(16)).join("");
    const base = Array.from({ length: 30 }, hex);
    const photos = Array.from({ length: 3000 }, (_, i) => {
      let hash = r() < 0.3 ? base[Math.floor(r() * base.length)] : hex();
      // Flip a few random bits so near copies sit at distances 0–8.
      for (let k = Math.floor(r() * 9); k > 0; k--) {
        const pos = Math.floor(r() * 16);
        const digit = (parseInt(hash[pos], 16) ^ (1 << Math.floor(r() * 4))).toString(16);
        hash = hash.slice(0, pos) + digit + hash.slice(pos + 1);
      }
      return {
        photoId: `ph${i}`,
        profileId: `pr${Math.floor(i / 4)}`,
        profileName: "",
        fileName: "",
        hash,
      };
    });
    const brute: string[] = [];
    for (let i = 0; i < photos.length; i++)
      for (let j = i + 1; j < photos.length; j++)
        if (
          photos[i].profileId !== photos[j].profileId &&
          hamming(photos[i].hash, photos[j].hash) <= MATCH_DISTANCE
        )
          brute.push(pairKey(photos[i].photoId, photos[j].photoId));
    const started = Date.now();
    const fast = matchPairs(photos).map((m) => m.key);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(fast.length).toBeGreaterThan(0);
    expect([...fast].sort()).toEqual(brute.sort());
  });
});
