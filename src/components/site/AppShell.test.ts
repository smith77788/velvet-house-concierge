import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(fileURLToPath(new URL("./AppShell.tsx", import.meta.url)), "utf8");

describe("AppShell component contract", () => {
  it("owns the safe-area and fixed-layer primitives", () => {
    expect(source).toContain("data-app-shell-topbar");
    expect(source).toContain("data-app-shell-main");
    expect(source).toContain("data-app-shell-cta");
    expect(source).toContain("data-app-shell-bottom");
    expect(source).toContain("env(safe-area-inset-top");
    expect(source).toContain("env(safe-area-inset-bottom");
  });

  it("exposes browser fallback, RTL direction and async state hooks", () => {
    expect(source).toContain("data-app-shell-runtime={runtime.mode}");
    expect(source).toContain("data-app-shell-auth={runtime.auth}");
    expect(source).toContain("dir={resolveAppShellDirection(direction)}");
    expect(source).toContain("AppShellStateBoundary");
    expect(source).toContain("AppShellAction");
  });
});
