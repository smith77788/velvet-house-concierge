# Gate 3 — threat model и safety gates

## Assets

- identity/age/consent evidence;
- private profile and availability data;
- Request Room and quote/payment state;
- manager notes and operational audit;
- promise receipts and aggregate analytics.

## Actors and threats

| Actor/угроза                  | Риск                                       | Контроль                                                      |
| ----------------------------- | ------------------------------------------ | ------------------------------------------------------------- |
| Гость с подменённым init data | чужой доступ к room/claim                  | server-side Telegram verification + actor scope               |
| Replay disclosure claim       | повторное использование старого разрешения | audience/purpose/expiry/revocation + nonce/idempotency        |
| Компрометированный bot worker | массовая выдача данных                     | least privilege, queue allowlist, redacted projections        |
| Менеджер с лишней ролью       | просмотр документов/заметок без purpose    | permission matrix, purpose check, audit, deny-by-default      |
| Stale availability            | ложное обещание клиенту                    | freshness bound, `unknown/blocked`, simulation disclaimer     |
| Payment/refund spoof          | фиктивное подтверждение оплаты             | provider-backed receipt, immutable binding, no mock success   |
| Conflicting profile claims    | unsafe match/booking                       | S1 ledger, preserve evidence, dependent action blocked        |
| Data export/log leakage       | раскрытие PII/secrets                      | opaque refs, redaction, structured audit allowlist, retention |
| Group policy bias             | хуже обещания для одной группы             | per-group regression/fairness gate, human review, rollback    |

## Непереключаемые safety properties

1. Нет автоматического age/identity/consent approval.
2. Нет автоматического booking, hold, payment confirmation или refund.
3. Нет раскрытия raw documents, hidden profile fields или чужих availability
   details через explanation.
4. При stale, missing, revoked или conflicting evidence действие блокируется или
   передаётся менеджеру с понятным reason code.
5. Audit record не является доказательством истины сам по себе: он ссылается на
   source version и actor.

## Abuse tests до Gate 4

- wrong audience/purpose, expired and revoked claims;
- duplicate idempotency requests and concurrent source versions;
- missing calendar proof and stale promise receipt;
- manager/client/bot projection parity without hidden-field leakage;
- provider timeout, refund retry and webhook replay;
- per-group regression and drift threshold breach;
- deletion request while a case is still open.

Любой провал safety test — `BLOCKED`, без fallback в автоматическое решение.
