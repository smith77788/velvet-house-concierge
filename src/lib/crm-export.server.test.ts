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
const dbState = vi.hoisted(() => ({ available: true }));
vi.mock("@/server/db", () => ({ dbAvailable: () => dbState.available }));
vi.mock("@/server/crm", () => ({
  CLIENT_RETENTION_KEY: "retention",
  DEFAULT_TEMPLATES: [],
  TEMPLATES_KEY: "templates",
  clientsMatching: vi.fn(),
  countClientAccess: vi.fn(),
  exportClients: vi.fn(),
  listClients: vi.fn(),
  clientStats: vi.fn(),
  audit: vi.fn(),
}));

import { crmExport, crmExportAccessCounts, crmList, crmOverview } from "./crm.server";
import { requireOwner, requirePerm } from "@/server/telegram-auth";
import {
  clientsMatching,
  countClientAccess,
  exportClients,
  listClients,
  clientStats,
} from "@/server/crm";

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
    expect(reader).toHaveBeenCalledExactlyOnceWith(
      { q: "Synthetic", managerId: 777 },
      { primaryBotStatus: true },
    );
  });

  it("preserves unscoped exports and rejects a caller-supplied manager", async () => {
    const filter = { mine: false, q: "Synthetic", managerId: 888 };
    await crmExport({ data: { initData: "owner", filter, format: "csv", delivery: "download" } });
    expect(exportClients).toHaveBeenCalledExactlyOnceWith(
      { q: "Synthetic" },
      { primaryBotStatus: true },
    );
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

describe("grouped export counts", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireOwner).mockReturnValue({ id: 777, first_name: "Synthetic owner" });
  });

  it("reads only the signed owner’s Mine scope, not a supplied manager id", async () => {
    const filter = { mine: true, managerId: 888, tag: "synthetic", bot: "blocked" } as const;
    await crmExportAccessCounts({ data: { initData: "signed", filter } });
    expect(requireOwner).toHaveBeenCalledExactlyOnceWith("signed");
    expect(countClientAccess).toHaveBeenCalledExactlyOnceWith({
      tag: "synthetic",
      bot: "blocked",
      managerId: 777,
    });
    expect(listClients).not.toHaveBeenCalled();
    expect(exportClients).not.toHaveBeenCalled();
  });

  it("denies before ever reading counts for a nonowner", async () => {
    vi.mocked(requireOwner).mockImplementation(() => {
      throw new Error("no owner");
    });
    await expect(
      crmExportAccessCounts({ data: { initData: "viewer", filter: {} } }),
    ).rejects.toThrow("no owner");
    expect(countClientAccess).not.toHaveBeenCalled();
  });
});

describe("operator list proves its permission before enabling bot evidence", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requirePerm).mockReturnValue({ id: 41, first_name: "Synthetic manager" });
    vi.mocked(listClients).mockResolvedValue({ rows: [], total: 0 });
  });

  it("scopes evidence to the signed-in manager, not an injected manager id", async () => {
    const filter = { mine: true, access: "unconfirmed", managerId: 42 } as const;
    await crmList({ data: { initData: "manager", filter } });
    expect(requirePerm).toHaveBeenCalledExactlyOnceWith("manager", "leads");
    expect(listClients).toHaveBeenCalledExactlyOnceWith(
      { access: "unconfirmed", managerId: 41 },
      { primaryBotStatus: true },
    );
  });

  it("does not enable or read evidence without leads permission", async () => {
    vi.mocked(requirePerm).mockImplementation(() => {
      throw new Error("no leads permission");
    });
    await expect(
      crmList({ data: { initData: "unauthorized", filter: { access: "unconfirmed" } } }),
    ).rejects.toThrow("no leads permission");
    expect(listClients).not.toHaveBeenCalled();
  });
});

describe("CRM unavailable database is not an empty directory", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requirePerm).mockReturnValue({ id: 41, first_name: "Synthetic manager" });
  });

  it("rejects both directory and overview instead of returning zero", async () => {
    dbState.available = false;
    try {
      await expect(crmList({ data: { initData: "manager", filter: {} } })).rejects.toThrow(
        "База данных не подключена",
      );
      await expect(crmOverview({ data: { initData: "manager" } })).rejects.toThrow(
        "База данных не подключена",
      );
      expect(listClients).not.toHaveBeenCalled();
      expect(clientStats).not.toHaveBeenCalled();
    } finally {
      dbState.available = true;
    }
  });

  it("still returns a confirmed empty directory for an available database", async () => {
    vi.mocked(listClients).mockResolvedValue({ rows: [], total: 0 });
    await expect(crmList({ data: { initData: "manager", filter: {} } })).resolves.toEqual({
      rows: [],
      total: 0,
    });
    expect(requirePerm).toHaveBeenCalledExactlyOnceWith("manager", "leads");
  });
});
