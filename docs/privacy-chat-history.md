# Privacy: retention and explicit chat-history deletion

## Retention policy

The guest chooses one of four policies:

- **Keep until manual deletion (`0`)** — messages are not deleted by the
  scheduled privacy sweep.
- **1, 7, or 30 days** — messages older than the selected lifetime are removed
  by the hourly sweep. The first sweep runs shortly after process startup.

The policy applies only to the guest's concierge messages and model-chat
messages. It does not delete profiles, requests, payments, access grants,
moderation records, or audit data. Reading the policy is side-effect free.

## Explicit history deletion

`privacyEraseChatHistory` is the separate, confirmation-protected operation for
clearing chat history without deleting the account. It requires
`confirm: true`, runs both deletions and owned relay/active-pointer
invalidations in one database transaction, and is scoped by the authenticated
Telegram user ID. Calling it again is safe and returns a truthful no-op.

Every completed call writes an aggregate receipt to `privacy_erase_receipts`.
The receipt contains a random operation ID, requested/completed timestamps,
row counts, closed stale chat sessions and the no-op flag; it never stores
message text, contacts or documents. The server response exposes the same
receipt shape so the UI can show exactly what happened without claiming to
erase retained account, request, payment, access or audit records.

The receipt also says `externalCopies.telegramMessages = "not_controlled"`.
The application deletes its database messages and routing pointers, but cannot
retroactively remove copies already delivered into a user's Telegram history.
Old chat controls are invalidated by closing the erased session.

The operation does not change the selected retention policy. A guest can clear
the history now and continue using the same retention setting for future
messages.

## Safety rules

- No deletion happens while fetching the inventory or policy.
- No unconfirmed client request can call the history deletion server function.
- Database-unavailable mode returns a non-destructive `ok: false` response.
- The scheduled sweep only runs for guests who explicitly selected a positive
  retention period.
