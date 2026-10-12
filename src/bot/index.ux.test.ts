import { describe, expect, it } from "vitest";
import { nonAdminHint, publicHelp, unavailableDeepLink } from "./index";

describe("bot onboarding copy", () => {
  it("keeps public handoff localized and does not expose admin details", () => {
    expect(nonAdminHint("ru")).toContain("/start");
    expect(nonAdminHint("en")).toContain("/start");
    expect(nonAdminHint("en")).not.toContain("ADMIN_IDS");
  });

  it("explains the available guest actions when the app is unavailable", () => {
    const help = publicHelp("ru", false);
    expect(help).toContain("Приложение сейчас недоступно");
    expect(help).toContain("/premium");
    expect(help).toContain("/paysupport");
  });

  it("gives shared profile links a recoverable fallback", () => {
    expect(unavailableDeepLink("en", "profile")).toContain("/help");
    expect(unavailableDeepLink("ru", "app")).toContain("позже");
  });
});
