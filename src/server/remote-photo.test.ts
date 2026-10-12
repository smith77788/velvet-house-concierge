import { describe, expect, it } from "vitest";
import { checkRemotePhotoUrl, downloadRemotePhoto, isBlockedAddress } from "./remote-photo";

describe("remote photo download guards", () => {
  it("blocks private, loopback, link-local and mapped addresses", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "::",
      "fd00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:a9fe:a9fe",
      "64:ff9b::7f00:1",
      "not-an-ip",
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
    for (const ip of ["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
      expect(isBlockedAddress(ip), ip).toBe(false);
    }
  });

  it("accepts only plain https URLs on the default port", () => {
    expect(checkRemotePhotoUrl("https://example.com/a.jpg")).not.toBeNull();
    for (const u of [
      "http://example.com/a.jpg",
      "file:///etc/passwd",
      "https://user:pw@example.com/a.jpg",
      "https://example.com:8443/a.jpg",
      "https://localhost/a.jpg",
      "https://127.0.0.1/a.jpg",
      "https://[::1]/a.jpg",
      "https://169.254.169.254/latest/meta-data",
      "not a url",
    ]) {
      expect(checkRemotePhotoUrl(u), u).toBeNull();
    }
  });

  it("refuses literal private hosts without any network access", async () => {
    await expect(downloadRemotePhoto("https://10.0.0.1/x.jpg")).resolves.toEqual({
      ok: false,
      reason: "invalid-url",
    });
  });

  it("refuses a hostname that resolves to a private address at connect time", async () => {
    const calls: string[] = [];
    const result = await downloadRemotePhoto("https://photos.example.test/x.jpg", {
      lookup: (hostname, _opts, cb) => {
        calls.push(hostname);
        cb(null, [{ address: "127.0.0.1", family: 4 }]);
      },
    });
    expect(calls).toEqual(["photos.example.test"]);
    expect(result).toEqual({ ok: false, reason: "blocked-address" });
  });

  it("refuses when any resolved address is private (mixed answer)", async () => {
    const result = await downloadRemotePhoto("https://photos.example.test/x.jpg", {
      lookup: (_h, _o, cb) =>
        cb(null, [
          { address: "93.184.216.34", family: 4 },
          { address: "10.0.0.5", family: 4 },
        ]),
    });
    expect(result).toEqual({ ok: false, reason: "blocked-address" });
  });
});
