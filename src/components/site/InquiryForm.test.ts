import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(fileURLToPath(new URL("./InquiryForm.tsx", import.meta.url)), "utf8");

describe("InquiryForm Telegram transport contract", () => {
  it("waits for signed launch data before submitting", () => {
    expect(source).toContain("getInitData() || (await waitForInitData(5000))");
  });

  it("does not submit a Telegram-only request without confirmed write permission", () => {
    const gate = source.indexOf(
      'if (initData && form.method === "telegram" && (await ensureBotCanWrite()) !== true)',
    );
    const submit = source.indexOf("const res = await submitInquiry");
    expect(gate).toBeGreaterThan(-1);
    expect(submit).toBeGreaterThan(gate);
    expect(source.slice(gate, submit)).toContain('setSendError("form.err.telegramWrite")');
    expect(source.slice(gate, submit)).toContain("return;");
  });

  it("does not use sendData as a failure fallback that closes the Mini App", () => {
    expect(source).not.toContain("sendInquiry(");
    expect(source).not.toContain("sendData(");
  });
});
