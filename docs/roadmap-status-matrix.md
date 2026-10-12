# Roadmap status matrix

This is the conservative execution view of [`PRODUCT-ROADMAP.md`](PRODUCT-ROADMAP.md). `Shipped` means the current branch has an observable implementation and relevant tests or release evidence. `In progress` means a partial implementation exists but the roadmap acceptance path is not complete. `Planned` means operators must not promise the capability.

| Roadmap criterion | Status | Owner | Acceptance evidence | Rollback / operator guard |
| --- | --- | --- | --- | --- |
| Telegram app shell, navigation, safe-area and haptics | In progress | Frontend | LTR/RTL viewport matrix, keyboard/focus checks, Telegram and browser smoke | Revert the UI release; keep the previous route available |
| Fixed/sticky CTA layout contract | In progress | Frontend | No overlap at 360/390/412/768/1440; loading/error/disabled states | Hide the affected CTA/route; do not rewrite content to mask layout |
| RU/EN/AR and RTL quality | In progress | Frontend/content | Locale overflow and RTL smoke pass; no untranslated critical action | Roll back locale bundle or restore previous copy |
| Multi-city profile locations and primary city | In progress | Catalogue | Primary/secondary-city fixture and deterministic filtering pass | Preserve profile rows; disable affected filter/route |
| City/date availability contract | In progress | Catalogue | Availability normalization and date evaluation tests; UI path still required | Stop availability writes; keep last known data and record correction |
| Recommendations with explanation and fresh availability | In progress | Catalogue | Ranking fixtures, explanation assertions, stale/closed exclusion checks | Disable recommendation surface; serve deterministic catalogue |
| Watchlists, calendar notifications, compare and fast request | In progress | Catalogue/operations | Idempotent retry tests and end-to-end notification/request evidence | Pause notifications and preserve watch/request records |
| Canonical Telegram import pipeline | In progress | Import owner | Parser fixtures, preview, validation, publish/update, skipped-media evidence | Keep drafts hidden; re-forward source; use backup for bad writes |
| RU/EN/AR parser coverage and data-loss warnings | In progress | Import owner | Language/age/city/availability fixtures and preview warnings | Do not publish ambiguous records; retain source post |
| Exact duplicate prevention and source provenance | Shipped for source/exact paths | Import owner | Source-post re-forward updates; fingerprint-locked canonical match; audit/provenance test | Hide accidental duplicate; no generic merge/undo yet |
| Fingerprint and similar-duplicate queue | Planned | Import owner | Persisted fingerprint, similarity score, diff, merge/keep decision and audit | Keep candidate in draft; never auto-merge |
| Trust roles, pending review and verified expiry | In progress | Trust owner | Role-safe public labels, pending/approved/rejected/reverification tests | Keep hidden/unverified; preserve trust audit |
| Consent, ownership, report quarantine and privacy boundary | In progress | Trust/moderation owner | Urgent queue, two-reporter quorum, 10/hour cap, audit and document non-retention checks | Keep quarantined; owner reviews high-risk cases |
| All-city and city-scoped paid entitlements | In progress | Payments owner | Invoice binding, scope access, expiry/renewal and locked-preview tests | Stop approvals; reconcile entitlement and refund when needed |
| Idempotent Stars/manual payment and refunds | In progress | Payments owner | Charge-id idempotency, manual approval audit, refund event and support runbook | Preserve charge ID; never promise service access from payment alone |
| Paywall funnel metrics | In progress | Analytics owner | Events from paywall view through catalogue open with privacy allowlist | Disable metric emission only; never block access on analytics failure |
| Request composer and client status/timeline | In progress | Operations owner | Profile/city/date/language/format request fixture and status transitions | Pause outbound delivery; retain the request |
| CRM inbox SLA, priority, tasks, notes and follow-up | In progress | Operations owner | New→in-progress→closed, overdue/SLA and retry tests | Stop outbound tasks; do not delete failed leads |
| Admin catalogue/import/trust/clients/leads/payments views | In progress | Admin owner | Telegram admin boundary, permission tests, empty/loading/error states | Revert UI release; use bot runbooks for critical actions |
| Settings scope, preview and admin access | In progress | Admin owner | Server-side authorization, scoped mutation and content preview tests | Restore previous setting value; record actor/reason |
| Export/import, audit log, dry-run and last-change rollback | In progress | Admin/data owner | CRM export/import/audit evidence; dry-run and recovery test for each new domain | Use reviewed backup; no exploratory production restore |
| Health panel for database, bot, queue and deploy | In progress | Release operator | `/healthz`, `/status`, deploy logs and failed-notification checks | Follow Railway rollback procedure |
| Typecheck/lint/unit/integration/parser/smoke/visual QA | In progress | Release operator | CI green, parser fixtures, smoke and LTR/RTL viewport evidence | Do not release; fix or revert failing gate |
| Feature flags and staged rollout | Planned | Release operator | Real server-side flag registry with owner, default, audience, expiry, metrics and kill switch | Use route/draft/private controls only until delivered |
| Structured privacy-safe logs and Sentry/analytics allowlist | In progress | Reliability owner | Secret/PII redaction tests and allowlisted event review | Disable noisy integration; preserve local operational logs |
| Personal concierge memory with view/delete | Planned | Operations/product | User-visible memory list, per-item deletion, retention and consent tests | Disable memory writes; delete affected records |
| Smart availability graph | Planned | Catalogue/product | Multi-city/date/travel graph fixtures, explanation and no-stale-data checks | Disable graph; use manual calendar flow |
| Trust passport | Shipped | Trust/product | Public role, review date and 180-day validity; expired/withdrawn consent returns to pending with dates removed; component and DB assertions | Remove public signal and return to review |
| Duplicate intelligence and private curated drops | Planned | Product/import owner | Similarity diff/merge audit and expiring collection entitlement tests | Keep collection/duplicate unpublished; owner approval required |

## Definition of done

A row moves to `Shipped` only when its acceptance evidence is attached to the release packet, the owner and approver are named, and the rollback guard has been rehearsed or explicitly accepted as a data-recovery procedure. A code path without operator evidence remains `In progress`.
