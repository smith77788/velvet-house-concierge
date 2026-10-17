# S3 — Minimal Disclosure Exchange

## Hypothesis

Purpose-bound, audience-bound and expiring derived claims will reject more unsafe
replays than a boolean verification flag while preserving legitimate workflow
checks without transferring source documents.

## Baseline and treatment

Baseline accepts `{ verified: true }` for every audience and purpose until manually
changed. Treatment issues only a derived code with audience, purpose, expiry and
revocation binding; `authorize` returns a boolean and reason, never the source
value.

## Fixed thresholds

- Reject 100% of wrong-audience, wrong-purpose, expired and revoked replays.
- Accept 100% of valid claims.
- Return zero source-document or raw-sensitive fields.
- Keep decisions deterministic and explainable.

Fixtures are synthetic claim codes only. No age document, selfie, identity number,
contact or Telegram ID appears anywhere in the prototype.
