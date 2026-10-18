# Release queue

This queue is the operating backlog for the roadmap. Work moves from `planned` to `in progress` only when an owner has accepted the slice; it moves to `ready` only when acceptance evidence and rollback are attached; it moves to `released` only after the release checklist and post-deploy smoke pass.

| Order | Slice | Status | Owner | Exit criteria | Rollback |
| --- | --- | --- | --- | --- | --- |
| P0 | Shell/layout and accessibility contract | In progress | Frontend/release | Viewport LTR/RTL, keyboard, reduced motion, touch target, no-overlap and Telegram smoke evidence | Revert UI release or disable affected route |
| P0 | Canonical parser and provenance | In progress | Import owner | RU/EN/AR fixtures, preview warnings, source audit, exact duplicate behavior | Keep draft; restore reviewed backup if data was written incorrectly |
| P0 | Trust/report safety | In progress | Trust owner | Pending/verified/reverification, urgent queue, quorum, quarantine cap, audit and privacy tests | Keep hidden/unverified; preserve audit |
| P0 | Concierge/CRM journey | In progress | Operations owner | Request lifecycle, priority/SLA, retry idempotency, retention, audit and operator runbook | Pause outbound actions; retain lead |
| P1 | Multi-city availability and discovery | In progress | Catalogue owner | City/date fixtures, recommendation reasons, stale-data exclusion, watchlist/request retry evidence | Disable affected discovery surface |
| P1 | Paid entitlement and placement | In progress | Payments owner | Stars/manual access, scope, expiry, refund, placement moderation and funnel events | Stop approvals; reconcile/refund by charge ID |
| P1 | Admin control plane | In progress | Admin owner | Server auth, scoped settings preview, audit/export/import, safe bulk procedure | Restore prior setting or revert release |
| P2 | Similarity duplicate queue | Ready for release evidence | Import owner | Fingerprint, similarity score, field/photo/source diff, explicit merge/keep audit, safe merge and 24h undo | Never auto-merge; keep candidate draft; undo only before later edits |
| P2 | Feature flags and staged rollout | In progress | Release operator | Server-side flag registry, default-off, audience, metrics, expiry and kill switch; route adoption evidence remains | Disable flag; route/draft/private fallback |
| P2 | Smart availability graph, trust passport, private collections | In progress | Product owners | Graph route, trust passport and expiring private collections are implemented; end-to-end fixtures and smoke evidence remain | Disable feature; use manual workflow |

## Release gate for every queue item

- [ ] Owner and approver named.
- [ ] Acceptance criteria mapped to tests or observable smoke evidence.
- [ ] Privacy, accessibility, Telegram Mini App, loading/error/empty states reviewed.
- [ ] Backward-compatible schema/deploy note recorded.
- [ ] Rollback and data-recovery procedure rehearsed or explicitly accepted.
- [ ] `typecheck`, `lint`, relevant tests, build, and release gate pass.
- [ ] `git diff --check` passes; staged files are within the declared zone.
- [ ] Before push, `HEAD`, `origin/main`, worktree, and CI result are recorded.

## Queue hygiene

Do not mark a row released because code exists. If evidence is missing, leave it `in progress`. If a dependency or owner is unavailable, keep the row queued and document the blocker rather than bypassing the gate. The queue is intentionally conservative so the operator contract remains more reliable than the roadmap aspiration.
