# Gate 1 — prior art and comparison ledger

Prior art is used to avoid relabelling known patterns as inventions. The links are
primary specifications or first-party documentation. They do **not** prove that any
candidate is novel; they only establish the closest known mechanism to compare
against. No competitor product audit was performed, so competitor claims remain
unknown.

## Source register

| ID | Primary source | What it establishes |
|---|---|---|
| P01 | [Telegram Mini Apps](https://core.telegram.org/bots/webapps) | signed init data must be validated server-side; Mini App UI, payments and bot integration are platform primitives |
| P02 | [Stripe Payment Intents](https://docs.stripe.com/payments/payment-intents) | payment lifecycle, idempotency and one intent per checkout/session are established patterns |
| P03 | [Stripe Webhooks](https://docs.stripe.com/webhooks) | signed asynchronous events, quick 2xx acknowledgement and retries are established payment integration patterns |
| P04 | [W3C Verifiable Credentials 2.0](https://www.w3.org/TR/vc-data-model-2.0/) | issuer/holder/verifier and selective credential presentation are established identity primitives |
| P05 | [Open Policy Agent](https://www.openpolicyagent.org/docs) | policy-as-code and separated policy decisions are established operational patterns |
| P06 | [PostgreSQL constraints](https://www.postgresql.org/docs/current/ddl-constraints.html) | database-level uniqueness, foreign keys and exclusion constraints can enforce cross-row invariants |
| P07 | [NIST Privacy Framework](https://www.nist.gov/privacy-framework) | privacy risk management is a recognized lifecycle, not a single UI control |
| P08 | [WebAuthn Level 3](https://www.w3.org/TR/webauthn-3/) | origin-bound public-key authentication and user verification are standard primitives |
| P09 | [OpenTelemetry semantic conventions](https://opentelemetry.io/docs/specs/semconv/) | standardized trace/metric attributes exist; semantic conventions are not domain truth |
| P10 | [W3C Trace Context](https://www.w3.org/TR/trace-context/) | propagation of a correlation context across services is a standard protocol |
| P11 | [RFC 9457 Problem Details](https://www.rfc-editor.org/rfc/rfc9457) | machine-readable error type/detail/status is a standard HTTP API pattern |
| P12 | [CloudEvents specification](https://github.com/cloudevents/spec) | portable event envelope and metadata are known; an envelope alone is not a workflow invariant |

## Candidate comparisons

| Hypothesis group | Closest prior art | Concrete difference that must be tested |
|---|---|---|
| A01 / C07 Intent Capsule + handoff | P01, P10, P12 | not a Telegram payload or trace ID: a purpose-limited, revocable field set whose visibility changes by state |
| A02 / B01 Evidence Lens/Graph | P04, P07 | not a credential wallet or compliance register: a role-safe claim dependency graph that limits only dependent actions |
| A03 Confidence-aware matching | ordinary search/ranking; no single authoritative source selected | unknown must remain unknown and be editable by the user; test calibration and harmful false confidence, not CTR |
| A04 / C04 Reversible negotiation | version control/optimistic concurrency in ordinary CRUD | a client/manager offer graph must invalidate financial promises and preserve consent lineage |
| A05 / B04 / C09 Counterfactual frontier | P06 constraints and existing availability holds | read-only simulation must report the affected commitments and never make a simulated option look reserved |
| A06 / C03 Disclosure ladder | P04, P07, P08 | purpose/state/expiry/revocation bound to each field in a service workflow, not identity proof alone |
| A07 Dispute receipt | P02/P03 payment records and P11 errors | customer-readable receipt binds service conditions and evidence version, not only payment status |
| A08 Multi-city composer | P06 exclusion constraints; route planners | one case-level commitment must explain transfer-buffer tradeoffs and preserve leg-specific provenance |
| A09 Privacy continuity | P07; Telegram Mini App lifecycle in P01 | device-visible UI/cache/notification behavior must satisfy a product privacy invariant, not only a policy page |
| A10 / C10 Promise quality loop | P09, P10, feature flags | claim-level outcome feedback must create a shadow policy candidate with rollback, not generic analytics |
| B02 Policy-to-action kernel | P05, P11 | policy output must be a bounded, idempotent action token consumed consistently by Mini App, bot and admin |
| B03 Contradiction ledger | P05, P12 | conflicting sources become a reviewable domain object with affected actions, rather than a last-write-wins field |
| B05 Freshness budget | P07, P09 | each claim class restricts only dependent operations and creates explicit work; no global opaque score |
| B06 Duplicate identity fence | perceptual hashing/duplicate review practice; no single primary standard | fail-closed human review with explainable field/photo evidence and no automatic merge |
| B07 Consent ledger | P04, P07 | purpose-specific, versioned consent is independently durable and cannot be extended by profile edits |
| B08/B09 bulk journal/recovery | P06 transactions and ordinary audit logs | preview scope hash plus object-scoped compensating recovery without erasing later changes |
| B10 Privacy-safe observability | P09, P10 | trace correlation must be deliberately non-identifying and bounded by a field allowlist |
| C01 Shared projection | P10, P12 | two role projections must derive from one versioned case truth and be tested for non-interference |
| C02 Promise compiler | P05, P06 | free-text promise becomes a proof-carrying commitment whose compile fails on unknown prerequisites |
| C05 Availability-to-UX | P06, P12 | domain event maps to role-safe UI state and preserves prior history, not generic pub/sub |
| C06 Trust-to-routing | P05, P07 | freshness routes workflow without ranking people or exposing anti-fraud internals |
| C08 Payment reconciliation | P02, P03, P12 | provider event replay/out-of-order handling must be bound to immutable quote hash and terminal transitions |

## Research limitations

- These are protocol/specification analogies, not a patent or academic novelty
  search.
- No competitor source was treated as evidence because no reproducible competitor
  test environment or primary technical specification was available.
- Product value and distinctiveness must be established by Gate 2 baseline
  experiments, not by this table.
