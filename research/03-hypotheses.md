# Gate 1 — 30 mechanism hypotheses

These are hypotheses, not claims of novelty. `Existing coverage` records overlap
with the current main so that a familiar feature is not renamed and counted as a
new mechanism. Effort is a rough engineering estimate for an isolated vertical
slice; uncertainty is explicit.

## A. Client-facing mechanisms

### A01 — Bounded Intent Capsule

- **New ability:** a guest can carry a short-lived, editable request between bot,
  Mini App and manager without resending a transcript.
- **Mechanism:** allowlisted fields, field-level source/confidence/visibility,
  TTL, revision check and revocation; only the current state transition may read
  each field.
- **Double effect:** fewer repeated questions for the guest; a manager receives a
  bounded handoff instead of free-form chat.
- **Existing coverage:** pure core exists in `src/server/intent-capsule.ts`, but
  durable adapter and bot/Request Room integration are not evidenced.
- **Falsifier:** no reduction in repeated questions or capsules leak fields beyond
  the state policy.
- **Risks/resources:** privacy and stale intent; 1–2 weeks, medium uncertainty.

### A02 — Evidence Lens

- **New ability:** a client can inspect why a public claim is shown, its evidence
  class, freshness and next verification date without seeing source documents.
- **Mechanism:** claim-to-evidence projection with allowlisted public reason codes.
- **Double effect:** client can make an informed trust decision; staff can see
  which evidence is stale without exposing documents.
- **Existing coverage:** Trust Passport and photo/video checks show badges, but a
  uniform claim-level lens is not evidenced.
- **Falsifier:** clients cannot distinguish current vs stale claims, or projection
  exposes PII/document contents.
- **Risks/resources:** re-identification and false reassurance; 2 weeks, medium.

### A03 — Confidence-aware Matching

- **New ability:** search returns matches plus the exact satisfied, unknown and
  conflicting constraints.
- **Mechanism:** typed constraint evaluation with unknown distinct from false;
  ranking cannot convert missing data into a positive claim.
- **Double effect:** guest can correct the request; staff sees which missing field
  blocks a reliable offer.
- **Existing coverage:** smart search and recommendations already expose some
  reasons; full unknown/contradiction semantics are not proven.
- **Falsifier:** missing availability or trust is rendered as a confident match.
- **Risks/resources:** sensitive inference and ranking bias; 2–3 weeks, medium.

### A04 — Reversible Request Negotiation

- **New ability:** client can change one constraint and see a new version without
  erasing the original request or creating a duplicate lead.
- **Mechanism:** immutable request versions, explicit supersession, diff and
  consent-carrying transition.
- **Double effect:** client understands what changed; operations retain causality
  and can avoid acting on stale terms.
- **Existing coverage:** Request Room has optimistic versions and commitments;
  client-editable negotiation is not evidenced.
- **Falsifier:** an edit changes historical meaning or lets an old quote survive.
- **Risks/resources:** accidental disclosure/quote invalidation; 2–4 weeks, high.

### A05 — Counterfactual Alternatives Frontier

- **New ability:** before asking the manager to commit, a client sees feasible
  alternatives and the exact tradeoff in city, window, buffer or uncertainty.
- **Mechanism:** clone current availability graph in memory, evaluate alternatives,
  return Pareto frontier with proof inputs; never reserve from simulation.
- **Double effect:** client chooses a transparent compromise; staff receives a
  smaller set of actionable options.
- **Existing coverage:** `src/server/alternatives.ts` offers fallback profiles,
  but it is not a counterfactual route/hold simulation.
- **Falsifier:** simulated option can be confirmed when its inputs are stale or
  the frontier does not reduce manager clarification work.
- **Risks/resources:** false availability, timing leaks, combinatorial load;
  3–5 weeks, high.

### A06 — Consent-Timed Disclosure Ladder

- **New ability:** each sensitive field becomes visible only at the transition
  that requires it, with a human-readable consent receipt.
- **Mechanism:** field capability tokens bound to case state, actor, purpose,
  expiry and revocation.
- **Double effect:** client controls disclosure; staff gets only the minimum
  needed for the next action.
- **Existing coverage:** privacy controls and redacted views exist; state-bound
  field tokens are not evidenced.
- **Falsifier:** revocation leaves an old projection usable or a client can infer
  hidden data through errors.
- **Risks/resources:** safety, legal basis, support complexity; 3 weeks, high.

### A07 — Dispute-Ready Receipt

- **New ability:** after a commitment, the client can download a short receipt of
  conditions, version, expiry and responsible transition without chat history.
- **Mechanism:** canonical hash + redacted signed/numbered receipt projection.
- **Double effect:** client can identify the exact promise; operations can reconcile
  a dispute against immutable state.
- **Existing coverage:** quote/commitment hashes exist, but a user receipt lifecycle
  and bot delivery are not evidenced.
- **Falsifier:** receipt differs from server snapshot or exposes internal/payment
  secrets.
- **Risks/resources:** legal interpretation and retention; 2 weeks, medium.

### A08 — Multi-City Constraint Composer

- **New ability:** a route is edited as one intention with visible transfer buffers
  and per-leg uncertainty rather than separate requests.
- **Mechanism:** typed legs, timezone normalization, conflict frontier and one
  commitment fingerprint.
- **Double effect:** client sees route feasibility; staff avoids inconsistent leg
  promises.
- **Existing coverage:** multi-city planner and holds already exist; user-facing
  tradeoff composer is incomplete.
- **Falsifier:** changing one leg leaves another stale or causes duplicate holds.
- **Risks/resources:** travel safety and timezone errors; 2–4 weeks, medium.

### A09 — Privacy Continuity Mode

- **New ability:** a user can resume a private case in a neutral UI without recent
  sensitive previews in notifications or app switcher snapshots.
- **Mechanism:** privacy state machine controls UI projection, notification text,
  local cache and explicit exit.
- **Double effect:** less accidental disclosure; support can still find the case
  through opaque IDs and audit events.
- **Existing coverage:** privacy shield, quiet mode ideas and retention control
  exist, but no end-to-end notification/cache invariant is evidenced.
- **Falsifier:** OS preview or browser cache reveals sensitive content after mode on.
- **Risks/resources:** device limitations and false sense of safety; 2–3 weeks,
  high.
### A10 — Promise Accuracy Feedback

- **New ability:** after completion/cancellation, a client scores whether each
  promise was accurate, not merely overall satisfaction.
- **Mechanism:** receipt-linked, privacy-safe outcome event tied to promise codes;
  no free-text exposure in metrics by default.
- **Double effect:** client can report a concrete mismatch; operations can improve
  thresholds and freshness policies using measured outcomes.
- **Existing coverage:** reviews and analytics exist, but claim-level calibration
  loop is not evidenced.
- **Falsifier:** feedback cannot be mapped to the promise or changes cannot be
  evaluated against a baseline.
- **Risks/resources:** retaliation, bias, gaming; 2–3 weeks, medium.

## B. Operational mechanisms

### B01 — Evidence Graph

- **New ability:** staff can trace a public claim to evidence, freshness, reviewer
  and dependent decisions in one graph.
- **Mechanism:** typed claim nodes and edges with expiry and dependency traversal.
- **Double effect:** client gets safe claim explanations; operations find exactly
  which decisions must be revisited after evidence changes.
- **Existing coverage:** provenance, trust and photo hash tables exist separately;
  graph query/projection is not evidenced.
- **Falsifier:** stale evidence leaves dependent promises active or graph exposes
  documents to unauthorized roles.
- **Risks/resources:** sensitive graph topology and migration cost; 4–6 weeks,
  high.

### B02 — State-Derived Work Kernel

- **New ability:** the system returns one idempotent next action with owner, SLA,
  blockers and safe input for each case state.
- **Mechanism:** deterministic policy compiler consumes a case snapshot and emits
  an action token; UI, bot and audit use the same result.
- **Double effect:** client sees predictable progress; operations stop searching
  across panels for the next step.
- **Existing coverage:** product-controls and control-tower recommendations exist,
  but no mandatory shared action token/work lifecycle is evidenced.
- **Falsifier:** two surfaces produce different next actions or token bypasses a
  consent/payment gate.
- **Risks/resources:** policy mistakes become systematic; 3–5 weeks, high.

### B03 — Contradiction Resolution Ledger

- **New ability:** staff can open a contradiction as a first-class object rather
  than overwriting one source to make the screen look consistent.
- **Mechanism:** conflicting claims keep provenance, severity, affected actions,
  proposed resolutions, owner, expiry and explicit decision receipt.
- **Double effect:** client receives a safe “under review” state; operations see
  exactly why a case is blocked and what evidence resolves it.
- **Existing coverage:** blockers and duplicate review exist, but no general
  contradiction object spans profile, request, availability and payment.
- **Falsifier:** resolution cannot be replayed or a contradiction silently changes
  a paid/confirmed promise.
- **Risks/resources:** operational escalation and sensitive reasons; 3–5 weeks,
  high.

### B04 — Conflict Simulator

- **New ability:** manager can preview the impact of a proposed time/city change
  before touching live holds.
- **Mechanism:** snapshot-isolated graph simulation returns affected resources and
  cases; simulator cannot write or confirm.
- **Double effect:** client gets an honest alternative; operations avoid surprise
  invalidation of other commitments.
- **Existing coverage:** holds reject conflicts, but no read-only impact preview.
- **Falsifier:** preview misses a live conflict or is mistaken for a reservation.
- **Risks/resources:** information leakage and stale simulation; 3–5 weeks, high.

### B05 — Freshness Budget

- **New ability:** staff sees which facts are too old for each action, not a single
  global “verified” badge.
- **Mechanism:** per-claim class budgets produce review work and restrict only
  dependent transitions.
- **Double effect:** client sees precise uncertainty; operations prioritize the
  smallest corrective task.
- **Existing coverage:** trust and freshness helpers exist independently; a
  cross-domain budget compiler is not evidenced.
- **Falsifier:** stale fact either permits unsafe action or disables unrelated work.
- **Risks/resources:** arbitrary thresholds and notification fatigue; 2–3 weeks,
  medium.

### B06 — Duplicate Identity Fence

- **New ability:** importer blocks a suspicious duplicate with an explainable
  similarity report and human override reason.
- **Mechanism:** normalized content + perceptual photo fingerprints + review state;
  fail-closed auto-merge.
- **Double effect:** public catalogue avoids duplicate/fake exposure; staff gets a
  bounded review queue.
- **Existing coverage:** `src/server/duplicate-intelligence.ts` is a pure core and
  tests exist, but parser/listings persistence/UI integration is not evidenced.
- **Falsifier:** identical photos pass silently or false positives cannot be
  overridden with an audit reason.
- **Risks/resources:** biometric/privacy implications and false positives;
  3–5 weeks, high.

### B07 — Consent Ledger

- **New ability:** staff can prove which consent version authorized each action and
  cannot extend it by editing profile text.
- **Mechanism:** append-only consent versions with purpose, actor, expiry and
  dependent action references.
- **Double effect:** client can revoke purpose-specific consent; operations get a
  deterministic gate instead of a boolean field.
- **Existing coverage:** compliance/trust records exist; a general ledger contract
  is not evidenced.
- **Falsifier:** revoked consent still authorizes a new action or history can be
  rewritten without an audit event.
- **Risks/resources:** legal retention and access control; 3–4 weeks, high.

### B08 — Bulk Operation Journal

- **New ability:** admin can preview, approve and reconcile a bounded bulk action
  item-by-item without an opaque “apply all”.
- **Mechanism:** immutable scope hash, preview, second confirmation, per-item
  result and rollback/retry classification.
- **Double effect:** safer catalogue operations; clients are protected from a
  silent mass change.
- **Existing coverage:** admin actions and backup helpers exist, but no bulk
  journal contract was found.
- **Falsifier:** scope can change between preview and apply or partial failures are
  not recoverable.
- **Risks/resources:** destructive actions and staff authorization; 3 weeks, medium.

### B09 — Recovery Checkpoint

- **New ability:** operator can recover one failed operation without erasing later
  unrelated changes.
- **Mechanism:** object-scoped checkpoint with causal version, compensating action
  and conflict check; never global reset.
- **Double effect:** less downtime and safer support; clients retain a truthful
  history.
- **Existing coverage:** backup/restore scripts exist, not object-scoped recovery.
- **Falsifier:** recovery overwrites a newer authorized change.
- **Risks/resources:** restore misuse and data retention; 3–5 weeks, high.

### B10 — Privacy-Safe Observability

- **New ability:** operations can measure workflow health without copying chats,
  contacts or Telegram IDs into logs.
- **Mechanism:** case pseudonyms, allowlisted dimensions, event budgets and
  retention-aware aggregation.
- **Double effect:** safer client data; staff can still diagnose latency and SLA.
- **Existing coverage:** analytics allowlist exists; end-to-end trace correlation
  and redaction budget are not evidenced.
- **Falsifier:** a trace can reconstruct a person or omit a critical failure.
- **Risks/resources:** de-identification failure and low diagnostic value; 2–3
  weeks, medium.

## C. Cross-side mechanisms

### C01 — Shared Case Projection

- **New ability:** client and manager view different fields of the same versioned
  case state, never two independently edited copies.
- **Mechanism:** one domain snapshot plus role-specific projections and a stable
  correlation ID.
- **Double effect:** client sees trustworthy progress; staff changes the same truth
  without manual re-entry.
- **Existing coverage:** Case Truth and Request Room views are partial evidence;
  durable shared correlation across all domains is not proven.
- **Falsifier:** projections disagree after concurrent update or expose role-only
  fields.
- **Risks/resources:** authorization and version skew; 3–5 weeks, high.

### C02 — Promise Compiler

- **New ability:** a manager’s proposed promise is compiled from current resources,
  service semantics and consent rather than free-text input.
- **Mechanism:** typed constraints -> proof inputs -> immutable commitment + receipt;
  compile fails closed on unknowns.
- **Double effect:** client receives a bounded, explainable promise; operations get
  a machine-checkable action instead of a chat instruction.
- **Existing coverage:** commitments, availability holds and service contract
  snapshots exist, but no unified compiler is evidenced.
- **Falsifier:** a promise can be issued without a current proof or changes silently
  rewrite it.
- **Risks/resources:** legal/operational overclaim; 4–6 weeks, high.

### C03 — Consent-Carrying Event

- **New ability:** a case transition carries only the fields authorized for that
  purpose and expires when consent does.
- **Mechanism:** event payload references purpose-scoped consent claims rather than
  copying the full case.
- **Double effect:** lower disclosure risk; operations can audit why a field was
  available.
- **Existing coverage:** privacy and compliance modules exist, but event-level
  consent binding is not evidenced.
- **Falsifier:** a relay or bot message contains a field not covered by a live claim.
- **Risks/resources:** message delivery/replay and revocation semantics; 4 weeks,
  high.

### C04 — Negotiation State Machine

- **New ability:** client and manager negotiate changes with explicit offers,
  counteroffers, expiry and rejection, preserving causal history.
- **Mechanism:** typed offer graph over Request Room versions; no overwrite and no
  payment until accepted state.
- **Double effect:** fewer misunderstandings; operations can resume or hand off a
  case without reading every message.
- **Existing coverage:** Request Room state machine and commitments are adjacent,
  but offer/counteroffer semantics are not present.
- **Falsifier:** duplicate acceptance or stale counteroffer becomes active.
- **Risks/resources:** high interaction complexity and legal interpretation;
  4–6 weeks, high.

### C05 — Availability-to-UX Protocol

- **New ability:** an availability change updates only permitted UI states while
  preserving the client’s prior promise history.
- **Mechanism:** typed domain event maps to role-safe projections; no client-side
  inference from missing data.
- **Double effect:** honest client messaging; staff sees the exact invalidated
  dependency.
- **Existing coverage:** holds and quote gates exist, but event-driven parity is
  not proven.
- **Falsifier:** UI says confirmed after the hold is released or rewrites history.
- **Risks/resources:** race conditions and notification timing; 3–5 weeks, high.

### C06 — Trust-to-Routing

- **New ability:** freshness/verification changes route a case to a safe next step
  without becoming an opaque score of a person.
- **Mechanism:** allowlisted trust conditions select workflow branches, with reason
  and human override.
- **Double effect:** client gets a safe explanation; staff gets prioritization
  without sensitive ranking.
- **Existing coverage:** Trust Passport and admin review exist; routing contract
  is not evidenced.
- **Falsifier:** stale claim silently blocks unrelated service or ranking becomes
  discriminatory.
- **Risks/resources:** profiling, bias and legal sensitivity; 3–4 weeks, high.

### C07 — Human Handoff Contract

- **New ability:** automated concierge transfers a compact state, assumptions,
  ambiguity list and next decision to a manager.
- **Mechanism:** versioned handoff packet references intent fields and expiry, never
  raw transcript by default.
- **Double effect:** client does not repeat the request; manager starts with a
  bounded brief and can correct it.
- **Existing coverage:** concierge control tower and intent capsule are separate;
  durable handoff contract is not evidenced.
- **Falsifier:** manager acts on unconfirmed inference or client cannot revoke a
  field before handoff.
- **Risks/resources:** automation overreach and context loss; 2–4 weeks, medium.

### C08 — Payment-to-Commitment Reconciliation

- **New ability:** a delayed/repeated Stars event reconciles to one quote and never
  creates a duplicate paid or refund state.
- **Mechanism:** idempotent event ledger binds provider reference, quote snapshot
  hash, actor and terminal transition.
- **Double effect:** client gets accurate payment status; operations avoid manual
  double-charge/refund repair.
- **Existing coverage:** Quote Lock and Stars helpers already implement much of
  the state machine; webhook production evidence and retry experiment are unknown.
- **Falsifier:** replay/out-of-order event changes a terminal state or binds to a
  different quote.
- **Risks/resources:** financial and provider failure modes; 2–4 weeks, medium.

### C09 — Safe Conflict Preview

- **New ability:** both sides see compatible choices before a change invalidates a
  commitment.
- **Mechanism:** shared simulation result with role-safe reason codes and explicit
  accept/reject action; simulation never reserves.
- **Double effect:** client chooses knowingly; manager avoids back-and-forth.
- **Existing coverage:** planner/alternatives/holds are partial ingredients;
  shared preview contract is not evidenced.
- **Falsifier:** preview result becomes stale without warning or reveals another
  client’s booking.
- **Risks/resources:** timing and occupancy privacy; 3–5 weeks, high.

### C10 — Closed-Loop Promise Quality

- **New ability:** promise accuracy, cost and outcome feedback update a versioned
  policy candidate with human approval and rollback.
- **Mechanism:** receipt-linked metrics -> candidate rule -> shadow evaluation ->
  bounded rollout; no automatic policy mutation.
- **Double effect:** client promises improve measurably; agency learns from real
  outcomes without hidden employee workarounds.
- **Existing coverage:** analytics and feature flags exist; causal policy loop is
  not evidenced.
- **Falsifier:** metric movement cannot be attributed, or rollout changes safety
  outcomes without a guardrail.
- **Risks/resources:** feedback manipulation and self-reinforcing bias; 4–6 weeks,
  high. The experiment must remain shadow-only until the owner approves a rollout.
