# Quote Lock & Payment Safety

Quote Lock is a separate payment-safety boundary around Private Request Room. It stores the exact offer the manager approved and binds Telegram Stars only after Telegram confirms the payment update.

## Contract

`quote_locks.snapshot` contains the request room id, source room/commitment versions, profile/city/date/duration, line items, the business amount in minor currency units, ISO currency, an explicit Stars amount and an expiry. Stars are never inferred from AED/USD/etc. The server stores `snapshot_hash`; a read fails closed if the snapshot was changed outside the contract.

The allowed states are:

`locked → payment_pending → paid → refund_pending → refunded`

An unpaid quote can also become `expired` or `cancelled`. A refund moves through `refund_pending` and is finalized only after Telegram's refund API succeeds or Telegram reports that the charge was already refunded.

Invoice payloads are signed with the bot secret and include the quote, payer, Stars amount and expiry. The raw Telegram charge id is server-only; the database keeps its binding and only the last four characters for the manager UI. Unique indexes prevent a charge from being attached to two quote locks.

## Safe operating flow

1. A manager confirms availability and terms in the existing Request Room.
2. Quote Lock copies those fields into an immutable snapshot. The quote cannot outlive the active commitment's validity and has a seven-day maximum TTL.
3. The client requests payment and the manager creates a Telegram Stars invoice. Invoice creation is retried a bounded number of times and repeated requests reuse a still-valid invoice.
4. Telegram validates the signed payload in `pre_checkout_query`. The quote moves to `paid` only from `successful_payment` after payer, currency, amount, expiry and charge id all match.
5. A manager refund calls Telegram's real `refundStarPayment`; failed refunds remain retryable in `refund_pending`, while duplicate/already-refunded responses are idempotently reconciled.

The UI has loading, unavailable, not-ready, locked, payment-pending, paid, refund-pending, refunded and expired states, including invoice retry and refund retry. No manager-facing action can mark a quote paid from an arbitrary reference.
