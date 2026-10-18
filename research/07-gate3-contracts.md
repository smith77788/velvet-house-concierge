# Gate 3 — контракты данных, состояний и API

Все контракты ниже — proposed DTO/state contracts. Они не являются указанием
создавать миграции до Gate 4.

## Общий envelope

```ts
type CaseEvidenceEnvelope = {
  caseId: string;
  sourceVersion: number;
  policyVersion: string;
  generatedAt: string;
  expiresAt: string;
  visibility: "client" | "manager" | "bot";
  claims: Array<{
    id: string;
    kind: "availability" | "trust" | "consent" | "quote" | "promise";
    value: "present" | "absent" | "unknown" | "conflict";
    provenance: "system" | "manager" | "provider" | "derived";
    confidence: "verified" | "reported" | "unknown";
    sourceRef: string;
  }>;
  redactions: string[];
};
```

`sourceRef` — opaque internal reference; он не может быть raw document, Telegram
init data, payment secret или приватной заметкой.

## S1 — contradiction ledger

```text
open -> acknowledged -> resolved
  └───────────────-> rejected
```

Каждый transition содержит actor, reason, previousVersion, idempotencyKey и
audit timestamp. `resolved` не удаляет conflicting claims. Автоматический merge,
auto-reject и silent overwrite отсутствуют.

## S2 — simulation frontier

Input: envelope + bounded route/resource candidates + snapshot age.

Output:

```ts
{
  simulationId: string;
  status: "complete" | "stale" | "blocked";
  options: Array<{ id: string; constraints: string[]; explanation: string }>;
  expiresAt: string;
  writes: 0;
  disclaimer: "simulation_not_reservation";
}
```

Stale или incomplete proof даёт `blocked`, а не optimistic availability.

## S3 — minimal disclosure

Derived claim обязан содержать `issuer`, `audience`, `purpose`, `issuedAt`,
`expiresAt`, `revocationRef`, `claimType`. Документ или его fingerprint наружу
не передаётся. Replay, wrong audience, wrong purpose и revoked claim дают deny.

## S4 — work kernel

```ts
{
  actionId: string;
  kind: "clarify" | "review" | "refresh" | "escalate";
  ownerRole: "manager" | "support" | "system";
  requiredPermission: string;
  reasonCode: string;
  dueAt: string | null;
  expiresAt: string;
  idempotencyKey: string;
  status: "ready" | "blocked" | "expired";
}
```

Client, manager и bot получают разные redacted projections одного decision
hash; ни одна проекция не становится самостоятельным источником состояния.

## S5 — promise quality

```ts
{
  receiptId: string;
  promiseType: string;
  promisedAt: string;
  observedAt: string | null;
  outcome: "met" | "missed" | "unknown";
  groupKey: string;
  policyVersion: string;
  mode: "shadow";
}
```

Aggregation выдаёт candidate policy, confidence interval, drift и per-group
regression. Candidate не может изменить live rule.

## API surface proposal

| Операция                                | Auth             | Side effect                 |
| --------------------------------------- | ---------------- | --------------------------- |
| `GET /internal/cases/:id/evidence`      | actor-scoped     | none                        |
| `POST /internal/cases/:id/simulations`  | manager/support  | simulation record only      |
| `POST /internal/claims/verify`          | issuer + purpose | audit event only            |
| `GET /internal/cases/:id/work`          | manager/support  | none                        |
| `POST /internal/promise-reports/shadow` | service role     | append-only aggregate input |

Каждая операция возвращает `sourceVersion`, `policyVersion`, `expiresAt` и
`decisionCode`. Ошибки auth, stale version и revoked claim не раскрывают наличие
чужого case.
