import { describe, expect, it } from "vitest";
import { directoryReadState, validDirectoryPage } from "./crm-directory-read";

const empty = { pages: [{ rows: [], total: 0 }], pageParams: [0] };
const ready = {
  isSuccess: true,
  isError: false,
  isFetching: false,
  isPlaceholderData: false,
  fetchStatus: "idle" as const,
  data: empty,
};

describe("directory receipt", () => {
  it("can claim empty only from the successful settled current read", () => {
    expect(directoryReadState(ready, true)).toBe("ready");
    expect(directoryReadState(ready, false)).toBe("pending-search");
    expect(directoryReadState({ ...ready, isError: true }, true)).toBe("error");
    expect(directoryReadState({ ...ready, fetchStatus: "paused" }, true)).toBe("paused");
    expect(directoryReadState({ ...ready, fetchStatus: "paused", data: undefined }, true)).toBe(
      "paused",
    );
    expect(directoryReadState({ ...ready, isFetching: true, fetchStatus: "fetching" }, true)).toBe(
      "checking",
    );
    expect(directoryReadState({ ...ready, isPlaceholderData: true }, true)).toBe("checking");
    expect(
      directoryReadState(
        { ...ready, isFetching: true, fetchStatus: "fetching", data: undefined },
        true,
      ),
    ).toBe("loading");
    expect(directoryReadState({ ...ready, isSuccess: false, data: undefined }, true)).toBe(
      "loading",
    );
    expect(directoryReadState({ ...ready, data: { pages: [] } }, true)).toBe("error");
    expect(
      directoryReadState(
        { ...ready, data: { pages: [{ rows: [], total: null }], pageParams: [0] } },
        true,
      ),
    ).toBe("error");
  });

  it("rejects a malformed count and a contradictory initial empty page", () => {
    for (const page of [
      null,
      {},
      { rows: [] },
      { rows: [], total: false },
      { rows: [], total: null },
      { rows: [], total: -1 },
      { rows: [], total: "0" },
      { rows: [], total: 1 },
      { rows: [{}], total: 0 },
    ])
      expect(validDirectoryPage(page, 0)).toBe(false);
    expect(validDirectoryPage({ rows: [], total: 0 }, 0)).toBe(true);
    expect(validDirectoryPage({ rows: [{}], total: 1 }, 0)).toBe(true);
    expect(validDirectoryPage({ rows: [{}], total: 40 }, 0)).toBe(true);
    expect(validDirectoryPage({ rows: [], total: 0 }, 40)).toBe(true);
    expect(validDirectoryPage({ rows: [], total: 999 }, 40)).toBe(false);
    expect(validDirectoryPage({ rows: [{}], total: 40 }, 40)).toBe(false);
    expect(validDirectoryPage({ rows: [{}], total: 41 }, 40)).toBe(true);
    expect(
      directoryReadState(
        {
          ...ready,
          data: {
            pages: [
              { rows: [{}], total: 41 },
              { rows: [{}], total: 40 },
            ],
            pageParams: [0, 40],
          },
        },
        true,
      ),
    ).toBe("error");
  });
});
