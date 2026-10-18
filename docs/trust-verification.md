# Trust / Verification vertical

Trust is a review signal, not a promise that a person is genuine, safe, available, or will behave in a particular way. The public surface therefore exposes only a state, safe dates, a broad reviewer role, and a bounded reason. It never exposes documents, document numbers, Telegram IDs, file IDs, reviewer identities, or raw evidence.

## Model/profile verification

The manager workflow is an explicit state machine:

`pending_review → individual_model | verified_agency | agency_manager`

or:

`pending_review → suspended | blocked`

Any change, consent withdrawal, photo/profile change, expiry, or safety report returns the relationship to a non-public state. A manager cannot approve a relationship as `verified` until both records are present and current:

- an age check recorded by a manager, with the document type only, a 180-day expiry, and no revocation;
- publication consent, with a 180-day expiry and no withdrawal.

The document itself is never uploaded or stored. Clearing either record is a revocation event, not an indistinguishable deletion. The public Trust Passport still reports the evidence as expired, revoked, pending, or unavailable when appropriate.

Video checks and photo-uniqueness checks are independent, short-lived evidence. A rejected/latest video check does not fall back to an older approval. A photo match blocks the uniqueness check. The passport revision is a hash of the evidence projection, so a stale client cannot safely treat a changed passport as the same one.

## Guest verification

Guests have a separate queue and table; a guest verification can never become a model/profile claim. A guest requests review while signed in, and a manager records the method actually checked (`telegram_account`, `video_presence`, `document_seen`, or `in_person`). Approval lasts 180 days and expires automatically. Reject, re-review, and every decision are written to the guest audit trail.

The guest badge is intentionally not an identity guarantee. It is available to the guest and trusted manager surfaces only, contains no Telegram ID or reviewer identity, and has the same `review_signal_only` disclaimer as the profile passport.

## Review and concurrency rules

Review updates lock the current record in a transaction and accept only `pending`/`reverification` rows. A second manager therefore receives `not_pending` instead of overwriting the first decision. Public reads derive their state from the current row and expiry values on every request; they do not trust a cached green label. Read access is audited with the passport revision, and audit retention is bounded.

## Safe public wording

Use “Profile relationship reviewed”, “18+ status confirmed”, “Publication consent confirmed”, and “Video review” rather than “real person”, “safe”, “guaranteed”, or “verified behaviour”. Show the check date and validity date when available. For every other state say that confirmation is unavailable, pending, expired, or withdrawn.
