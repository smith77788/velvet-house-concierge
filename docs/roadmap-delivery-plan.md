# Roadmap delivery plan

This document turns [`PRODUCT-ROADMAP.md`](PRODUCT-ROADMAP.md) into an executable delivery contract. It distinguishes current behavior from planned work, assigns an operational owner, and defines the minimum acceptance and rollback evidence for each slice.

## Delivery rules

Every slice is shipped only when:

1. its acceptance criteria below are testable;
2. the release checklist and relevant runbook are updated;
3. the change has a reversible rollout or an explicit data-recovery plan;
4. the owner has reviewed privacy, payment, trust, and moderation impact;
5. CI, typecheck/lint, tests, build, and the relevant smoke/fixture checks pass.

The current release gate is in [`release-gate.md`](release-gate.md); production release steps are in [`release-checklist.md`](release-checklist.md).

## Ownership matrix

| Workstream                               | Delivery owner         | Operational approver   | Primary evidence                                            | Rollback owner                   |
| ---------------------------------------- | ---------------------- | ---------------------- | ----------------------------------------------------------- | -------------------------------- |
| App shell, layout, RTL                   | Frontend               | Product owner          | visual/smoke matrix, keyboard and overflow checks           | Frontend + release operator      |
| Catalogue, availability, recommendations | Catalogue owner        | Product owner          | fixture profiles, city/date scenarios, no-stale-data check  | Catalogue owner                  |
| Import and duplicates                    | Import owner           | Owner/moderator        | parser fixtures, preview, exact-match and provenance checks | Import owner + database operator |
| Trust and reports                        | Trust/moderation owner | Owner                  | review audit, urgent queue, quorum and quarantine tests     | Trust owner                      |
| Paid access and placement                | Payments owner         | Owner/finance approver | Stars/manual payment test, idempotency, refund evidence     | Payments owner                   |
| Concierge, CRM, retention                | Operations owner       | Owner                  | lead lifecycle, delivery/retry, retention and audit checks  | Operations owner                 |
| Admin control plane                      | Admin owner            | Owner                  | permission boundary, audit record, settings preview         | Admin owner                      |
| Reliability and Railway                  | Release operator       | Owner                  | healthcheck, logs, backup, deploy record                    | Release operator                 |

One person may hold several roles, but the approver must explicitly accept high-risk trust, payment, deletion, and data-recovery changes.

## Executable acceptance criteria

### A. App-first shell

- [ ] The same primary action is visible and usable at 360, 390, 412, 768, and 1440 CSS pixels in LTR and RTL.
- [ ] Fixed/sticky controls do not overlap each other, the tab bar, safe area, or focused content.
- [ ] Every async action has loading, success, failure, and disabled behavior.
- [ ] Telegram back/main actions degrade safely in a normal browser.
- [ ] RU/EN/AR copy does not overflow; Arabic direction and focus order are verified.

Rollback: disable the affected route or revert the release. Do not change stored content as a substitute for reverting a layout defect.

### B. Catalogue and discovery

- [ ] A profile with multiple locations has one primary city and deterministic secondary-city filtering.
- [ ] Closed/unpublished/stale records never appear in the public catalogue or sitemap.
- [ ] Recommendations expose a short reason and never claim availability that the stored calendar does not support.
- [ ] Availability, watchlist, compare/shortlist, and request actions are idempotent on retry.

Rollback: turn off the affected UI entry point or revert the release; preserve profile and calendar rows. Reconcile any incorrect public visibility manually and record the action.

Current branch status: the storage-agnostic multi-city availability contract and city/date evaluation helpers are present, and recommendation tests cover explainable ranking inputs. The end-to-end admin availability editor, release smoke path, and smart availability graph are still delivery work.

### C. Import and duplicate safety

- [ ] A fixture post produces a preview containing recognized fields, warnings, skipped media, and validation errors.
- [ ] Re-forwarding the same source post updates the existing profile.
- [ ] An exact canonical match cannot create a second profile.
- [ ] Every publish/update decision has a source message and operator context available for audit.
- [ ] Similar-but-not-exact candidates go to an explicit review state before publication once the similarity queue is delivered.

Current implementation has source-post lookup, canonical exact-match lookup, persisted content fingerprints with a transaction lock, preview, draft, provenance/audit boundaries, and an admin Trust queue that ranks similar pairs with field/photo evidence. The queue is recomputed from current records and decisions are persisted idempotently; it never auto-merges. An owner-confirmed merge now keeps the survivor's primary city, unions secondary cities and safe catalogue fields, hides the source as draft/private, records an audit event, and exposes a fail-closed 24-hour undo window. Import previews now also create a durable operator queue entry with a guarded state machine, recognized/missing/warning fields and failure history; a worker for automatic retry and media re-fetch remains planned.

Rollback: keep the candidate in draft, hide an accidental publication, and use the owner-approved database recovery procedure. There is no safe one-click merge or last-import undo today.

### D. Trust and moderation

- [ ] A Telegram claim starts as pending and never self-promotes to verified.
- [ ] Agency and owner roles remain distinct in the public label.
- [ ] Approval, rejection, revocation, reports, moderation decisions, and urgent quarantine are auditable.
- [ ] Minor/consent reports enter urgent moderation; the two-reporter quorum and 10/hour auto-quarantine cap are enforced.
- [ ] Verified state has a bounded validity period and revocation removes the public trust signal.

Rollback: keep the profile hidden/unverified and preserve the audit trail. Never restore a disputed profile solely because it was paid or previously verified.

### E. Paid access and placement

- [ ] The invoice binds user, scope, plan, currency, amount, and current price.
- [ ] Repeated Telegram payment events do not duplicate access or placement time.
- [ ] Manual payment approval records actor, scope, expiry, and evidence reference.
- [ ] Refund handling reduces the recorded entitlement and notifies the operator when money was taken but persistence failed.
- [ ] Placement cannot publish before consent, 18+ review, moderation, and required payment.

Rollback: stop new approvals, preserve charge IDs, reconcile the entitlement, and refund when access cannot be safely granted. A code rollback does not reverse a Telegram payment.

### F. Concierge and CRM

- [ ] Requests have an observable lifecycle from new to in-progress to closed.
- [ ] Delivery retry does not create duplicate lead messages.
- [ ] Client self-erasure and retention rules are testable and audited.
- [ ] Operators can inspect the relevant client, lead, notes, and audit record without exposing unrelated private data.

Rollback: pause outbound actions, keep the lead record, and resume after delivery/retry state is understood. Do not delete a lead to hide a delivery failure.

Current branch status: CRM now has client priorities/SLA, tasks, notes, export/import, audit viewing, merge/bulk operations, and retention controls. Remaining work is to prove the full operator journey with production-like fixtures and to close any privacy gaps in exported data.

### G. Admin and settings

- [ ] Every admin mutation revalidates Telegram identity and admin membership server-side.
- [ ] Settings show scope and preview before affecting public copy, channels, or prices.
- [ ] Destructive/bulk actions require confirmation and produce an audit entry.
- [ ] Export/import and last-change rollback are delivered only with a dry-run and recovery test.

Current branch status: the admin UI exposes CRM audit/export/import controls, owner-editable settings and services, a cross-domain audit viewer, audited settings preview/rollback, and an owner-only feature-flag registry with default-off registration, expiry, audience, audit and kill switch. The remaining gap is a full recovery drill for every export/import domain.

## Feature flags and staged rollout

The feature-flag registry is available, but until a specific route has an approved server-side adoption and release evidence, use these controls only:

- route visibility and server-side permission checks;
- draft/unpublished state for catalogue and listing changes;
- closed/private catalogue state for paid access;
- owner-editable settings where the code explicitly supports them;
- Railway deploy rollback and a single-replica bot constraint.

Do not invent an environment variable or database setting and call it a feature flag. Each route-specific flag must use the registry, define owner, default-off behavior, audience/scope, metrics, expiry date, and kill-switch procedure. Risky flags must be evaluated server-side for trust, payment, and publication decisions.

## Dependency order

1. Stabilize shell/layout and release QA.
2. Finish parser/provenance and exact duplicate safety.
3. Deliver similarity queue and operator merge/keep workflow.
4. Unify multi-city access, calendar, watchlist, and entitlement behavior.
5. Expand trust/report operations and admin audit visibility.
6. Add feature flags, staged rollout, and rollback automation only after the underlying workflows have durable audit evidence.

## Release evidence packet

Attach these to each roadmap slice:

- commit SHA and diff summary;
- acceptance checklist with owner/approver;
- test commands and results;
- screenshots or smoke output when UI/Telegram behavior changes;
- database/schema compatibility note;
- feature-flag state, if a real flag exists;
- rollback command/procedure and backup identifier;
- known gaps and follow-up issue.

For an incident, follow [`railway-rollback.md`](railway-rollback.md), [`admin-runbook.md`](admin-runbook.md), and the specialized import, trust, or payment guide rather than improvising a destructive fix.
