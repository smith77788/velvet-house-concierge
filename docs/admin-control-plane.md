# Admin control-plane procedures

This runbook describes the safe operator path through the current admin surfaces. It complements [`admin-runbook.md`](admin-runbook.md), [`trust-escalation-guide.md`](trust-escalation-guide.md), and [`paid-access-support-guide.md`](paid-access-support-guide.md).

## Access and preflight

1. Open `/admin` from Telegram so the server can verify signed Mini App init data.
2. Confirm the operator is listed in `ADMIN_IDS`; never share an admin account.
3. Check `/healthz` and `/status` before mutations. If the database is unavailable, use read-only diagnosis only.
4. Record the incident/change ID before bulk, trust, payment, deletion, or import work.

## Control-plane areas

| Area | Safe procedure | Completion evidence | Stop condition |
| --- | --- | --- | --- |
| Clients/CRM | Open client card; update status/priority; add note/task; use export/import/audit panels only after filter review | Actor, action, target, and result in CRM audit | Unexpected recipient, duplicate task, or export containing unnecessary data |
| Leads/inbox | Move new→in progress→closed; assign follow-up; inspect SLA/overdue state | Lead status and next action recorded | Delivery failure or unclear ownership |
| Profiles | Preview source, validate fields/photos, publish/update or keep draft; confirm public/private scope | Profile ID, source, operator and final state | Unknown city, age/consent concern, duplicate suspicion |
| Trust/reports | Review role/evidence/status; preserve urgent quarantine; use trust decision codes | Review/rejection/quarantine audit event | Minor, consent, impersonation, stolen-photo or agency conflict |
| Placement/payments | Verify moderation/consent/18+ state; approve only the matching product/scope; retain charge code | Payment/listing result and refund path | Money taken but state not persisted, or listing invalid |
| Availability | Use canonical city/date values; do not invent availability from free text | Date/city result and source | Stale, contradictory, or incomplete availability |
| Settings/content | Preview scope; change one setting at a time; verify public and Telegram copy | Before/after value and actor | Unexpected locale, channel, price, or privacy impact |
| Analytics/health | Read metrics and health state; do not use analytics as an authorization source | Timestamp and relevant deploy/health result | Secrets/PII in logs or an unhealthy dependency |

## Bulk and destructive actions

- Export the smallest filtered set needed; do not export contacts by default.
- Review row count, columns, and destination before export or Telegram delivery.
- For imports, run the available dry-run/validation path first and preserve its result.
- Require a second owner review for mass visibility, deletion, trust, payment, or access changes.
- Never use a restore or SQL operation as an exploratory undo. Follow [`railway-rollback.md`](railway-rollback.md).
- After a mutation, re-open the target record and verify the public/private effect.

## Privacy and audit rules

Use IDs and reason codes in operational notes. Do not paste identity documents, payment secrets, bot tokens, database URLs, or full guest contact details into ordinary notes or logs. If a required audit event is missing, treat the operation as incomplete and stop further bulk actions.

## Escalation

- Trust/minor/consent: keep hidden or quarantined and escalate to the trust owner.
- Payment mismatch: preserve charge ID, stop approvals, and use the payment support guide.
- Duplicate/import ambiguity: keep draft, preserve source, and use the import/duplicate guide.
- Database/deploy failure: use `/healthz`, then the Railway rollback procedure.
