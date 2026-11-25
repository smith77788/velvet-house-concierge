import { describe, expect, it } from "vitest";
import { bankField, bankLines, decodeQr, parseBankQr, personalBankQr, renderQr } from "./qr";
import { emptyBooking, paymentMessage } from "./reception";

const RAW =
  "ST00012|Name=ИП Тест|PersonalAcc=40802810000000000001|BankName=АО Банк|BIC=044525000|CorrespAcc=30101810000000000000|PayeeINN=7700000000";

describe("payment QR", () => {
  it("reads a bank payment string", () => {
    const q = parseBankQr(RAW)!;
    expect(bankField(q, "PersonalAcc")).toBe("40802810000000000001");
    expect(bankLines(q, "ru")[0]).toEqual(["Получатель", "ИП Тест"]);
    expect(parseBankQr("https://pay.example/abc")).toBeNull();
  });

  it("puts this guest's amount and the owner's purpose into the QR", () => {
    const q = parseBankQr(RAW + "|Purpose=старое|Sum=1")!;
    const out = personalBankQr(q, { rub: 18_000, purpose: "Оплата услуг | консультации" });
    expect(out).toContain("|Sum=1800000");
    expect(out).toContain("|Purpose=Оплата услуг консультации");
    expect(out).not.toContain("старое");
    expect(out.startsWith("ST00012|Name=ИП Тест")).toBe(true);
  });

  it("draws a QR that reads back the same", async () => {
    const text = personalBankQr(parseBankQr(RAW)!, { rub: 5000, purpose: "Оплата" });
    expect(await decodeQr(await renderQr(text))).toBe(text);
  });

  it("shows requisites and the purpose as copyable text", () => {
    const b = { ...emptyBooking(), profile: "Алиса", date: "25 ноября", time: "20:00" };
    const msg = paymentMessage(b, null, "", "ru", {
      purpose: "Оплата консультации",
      qrText: RAW,
      bank: bankLines(parseBankQr(RAW)!, "ru"),
    });
    expect(msg).toContain("Счёт: <code>40802810000000000001</code>");
    expect(msg).toContain(
      "Назначение платежа (укажите точно так):\n<code>Оплата консультации</code>",
    );
    expect(msg).not.toContain("ST00012");
    const link = paymentMessage(b, null, "Карта <b>", "ru", { qrText: "https://pay.example/x" });
    expect(link).toContain("<code>https://pay.example/x</code>");
    expect(link).toContain("Карта &lt;b&gt;");
  });
});
