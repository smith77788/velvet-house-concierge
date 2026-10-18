# Analytics operations

The admin analytics response includes a privacy-safe `health` snapshot for the
event writer. It contains only counters and fixed latency buckets:

- `eventsAccepted`: events written successfully;
- `eventsRejected`: requests rejected by the in-memory rate limit;
- `recordFailures`: writes that failed after validation;
- `latency`: count, total/max milliseconds, and bounded buckets through 5 seconds;
- `available` and `lastEventAt`: whether the analytics database is available and
  when the last write completed.

The snapshot is process-local and resets on restart. It never contains visits,
profile IDs, city values, Telegram IDs, contacts, error text, or request payloads.
The event writer validates the structured allowlist before touching the database.

Operational interpretation:

- rising `eventsRejected` means the public rate limit is active, not that data
  was lost from an authenticated user;
- rising `recordFailures` or `available: false` indicates an analytics/database
  incident; product requests must continue to work independently;
- a growing high-latency bucket indicates database pressure. There is no
  automatic retry in the analytics writer, so retry policy remains explicit at
  the caller boundary rather than duplicating events silently.

## Paid-catalogue refund cohort

The paid-catalogue summary includes `refunds` and `refundedStars` alongside
successful `payments` and `stars`. These are aggregate values only: no Telegram
IDs, charge codes, contacts, or payment text is returned to analytics.

The payment table currently stores the payment creation time but not a separate
refund time. Therefore these two refund values describe payments created during
the selected analytics period that are now marked `refunded`; they must not be
read as refunds issued during that period. This avoids presenting a false
refund-rate timeline until a dedicated refund timestamp is available.
