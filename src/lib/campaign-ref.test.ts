import { describe, expect, it } from "vitest";
import { campaignFromSearch } from "./campaign-ref";

describe("campaign link on the website", () => {
  it("reads ?c= and ?src= codes and ignores anything else", () => {
    expect(campaignFromSearch("?c=Lux_Moscow")).toBe("lux_moscow");
    expect(campaignFromSearch("?src=src_lux")).toBe("lux");
    expect(campaignFromSearch("?c=<script>")).toBeNull();
    expect(campaignFromSearch("?city=moscow")).toBeNull();
    expect(campaignFromSearch("")).toBeNull();
  });
});
