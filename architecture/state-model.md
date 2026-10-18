# Gate 3 state and data model

## Case state

The case read model is a projection, not a replacement for existing payment or
availability tables. Each projection carries `caseVersion` and `evaluatedAt`.

```text
intake
  -> clarifying
  -> availability_review
  -> quote_ready
  -> payment_pending
  -> confirmed
  -> in_service
  -> completed

Any active state -> cancelled
Any pre-confirmation state -> blocked when a critical blocker appears
```

`blocked` is a derived presentation condition. It must not erase the underlying
business state. A resolution or refreshed snapshot can remove the blocker while
preserving the audit trail.

## Shared snapshot envelope

```ts
type CaseSnapshot = {
  caseId: string;
  caseVersion: number;
  evaluatedAt: string;
  policyVersion: string;
  state: CaseState;
  claims: ClaimSummary[];
  contradictions: ContradictionSummary[];
  availability: AvailabilitySummary;
  disclosure: DisclosureSummary;
  payment: PaymentSummary;
};
```

The envelope contains summaries and references, never raw identity documents,
contact secrets, payment provider secrets or unredacted source messages.

## S1 claim and contradiction records

```ts
type ClaimRecord = {
  claimId: string;
  caseId: string;
  key: string;
  normalizedValue: string;
  sourceKind: "guest" | "profile" | "manager" | "system";
  sourceRefDigest: string;
  observedAt: string;
  recordedAt: string;
  recordedBy: string;
};

type ContradictionRecord = {
  contradictionId: string;
  caseId: string;
  key: string;
  claimIds: string[];
  affectedActions: string[];
  state: "open" | "resolved" | "dismissed";
  resolutionReason?: string;
  resolvedBy?: string;
  resolvedAt?: string;
};
```

Claims are append-only. Resolution adds a decision record; it does not mutate
or remove the conflicting claims. `dismissed` requires a reason and is not
equivalent to selecting a winner.

## S2 frontier proof

```ts
type FrontierOption = {
  optionId: string;
  snapshotVersion: number;
  resourceRefs: string[];
  constraints: { startAt: string; endAt: string; transferBufferMinutes: number };
  riskScore: number;
  uncertainty: "known" | "stale" | "unknown";
  proof: { conflictsChecked: boolean; writesPerformed: false };
};
```

The simulator can return an empty frontier. It must mark a stale snapshot and
must never silently downgrade an unknown constraint into a feasible option.

## S3 disclosure capability

```ts
type DisclosureCapability = {
  capabilityId: string;
  claimCode: string;
  audience: string;
  purpose: string;
  issuedAt: string;
  expiresAt: string;
  revokedAt?: string;
  issuerRef: string;
  sourceFields: [];
};
```

The client receives a claim code and status, not the source field or document.
Revocation is checked at authorization time; cached “verified” UI is never an
authorization decision.

## S4 derived action

```ts
type DerivedAction = {
  code: "request_clarification" | "review_contradiction" | "show_options" |
    "request_disclosure" | "pay" | "confirm" | "cancel" | "contact_manager";
  status: "available" | "blocked" | "hidden";
  reasonCodes: string[];
  caseVersion: number;
  actionToken: string | null;
};
```

The same `code`, `status`, `reasonCodes` and `caseVersion` are projected to the
Mini App, manager panel and bot. Copy and layout may differ; safety semantics
may not.

## Invariants

1. `confirm` requires current availability, required disclosure/consent claims,
   a valid service contract and no critical contradiction.
2. `pay` requires an immutable quote/payment reference owned by this case; a
   disclosure capability alone never authorizes payment.
3. Any mutation with an old `caseVersion` returns `STALE_CASE` and performs no
   side effect.
4. Every side-effect request has an idempotency key scoped to case, action and
   actor.
5. A revoked capability or unresolved critical contradiction blocks dependent
   actions across all projections.
