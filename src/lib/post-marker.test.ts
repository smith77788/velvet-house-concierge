import { describe, expect, it } from "vitest";
import { splitPostMarker, withPostMarker } from "./post-marker";

describe("post marker", () => {
  it("round-trips a post key after a referral base", () => {
    const tagged = withPostMarker("profiles_abcd2345", "girls");
    expect(tagged).toBe("profiles_abcd2345__pgirls");
    expect(splitPostMarker(tagged)).toEqual({ base: "profiles_abcd2345", postKey: "girls" });
  });

  it("tags a plain section param", () => {
    expect(splitPostMarker(withPostMarker("premium", "vip"))).toEqual({
      base: "premium",
      postKey: "vip",
    });
  });

  it("leaves unmarked params untouched (referral keeps working)", () => {
    expect(splitPostMarker("profiles_abcd2345")).toEqual({
      base: "profiles_abcd2345",
      postKey: null,
    });
    expect(splitPostMarker("premium")).toEqual({ base: "premium", postKey: null });
    expect(splitPostMarker(null)).toEqual({ base: "", postKey: null });
  });

  it("the stripped base still matches the referral extractor", () => {
    const { base } = splitPostMarker(withPostMarker("profiles_abcd2345", "concierge"));
    expect(/^(?:ref_|profiles_)([a-z2-9]{8})$/.exec(base)?.[1]).toBe("abcd2345");
  });

  it("the stripped base still matches the app section router", () => {
    const { base } = splitPostMarker(withPostMarker("profiles_abcd2345", "today"));
    expect(/^profiles_[a-z2-9]{8}$/i.test(base)).toBe(true);
  });

  it("ignores a malformed key rather than inventing one", () => {
    expect(withPostMarker("premium", "BAD KEY")).toBe("premium");
    expect(splitPostMarker("premium__p")).toEqual({ base: "premium__p", postKey: null });
  });
});
