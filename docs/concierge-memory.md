# Privacy-first concierge memory

Concierge memory is an optional, user-owned preference store. It is not a chat
archive, CRM note, booking record, payment record, or place for an operator to
write observations about a person.

## Consent and scope

- Nothing is written until the user explicitly selects a retention period and
  presses **Turn on memory**.
- Consent is versioned as `concierge-memory.v1` and expires with the selected
  retention period (7, 30, or 90 days).
- Every read, write, and delete is scoped by the authenticated Telegram user
  ID. The client never supplies an owner ID, and no manager endpoint is
  exposed by this slice.
- Withdrawing consent deletes all memory items in the same transaction and
  records only an aggregate deletion count in the audit row.

## Allowed data

The storage contract is an allow-list, not a free-form text field. It accepts
only:

- a known catalogue city slug;
- a canonical supported language;
- a date window of at most 31 days;
- the interface locale (`ru`, `en`, or `ar`).

Unknown object keys, URLs, contact details, credentials, payment data,
identity documents, secrets, and arbitrary notes are rejected before any SQL
write. Values are stored as structured JSON and are rendered by kind in the
Mini App; there is no “note” or “raw message” column.

## Retention and deletion

Each item receives an expiry at creation. It can never outlive the active
consent window. Reads and writes run the owner-scoped expiry sweep first;
expired rows are hard-deleted and produce an audit event with only the item ID
and safe kind. The user can delete one visible item at a time or withdraw
consent to delete all items.

The audit table stores owner/actor IDs, a fixed action code, optional item ID,
and a fixed metadata allow-list (`kind`, `retentionDays`, `deletedCount`,
`source`). It never stores the preference value, message text, contact data,
or secret material.

## No-database behavior

When `DATABASE_URL` is absent or the database operation fails, the server
returns a truthful unavailable state. It does not keep a process-memory copy,
pretend that consent was recorded, or accept a memory write. The UI explains
that nothing was saved and leaves the rest of the app usable.

## Integration contract

Mount `ConciergeMemory` in an already authenticated Mini App privacy/settings
surface. The component provides loading, error, unavailable, opt-in, enabled,
empty, per-item view/delete, and withdraw states. A future concierge writer
must call `addConciergeMemoryItem` only after checking the active consent and
must pass one of the four structured value shapes; it must never persist the
original user message as memory.

The server functions are:

- `conciergeMemoryGet`
- `conciergeMemoryOptIn`
- `conciergeMemoryAdd`
- `conciergeMemoryDelete`
- `conciergeMemoryWithdraw`

They authenticate through signed Telegram Mini App `initData` or the existing
signed client session, while user identity remains server-derived.
