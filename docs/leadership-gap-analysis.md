# Product leadership gap analysis

Date: 2026-10-12

This assessment treats a world-leading product as one that is measurably best at trust, speed,
matching quality, discretion, service recovery and operator control. It does not use feature count
as the target: every capability must improve a customer or operational outcome and have evidence,
an owner and a rollback path.

## Executive assessment

The product is already beyond an ordinary catalogue. It has a Telegram-first shell, multilingual
RU/EN/AR surfaces, a concierge request flow, private catalogue access, payments, CRM, availability,
trust workflows, anonymous model chat, retention controls, analytics and a mature automated release
gate. The strongest differentiator is the connected operating system: catalogue, bot, admin and
concierge workflows share one data model.

The gap to leadership is not a missing redesign. It is the absence of a complete, measurable
service loop. Discovery is partially personalized, but matching is not yet outcome-trained.
Availability exists, but is not a real-time promise. Trust exists, but the public proof is less
specific than the internal process. Concierge operations are broad, but customers do not yet see a
clear response commitment and resolution history everywhere. Several advanced capabilities remain
operator-dependent rather than governed by durable queues and service-level objectives.

## Scorecard

| Dimension | Current maturity | Leadership bar | Primary gap |
| --- | --- | --- | --- |
| Trust and safety | Strong foundation | Verifiable, time-bound trust passport with consent lineage | Public proof and expiry/reverification clarity |
| Catalogue quality | Strong pipeline | Zero silent data loss, freshness score, duplicate intelligence | Similar-duplicate queue and stale-data policy |
| Discovery | Good | Intent-aware matching with explanations and outcome feedback | Feedback loop and richer preference model |
| Availability | Partial | Reliable city/date inventory with confidence and alternatives | Real-time confirmation and smart availability graph |
| Concierge journey | Good | Visible SLA, continuous timeline, proactive recovery | Response promise and service recovery automation |
| Privacy | Strong | User-visible controls, minimization and provable deletion | Personal memory controls and deletion evidence |
| Monetization | Good | Transparent entitlements, recovery, receipts and lifecycle messaging | Unified customer-facing entitlement history |
| Operator control | Broad | Queue-driven work, ownership, audit, bulk safety and undo | Duplicate queue, audit viewer, feature flags and rollback |
| Reliability | Strong CI | SLOs, readiness, deploy health, error budget and incident evidence | Dependency readiness and production SLO reporting |
| Brand/UX | Distinctive | Consistent premium experience under every empty/error/loading state | Evidence-based conversion tuning and live usability data |

## What must be true for leadership

### P0 — trust, truthfulness and operational safety

1. Never show fictional inventory as real. Demo profiles must be explicitly enabled and excluded
   from production by default.
2. Separate liveness from readiness. A running process with a failed database or disconnected bot
   is not ready to accept traffic.
3. Complete lossless questionnaire ingestion: canonical core fields plus safe additional facts,
   with contacts and prices blocked at the boundary.
4. Introduce catalogue freshness rules. Profiles need `last confirmed`, an expiry policy and an
   operator queue before stale availability is presented as current.
5. Make every trust claim traceable to role, consent, review date and expiry; never infer an
   individual identity from an agency relationship.

### P1 — superior customer outcome

1. Ask for intent once, then rank by city/date/language/occasion/preferences and explain why each
   result was selected.
2. Turn availability into a promise: confirmed, awaiting confirmation or unavailable, with the
   nearest alternatives offered automatically.
3. Show a response commitment and live request timeline. Detect missed SLA, reassign and notify the
   customer before they need to chase the service.
4. Add shortlist comparison and a concierge-curated recommendation packet that can be shared
   privately and expires safely.
5. Close the learning loop with privacy-safe outcome signals: viewed, shortlisted, requested,
   accepted, declined and completed. Do not optimize on clicks alone.

### P2 — defensible operating advantage

1. Persist possible-duplicate candidates with field/photo/source diffs and audited merge/keep
   decisions.
2. Add a feature-flag registry with owner, audience, expiry, metrics and an immediate kill switch.
3. Expose an admin audit viewer and reversible operations for non-destructive catalogue changes.
4. Give users a transparent concierge memory page with per-item deletion, retention and consent.
5. Establish SLOs for request acknowledgement, first human response, availability confirmation,
   failed notifications, import success and payment-to-access latency.

## Required product metrics

- Time to first useful shortlist and shortlist-to-request conversion.
- Median and p95 first human response time, split by hour and city.
- Availability confirmation success and time to confirmed alternative.
- Import completeness, correction rate, duplicate rate and stale-profile rate.
- Trust review age, consent expiry and urgent-report resolution time.
- Payment-to-entitlement latency, failed delivery and support recovery rate.
- Repeat request rate, opt-out/deletion completion and complaint rate.

Metrics must be privacy-allowlisted, aggregate where possible and never contain message text,
contacts, document data or payment secrets.

## Delivery sequence

1. Truthful catalogue, readiness endpoint and lossless profile data.
2. Freshness/verification contract and public trust passport.
3. Concierge SLA and automatic recovery queue.
4. Smart availability and intent-based matching feedback loop.
5. Duplicate intelligence, feature flags, audit viewer and safe rollback.
6. Personal memory controls and curated private collections.

Each stage ships only with tests, analytics acceptance criteria, operator documentation and a
rollback guard. The roadmap status matrix remains the source of truth for what may be promised to
customers.

## Changes delivered in the first leadership pass

- Production no longer silently substitutes fictional profiles when the database is empty or
  absent. `DEMO_CATALOG=true` is now an explicit production opt-in.
- The catalogue's “demonstration profiles” disclosure is rendered only when demonstration records
  are actually present.
- `/readyz` reports database connectivity/latency and bot polling readiness with HTTP 200/503,
  while `/healthz` remains a process liveness probe.
- Telegram imports retain height, weight, bust, measurements and safe additional labelled facts
  across the real questionnaire formats supplied by the owner.

## Changes delivered in the trust-passport pass

- Verified profiles expose a localized trust passport with the reviewed relationship, review date
  and validity end date, without exposing the claimant or moderator identity.
- The public trust projection removes review evidence as soon as consent becomes inactive or the
  180-day review expires; an expired record returns to pending review instead of retaining a badge.
- Unit and database integration coverage assert both the visible passport and the expiry boundary.


## Changes delivered in the anti-impostor pass

- Impersonation was the largest unaddressed trust gap: nothing let a guest confirm that an
  account, phone, site or payment detail given "in our name" was genuine. `/verify` and the bot's
  `/check` now answer that against the agency's public contacts, bot, channel, site address and the
  club payment details. Managers' personal accounts and models' contacts are never confirmed, so a
  probe cannot out a person; checks are rate-limited.
- A "we only write from verified contacts" line with a link to the check sits next to every request
  form, the manual payment details and in the footer.
- The hard-coded "reply within 5 minutes" promise is replaced with the measured median reply time
  when it is under an hour, and a neutral promise otherwise.
- The request confirmation explains the next three steps (personal availability check, terms and
  price in the chosen channel, nothing booked or owed before the guest confirms).

## Changes delivered in the price and repeat-order pass

- Price guide: the agency can set "from <amount> <currency> for <hour | 2 hours | evening | 24 hours>"
  per profile in the admin form (companion's time only, never imported from questionnaires).
  It shows on the profile next to the request buttons and on catalogue cards; without it the
  profile still says "on request". The catalogue offers "lowest guide price first" once any guide
  is set.
- My profile: every completed request has "Book again" (same profile, contact pre-filled).
- Bot: two weeks after a completed request, one discreet "book again" invitation with a Mini App
  button, only for guests who keep status messages on, at most once a month, never to a guest who
  already wrote again, during guest hours only. Covered by a real-database test.

## Changes delivered in the friction pass

- Request drafts survive leaving the page or closing the Mini App for a day (device-only, contact
  details excluded) and are cleared on send.
- Optional budget field in the request; it leads the notes the managers receive.
- The booking form and the profile's sticky bar show the price guide; city pages show the lowest
  guide in the city.
- Profiles say when the agency last updated them (only within 30 days).
- A Telegram guest whose request is still unanswered after 30 minutes gets one honest "not lost"
  message (working hours mentioned at night, no promised time; opt-out respected).
