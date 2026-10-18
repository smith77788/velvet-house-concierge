import { describe, expect, it } from "vitest";
import {
  guestAppKeyboard,
  nonAdminHint,
  publicHelp,
  unavailableDeepLink,
  unknownCommandText,
} from "./index";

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

  it("lists every guest command in /help", () => {
    for (const locale of ["ru", "en", "ar"] as const) {
      const help = publicHelp(locale, true);
      for (const cmd of [
        "/premium",
        "/terms",
        "/news",
        "/chats",
        "/stop",
        "/profile",
        "/bonus",
        "/forget",
        "/check",
        "/join",
        "/my",
      ])
        expect(help).toContain(cmd);
    }
  });

  it("gives guests one clear Mini App entry point", () => {
    expect(guestAppKeyboard("ru", "")).toBeUndefined();
    const urls = guestAppKeyboard("ru", "https://x.app")!
      .inline_keyboard.flat()
      .map((b) => ("web_app" in b ? b.web_app?.url : ""));
    expect(urls).toEqual(["https://x.app"]);
  });

  it("answers commands nobody handled instead of staying silent", () => {
    expect(unknownCommandText("ru", "/stop")).toContain("/chats");
    expect(unknownCommandText("en", "/cancel")).toContain("nothing to cancel");
    expect(unknownCommandText("ru", "/foo@bot")).toContain("/foo");
    expect(unknownCommandText("ru", "/foo")).toContain("/help");
    expect(unknownCommandText("ru", "/foo", true)).toContain("/menu");
  });
});
