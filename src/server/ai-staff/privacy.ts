// What never leaves for a model, on top of llm.ts redaction (phones, @nicks,
// e-mails, links): bank cards, IBANs, crypto wallets and long digit runs such
// as account numbers. Free tiers may keep prompts for training, so the AI
// employee sends only what the task needs, and this mask runs on every text.

import { redactForAi } from "../llm";

export function redactStrict(text: string): string {
  return redactForAi(
    text
      // Crypto: EVM 0x…, Bitcoin bc1…/1…/3…, Tron T…
      .replace(/\b0x[a-fA-F0-9]{40}\b/g, "[кошелёк]")
      .replace(/\bbc1[a-z0-9]{20,80}\b/gi, "[кошелёк]")
      .replace(/\b[13][a-km-zA-HJ-NP-Z1-9]{25,34}\b/g, "[кошелёк]")
      .replace(/\bT[a-km-zA-HJ-NP-Z1-9]{33}\b/g, "[кошелёк]")
      // IBAN
      .replace(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,4})?\b/g, "[счёт]")
      // Cards: 13–19 digits in groups
      .replace(/\b\d{4}(?:[ -]?\d{4}){2,3}(?:[ -]?\d{1,3})?\b/g, "[карта]")
      // Any other long run of digits (accounts, BIK, passport)
      .replace(/\b\d{9,}\b/g, "[число]"),
  );
}
