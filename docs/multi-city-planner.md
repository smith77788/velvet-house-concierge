# Multi-City Planner

The planner lets one profile itinerary contain several city legs, including
nearby cities such as Dubai and Abu Dhabi. It is deliberately a planning and
conflict-detection layer, not a booking confirmation layer.

## Contract

`planMultiCityItinerary()` accepts ISO timestamps with an explicit `Z` or
numeric offset. This avoids browser/server timezone drift. It validates city
names against the shared geography catalogue, rejects malformed ranges,
detects overlapping legs, and checks a configurable minimum transfer buffer
between different cities.

The result includes stable `messageKey` values for Russian, English, and Arabic
UI copy. It never returns private addresses, route details, or an availability
claim. `availability` remains `not_checked` until the concierge confirms the
selected profile and date windows through the real availability flow.

## Statuses

- `ready`: the time geometry is valid for one city; availability still needs
  confirmation.
- `needs_concierge`: multiple cities or a timezone advisory require a human
  confirmation.
- `conflict`: an overlap, insufficient transfer buffer, invalid city, or invalid
  timestamp must be repaired.
- `invalid`: reserved for future transport/API boundary errors.

When a conflict is recoverable, `rescue.actions` gives bounded actions such as
moving the next leg later by a calculated minimum or asking the concierge to
confirm the transfer. The planner does not silently change the user's times.

## Request Room integration

The Telegram Mini App Request Room now stores the explicit itinerary in its
durable request snapshot and returns a freshly computed planner result on every
read. The room renders the legs, conflict/rescue guidance and the
`not_checked` availability boundary. Clients and managers can update or remove
the itinerary through an optimistic, idempotent request-room write; the lead's
fallback city/date summary is updated in the same transaction.

Before `quote`, `payment` or `confirmed`, the server rejects:

- `conflict` or `invalid` planner results;
- `needs_concierge` until a manager records a commitment with an explicit
  planner review acknowledgement;
- commitments whose itinerary fingerprint no longer matches the current room
  snapshot.

The acknowledgement is not an availability confirmation. A separate manager
commitment with `availability: confirmed` is still required, and the planner
never changes a time window or claims that a profile is free. The existing
payment core and analytics contract remain untouched.
