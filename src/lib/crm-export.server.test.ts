import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  createServerFn: () => ({
    validator: (parse: (data: unknown) => unknown) => ({
      handler:
        (run: (input: { data: unknown }) => unknown) =>
        ({ data }: { data: unknown }) =>
          run({ data: parse(data) }),
    }),
  }),
}));
vi.mock("@/server/telegram-auth", () => ({
  requireOwner: vi.fn(),
  requirePerm: vi.fn(),
}));
vi.mock("@/server/db", () => ({ dbAvailable: () => true }));
vi.mock("@/server/crm", () => ({
  CLIENT_RETENTION_KEY: "retention",
  DEFAULT_TEMPLATES: [],
  TEMPLATES_KEY: "templates",
  clientsMatching: vi.fn(),
  exportClients: vi.fn(),
  audit: vi.fn(),
}));

import { crmExport } from "./crm.server";
import { requireOwner } from "@/server/telegram-auth";
import { clientsMatching, exportClients } from "@/server/crm";

describe("CRM exports respect the current manager filter", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireOwner).mockReturnValue({ id: 777, first_name: "Test owner" });
    vi.mocked(exportClients).mockResolvedValue({ header: ["Name"], rows: [] });
    vi.mocked(clientsMatching).mockResolvedValue([]);
  });

  it.each(["csv", "xlsx", "vcf"] as const)("scopes %s to the signed owner", async (format) => {
    await crmExport({
      data: {
        initData: "owner",
        filter: { mine: true, q: "Synthetic" },
        format,
        delivery: "download",
      },
    });
    const reader = format === "vcf" ? clientsMatching : exportClients;
    expect(reader).toHaveBeenCalledExactlyOnceWith({ q: "Synthetic", managerId: 777 });
  });

  it("preserves unscoped exports and rejects a caller-supplied manager", async () => {
    const filter = { mine: false, q: "Synthetic", managerId: 888 };
    await crmExport({ data: { initData: "owner", filter, format: "csv", delivery: "download" } });
    expect(exportClients).toHaveBeenCalledExactlyOnceWith({ q: "Synthetic" });
  });

  it("does not read any export data without owner authority", async () => {
    vi.mocked(requireOwner).mockImplementation(() => {
      throw new Error("no owner");
    });
    await expect(
      crmExport({
        data: { initData: "nonowner", filter: { mine: true }, format: "vcf", delivery: "download" },
      }),
    ).rejects.toThrow("no owner");
    expect(clientsMatching).not.toHaveBeenCalled();
    expect(exportClients).not.toHaveBeenCalled();
  });
});
