# Quote Lock & Payment Safety

Quote Lock is a separate payment-safety boundary around Private Request Room. It does not replace the room state machine, create an invoice, or claim that a provider has processed a payment. It stores the exact offer the manager approved and makes every later payment/refund step auditable.

## Contract

`quote_locks.snapshot` contains the request room id, source room/commitment versions, profile/city/date/duration, line items, amount in minor currency units, ISO currency and an expiry. The server stores `snapshot_hash`; a read fails closed if the snapshot was changed outside the contract.

The allowed states are:

`locked → payment_pending → paid → refund_pending → refunded`

An unpaid quote can also become `expired` or `cancelled`. There is no direct `paid → refunded` shortcut. A manager first records that the external refund has been started, then supplies the provider's refund reference before the durable state becomes `refunded`.

Payment and refund references are never returned to clients and are not stored in clear text. The database keeps a SHA-256 binding plus the last four characters for the manager UI. Unique indexes prevent the same reference from being attached to two quote locks.

## Safe operating flow

1. A manager confirms availability and terms in the existing Request Room.
2. Quote Lock copies those fields into an immutable snapshot. The quote cannot outlive the active commitment's validity and has a seven-day maximum TTL.
3. The client requests payment instructions. This only moves the quote to `payment_pending`; it does not grant access or confirm a booking.
4. The manager checks the external provider and records the provider reference. Only then does the quote move to `paid`.
5. If a refund is needed, the manager starts the refund workflow and completes it with the provider's refund reference. No automatic refund or payment claim is made by this slice.

The UI has loading, unavailable, not-ready, locked, payment-pending, paid, refund-pending, refunded and expired states. The next implementation slice can bind a real provider webhook to `recordQuotePayment` only after its charge id and amount/currency mapping are reviewed.
