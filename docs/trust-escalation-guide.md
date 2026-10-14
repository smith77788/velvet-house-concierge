# Trust escalation guide

Trust status is a reviewed relationship signal, not an absolute identity guarantee. The public label distinguishes a reviewed profile relationship from reviewed agency representation; an admin must not present an agency as the individual model.

## Current statuses

- `unverified`: no reviewed claim; public label is not reviewed.
- `pending`: a Telegram user has requested a claim and an admin review is required.
- `verified`: only status that receives the public reviewed/trusted label. Verified claims expire after 180 days.
- `rejected`: the claim did not pass review.
- `reverification`: consent was revoked or a repeat review is required.

The implementation distinguishes `owner` (`individual_model`), `agency` (`verified_agency`), and `manager` (`agency_manager`) roles. A manager is never presented as the individual model. A Telegram login alone never changes a profile to verified.

Claims are requested from "My profile" (`/me`, Mini App or Telegram login on the site) and only by the placement's own side: the model who placed the profile or consented to an agency placement (role `owner`), or the placing agency (`agency`/`manager`). Imported catalogue profiles without a placement owner cannot be claimed. The same block lets the claimant withdraw consent.

Guest complaints have one entry point, the profile's report button, which opens the bot. They are moderated in the `Размещ.` tab; when the profile has a pending or reviewed trust record, age, consent and stolen-photo complaints are also copied to the `Доверие` report queue, where only the trust signal is suspended or blocked.

Trust intake is adult-only: a profile must have a stored age of at least 18, and an existing claimant cannot be replaced by another Telegram account. A request records the representation scope and consent version; an active representative row is required before the public catalogue can expose a reviewed relationship.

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

Material profile and photo changes automatically move an existing reviewed claim to `pending_review`, revoke the active representative, clear the validity window, and create a system audit event with decision code `profile_changed`. The profile must pass review again before its public trust signal returns.

Photo-match notifications are delivered in bounded batches. Only pairs actually
sent to managers are recorded as `notified`; if a sweep finds more than one
batch, the remaining pairs stay in the queue for the next sweep. A manager may
mark a pair as `ok` when the same model is intentionally listed in multiple
cities, which removes that pair from future review notifications without
declaring the photos globally unique.

For a consent or minor report on a self-placement listing, the implemented bot workflow places the case in the urgent moderation queue. A single urgent report can auto-quarantine a published listing, subject to a cap of 10 auto-quarantines per hour. Keep a quarantined listing hidden until resolved. Do not restore visibility merely because the submitter paid.

The urgent queue uses a two-reporter quorum for the final moderation escalation: two independent reporters must support the urgent case before it is treated as corroborated. The hourly auto-quarantine cap is an abuse-control guard; when the cap is reached, preserve the report for admin review rather than assuming the listing is safe.

## Reverification and audit

When consent is revoked, the representative becomes revoked and the profile status becomes `reverification`; it must not retain the verified public signal. The server records trust requests, reviews, consent revocations, profile-change reverification, reports, and moderation decisions in `trust_audit`.

Privacy boundary: the trust workflow stores only relationship metadata, reason codes, timestamps, decision codes, and reviewer IDs. It accepts no free-form report text, identity documents, selfies, or biometrics. The separate 18+ document used by paid self-placement is sent to moderators and is not stored on disk; it is a short-lived moderation artifact, not a reusable identity record. The urgent queue and quorum are implemented for reports, but they are not a substitute for owner review of high-risk cases.
