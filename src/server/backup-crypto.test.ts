import { describe, expect, it } from "vitest";
import { backupPassword, decryptBackup, encryptBackup } from "./backup-crypto";

describe("backup encryption", () => {
  const data = Buffer.from(JSON.stringify({ guest: "+7 900 000-00-00" }));

  it("round-trips and hides the content", () => {
    const enc = encryptBackup(data, "correct horse battery");
    expect(enc.includes(Buffer.from("+7 900"))).toBe(false);
    expect(decryptBackup(enc, "correct horse battery").equals(data)).toBe(true);
  });

  it("rejects a wrong password", () => {
    const enc = encryptBackup(data, "correct horse battery");
    expect(() => decryptBackup(enc, "wrong password!!")).toThrow();
  });

  it("rejects a truncated encrypted file before attempting decryption", () => {
    expect(() => decryptBackup(Buffer.from("VHB1"), "correct horse battery")).toThrow(
      "truncated encrypted backup",
    );
  });

  it("requires a long enough password", () => {
    expect(backupPassword("short")).toBeNull();
    expect(backupPassword(undefined)).toBeNull();
    expect(backupPassword("  a-long-password  ")).toBe("a-long-password");
  });
});
