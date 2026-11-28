import { describe, expect, it } from "vitest";
import { summarizeFailures } from "./journal";
import { reportText, type DayReport } from "./report";

const report: DayReport = {
  requests: 8,
  failed: 7,
  dialogs: 0,
  leads: 0,
  awaitingPayment: 0,
  paid: 0,
  handoffs: 0,
  posts: 0,
  draftsWaiting: 0,
};

describe("actionable AI failure reports", () => {
  it("distinguishes quota, timeouts, missing models and key failures", () => {
    expect(
      summarizeFailures([
        { error: "HTTP 429", n: 2 },
        { error: "модель «x» не ответила за 60 с", n: 3 },
        { error: "модель «old» недоступна (HTTP 404)", n: 1 },
        { error: "ключ Claude не принят", n: 1 },
        { error: "нет JSON в ответе", n: 1 },
        { error: "HTTP 503", n: 1 },
      ]),
    ).toEqual({ quota: 2, timeout: 3, model: 1, auth: 1, format: 1, network: 1 });
  });
  it("does not blame keys for limits or repeat raw provider error text", () => {
    const failureKinds = summarizeFailures([{ error: "HTTP 429 secret-value", n: 7 }]);
    const text = reportText({ ...report, failureKinds }, "Ева");
    expect(text).toContain("лимиты провайдера: 7");
    expect(text).toContain("резервной модели");
    expect(text).not.toContain("ключи");
    expect(text).not.toContain("secret-value");
  });
  it("asks for a key check only when the journal supports it", () => {
    expect(reportText({ ...report, failureKinds: { auth: 7 } }, "Ева")).toContain(
      "Проверьте ключи",
    );
    expect(reportText(report, "Ева")).not.toContain("Проверьте ключи");
  });
});
