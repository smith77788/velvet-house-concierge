import { describe, expect, it } from "vitest";
import { redactAdminAuditDetail } from "./admin-audit";

describe("unified admin audit redaction", () => {
  it("removes contact data and long numeric identifiers before the UI receives details", () => {
    expect(
      redactAdminAuditDetail("sent to @private_user +971 50 123 4567 alice@example.com 123456789"),
    ).toBe("sent to [@user] [phone] [email] [id]");
  });

  it("bounds operator detail text", () => {
    expect(redactAdminAuditDetail("x".repeat(500))).toHaveLength(240);
  });
});
