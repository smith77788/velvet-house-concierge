# Smart Availability Graph

`src/server/smart-availability.ts` is a read-only, storage-agnostic decision
layer over the existing city availability and multi-city planner contracts. It
does not write calendars, reservations, request rooms, or profile records.

## Safety contract

- A profile is eligible only when it is explicitly `published` and is not
  private or closed.
- A fresh availability snapshot is required. The default freshness window is
  15 minutes; a missing, malformed, future, or stale timestamp is excluded.
- A legacy profile-level `availability: "available"` value is context only. It
  cannot create a confirmed result without an explicit city/date window.
- A date is confirmed only when the imported
  `availabilityForCityOnDate()` resolves an explicit window to `available`.
  `limited`, missing windows, busy days, and `unavailable` never become a
  green result.
- A different-city leg creates a `travel_required` graph edge. Even when the
  profile is listed in both cities and has `travelAvailable`, the result is
  `needs_confirmation`; the graph never promises transport or a meeting.
- Invalid itinerary geometry and transfer conflicts fail closed to the
  concierge. No candidate is returned as available.

## Determinism and retries

`smartAvailabilityQueryKey()` canonicalizes city slugs, dates, optional time
instants, and the transfer buffer. It hashes only the query, not `now`, so a
retry of the same request has the same key. Candidates and exclusions are
sorted by stable profile ID, graph nodes keep their leg indexes, and explanation
reason codes are sorted and de-duplicated.

The result is a decision signal, not a booking confirmation. A caller must
continue through the manager-confirmed availability and reservation flow before
showing a commitment, quote, payment, or confirmation.

## Safe fallback

When the availability source is unavailable, callers use
`safeSmartAvailabilityFallback()`. It returns no candidates, a stable query
key, `needs_confirmation`, and a concierge fallback. This is intentionally
less convenient than guessing: a stale or unavailable calendar must not be
presented as a real-time promise.
