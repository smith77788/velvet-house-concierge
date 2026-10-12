# App-first UX contract

This contract describes the redesign target for the Telegram Mini App. It is an operational specification, not a completion claim: every criterion remains `in progress` until the corresponding implementation, visual evidence, and QA result are attached to a release packet.

## Visual language

The interface should feel like a private concierge application rather than a brochure site:

- dark, calm surfaces with ivory text and restrained warm-gold emphasis;
- editorial serif for identity and section moments, readable sans-serif for controls and data;
- generous rhythm, compact cards, clear hierarchy, and one obvious next action per screen;
- imagery supports the profile/catalogue decision and never competes with consent, trust, price, or access state;
- motion is short and purposeful: reveal, state transition, and feedback only; reduced-motion users receive an equally complete static state;
- trust, privacy, and access copy stays factual. A badge must explain what was reviewed, not imply an absolute identity guarantee;
- Arabic is a first-class RTL layout, not a translated afterthought. Direction, icon placement, numeric dates, and action order must remain coherent.

## Navigation hierarchy

### Global shell

1. `TopBar`: brand/context, language and contextual back behavior.
2. Main content: one page title/section purpose, primary content, then supporting explanation.
3. `TabBar`: stable top-level destinations for catalogue/discovery, saved items, requests/profile, and secondary navigation where applicable.
4. Telegram-native affordances: use BackButton for hierarchy exit and MainButton only for the current primary action; never duplicate or overlap a fixed CTA.

The browser fallback must preserve the same information hierarchy without assuming Telegram SDK availability.

### Route hierarchy

- Discovery: `/`, `/profiles`, `/cities`, `/cities/$slug`.
- Profile decision: `/profiles/$id`, with availability/trust/access state before secondary details.
- Intent and service: `/book/$profileId`, `/services`, `/contact`.
- Member utility: `/watchlist`, `/me`.
- Private access: `/premium`, including locked preview and entitlement state.
- Reference/legal: `/about`, `/faq`, `/legal`.
- Operations: `/admin`, reachable only after server-side Telegram admin verification.

Deep links must land on a usable screen with a clear back path and a meaningful empty/error state. No route may require a user to guess the next action.

## Screen contracts

### Discovery and city screens

- Loading: preserve shell and show stable card skeletons without layout shift.
- Success: show active filters, result count/meaningful empty state, and a clear card action.
- Empty: explain whether no records match, the city has no published records, or access is restricted; offer the next safe action.
- Error: state that the catalogue could not be loaded and provide retry without losing the current filter intent.

### Profile screen

- Above the fold: identity-safe title, city, trust state, availability/access state, and one primary request/access action.
- Trust copy must distinguish unreviewed, pending, reviewed relationship, agency representation, and reverification.
- Private profiles show value and scope without leaking hidden contacts, private photos, or meeting/service promises.
- Calendar/watchlist/request actions expose pending, success, failure, and retry states.

### Request composer and member screens

- Prefill profile/city/date context, but let the user review and change it before submit.
- Submission is idempotent: double tap, retry, and repeated Telegram event must not create duplicate requests.
- Success provides a request identifier/state and the next place to monitor it; failure preserves entered intent.
- `/me` and `/watchlist` expose loading, signed-out, empty, error, and destructive-delete confirmation states.

### Premium/access screen

- Explain what access unlocks, scope, term, price, 18+ limitation, and support/refund path before payment.
- Show the current entitlement and expiry without requiring a full reload after approval.
- Payment failure never looks like success; manual-payment pending is distinct from paid access.
- Do not expose private profile data while explaining the paywall.

### Admin screen

- Verify access before rendering sensitive data; denied, unavailable, and not-configured states must be distinguishable.
- Each tab has loading, empty, error, confirmation, and success feedback.
- Destructive, trust, payment, bulk, export, import, and deletion actions identify scope and require confirmation.
- Admin UI is an operator tool, not a public catalogue: noindex/no-follow and no sensitive data in client-visible errors.

## Acceptance criteria

Status is `in progress` until all evidence exists.

- [ ] Visual language is consistent across landing, catalogue, profile, premium, member, and admin screens.
- [ ] Navigation hierarchy is understandable from a cold deep link and from Telegram BackButton.
- [ ] No fixed/sticky element overlaps another CTA, tab bar, safe area, focused field, or keyboard viewport.
- [ ] Primary action is unique and visually dominant on every user-facing screen.
- [ ] Every async path has loading, success, error, disabled, and retry/ recovery behavior.
- [ ] 360, 390, 412, 768, and 1440 CSS-pixel checks pass in LTR and RTL.
- [ ] Keyboard focus order, visible focus, touch target size, contrast, reduced motion, and screen-reader names pass the accessibility checks.
- [ ] Arabic layout is visually reviewed, including mirrored navigation/actions and date/number formatting.
- [ ] Telegram SDK unavailable/browser fallback remains usable.
- [ ] Screenshots and QA output are attached to the release packet; visual acceptance is not inferred from a green unit-test run.

## Evidence and rollback

Required evidence: implementation commit, route/viewport matrix, LTR/RTL screenshots, accessibility output, smoke result, and owner/product approval. Until then, describe the redesign as `in progress`.

If the redesign regresses layout or navigation, revert the UI slice or disable the affected route/entry point. Do not modify stored profile, trust, payment, or request data to compensate for a presentation defect. Follow [`release-checklist.md`](release-checklist.md) and [`railway-rollback.md`](railway-rollback.md) for release recovery.
