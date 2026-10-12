import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  fileURLToPath(new URL("./AvailabilityWatch.tsx", import.meta.url)),
  "utf8",
);

describe("AvailabilityWatch async action", () => {
  it("exposes a deterministic pending state while mutations are in flight", () => {
    expect(source).toContain("const busy = save.isPending || cancel.isPending;");
    expect(source).toContain("aria-busy={busy || undefined}");
    expect(source).toContain("disabled={busy}");
    expect(source).toContain("{busy ? labels.pending : active ? labels.on : labels.off}");
  });
});
