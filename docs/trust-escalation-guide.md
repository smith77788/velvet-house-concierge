# Trust escalation guide

Trust status is a reviewed relationship signal, not an absolute identity guarantee. The public label distinguishes a reviewed profile relationship from reviewed agency representation; an admin must not present an agency as the individual model.

## Current statuses

- `unverified`: no reviewed claim; public label is not reviewed.
- `pending`: a Telegram user has requested a claim and an admin review is required.
- `verified`: only status that receives the public reviewed/trusted label. Verified claims expire after 180 days.
- `rejected`: the claim did not pass review.
- `reverification`: consent was revoked or a repeat review is required.

The current implementation supports `owner` and `agency` roles. A Telegram login alone never changes a profile to verified.

## Normal review

1. Open the web admin from Telegram and select the `Доверие` tab.
2. Review the pending profile, claimant, role, and available evidence.
3. Confirm that the claim is for the correct profile and that the role is accurately represented.
4. Approve only when the evidence supports the relationship. The system records the reviewer and decision code, marks the representative active, and sets a 180-day validity for verified status.
5. Reject when evidence is insufficient, contradictory, or the claimant is not authorized. Record the operational reason in the case notes/decision flow.

Do not publish a “verified” claim outside the status shown by the application. Do not copy identity documents into ordinary notes or local files.

## Escalate immediately

Escalate to the owner and keep the profile unverified or hidden when:

- the claimant says they are the model but the stored role is agency, or vice versa;
- the model denies consent, asks to revoke consent, or the identity relationship changes;
- photos, contact ownership, age evidence, or agency relationship conflict;
- a report alleges a minor, stolen photos, coercion, impersonation, or publication without consent;
- the profile changed materially after verification (contact identity, representative, or photos).

For a consent or minor report on a self-placement listing, the implemented bot workflow places the case in the urgent moderation queue. A single urgent report can auto-quarantine a published listing, subject to a cap of 10 auto-quarantines per hour. Keep a quarantined listing hidden until resolved. Do not restore visibility merely because the submitter paid.

The urgent queue uses a two-reporter quorum for the final moderation escalation: two independent reporters must support the urgent case before it is treated as corroborated. The hourly auto-quarantine cap is an abuse-control guard; when the cap is reached, preserve the report for admin review rather than assuming the listing is safe.

## Reverification and audit

When consent is revoked, the representative becomes revoked and the profile status becomes `reverification`; it must not retain the verified public signal. The server records trust requests, reviews, and consent revocations in `trust_audit`.

Current limitations: there is no full evidence/document vault, case SLA, automated identity provider, or general audit-log viewer in the UI. The 18+ document used by paid self-placement is sent to moderators and is not stored on disk; it is a moderation artifact, not a reusable identity record. The urgent queue and quorum are implemented for reports, but they are not a substitute for owner review of high-risk cases.
