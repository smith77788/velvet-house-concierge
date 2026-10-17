# Safety check-in

Safety check-in is a voluntary, short-lived status session for a signed-in Telegram user. It is a coordination signal inside the service, not an emergency dispatch system and not a promise that a staff member or emergency service will respond.

## Lifecycle

Start creates one active session with a 30-minute default TTL. The server module accepts a bounded TTL from 60 seconds through four hours. Only one active session may exist for a Telegram user.

- confirm-safe -> safe
- request-help -> help_requested
- expire -> expired

An active session also becomes expired when its TTL passes. Expiry is not treated as confirmation that the user is safe. Safe, help_requested, and expired are terminal states.

## Privacy and access

The feature stores only the Telegram user ID, status, timestamps, and opaque idempotency keys. It does not accept or store exact location, address, message content, device data, IP address, or emergency-service details. The server exposes only the signed-in user’s latest session; there is no staff listing endpoint in this MVP.

The audit table stores only the session, actor Telegram ID, action, previous/next status, idempotency key, and timestamp. Audit records are not returned by user-facing functions.

## Failure and retries

State changes require verified Telegram init data or the existing signed session cookie. If the database is unavailable, the server returns unavailable and does not create an in-memory session or claim success. Authentication failures return unauthorized.

Every mutation requires an idempotency key. Repeating the same operation with the same key returns the durable result without a second transition. Reusing a start key with a different TTL is rejected. Concurrent starts are serialized per user; a second distinct start key receives active_exists while the first session is active.

request-help records the request and sends a privacy-minimized operator alert through the existing retry queue. It does not automatically call emergency services and does not guarantee a response. If Telegram delivery is temporarily unavailable, the existing queue retries the alert; the session state remains durable either way.

## Storage

The server module lazily owns safety_checkin_sessions and safety_checkin_audit. The shared schema registry and unrelated trust, privacy, studio, analytics, search, photo, and video modules are not changed.
