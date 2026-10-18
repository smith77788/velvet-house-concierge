import { describe, expect, it } from "vitest";
import { shouldRenderTabBar } from "./TabBar";

describe("tab bar route visibility", () => {
  it.each(["/", "/profiles", "/contact", "/chats", "/me", "/services"])(
    "keeps the shared tab bar on %s",
    (pathname) => {
      expect(shouldRenderTabBar(pathname)).toBe(true);
    },
  );

  it.each(["/profiles/123", "/chats/123", "/premium", "/match", "/admin"])(
    "does not reserve the shared tab bar on %s",
    (pathname) => {
      expect(shouldRenderTabBar(pathname)).toBe(false);
    },
  );
});
