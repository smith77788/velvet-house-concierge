import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Static check over every admin-side server function: a manager's rights are
// enforced only by the guard the handler calls first, so a new handler that
// reaches for the bare requireAdmin() silently opens itself to every manager.

const LIB = join(process.cwd(), "src/lib");

type Fn = { file: string; name: string; guard: string };

function serverFns(): Fn[] {
  const out: Fn[] = [];
  for (const file of readdirSync(LIB).filter((f) => f.endsWith(".server.ts"))) {
    const src = readFileSync(join(LIB, file), "utf8");
    const parts = src.split(/export const (\w+) = createServerFn/);
    for (let i = 1; i < parts.length; i += 2) {
      const m = /require(Admin|Owner|Perm)\(([^)]*)\)/.exec(parts[i + 1]);
      const guard = !m
        ? "none"
        : m[1] === "Perm"
          ? `perm:${m[2].split(",").slice(1).join(",").replace(/\s/g, "")}`
          : m[1].toLowerCase();
      out.push({ file, name: parts[i], guard });
    }
  }
  return out;
}

// Read-only views every manager may see, whatever their permissions.
const ANY_ADMIN = new Set(["checkAdmin", "adminStats", "adminLaunchChecklist"]);

describe("admin server function guards", () => {
  const fns = serverFns();

  it("finds the admin handlers it is meant to check", () => {
    expect(fns.filter((f) => /^(admin|crm|mkt)[A-Z]/.test(f.name)).length).toBeGreaterThan(80);
  });

  it("gives every admin, CRM and marketing handler a permission or owner guard", () => {
    const loose = fns
      .filter((f) => /^(admin|crm|mkt)[A-Z]/.test(f.name) && !ANY_ADMIN.has(f.name))
      .filter((f) => f.guard === "none" || f.guard === "admin")
      .map((f) => `${f.file}: ${f.name} (${f.guard})`);
    expect(loose).toEqual([]);
  });

  it("keeps the sensitive handlers on their exact guard", () => {
    const guard = (name: string) => fns.find((f) => f.name === name)?.guard;
    // Gallery changes need the same right however the photo arrives.
    expect(guard("adminUploadPhoto")).toBe(guard("adminAddPhotoUrl"));
    expect(guard("adminUploadPhoto")).toBe('perm:"profiles"');
    // Bulk exports of contacts are the owner's call.
    expect(guard("adminExportLeads")).toBe("owner");
    expect(guard("crmExport")).toBe("owner");
    expect(guard("adminDeleteProfile")).toBe("owner");
  });
});
