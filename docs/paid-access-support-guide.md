# Paid-access support guide

This guide covers the closed catalogue and paid self-placement. Payment buys catalogue visibility/viewing access only; it is not payment for meetings or model services. The service is 18+.

## Closed catalogue access

### Automatic Telegram Stars payment

Users can open `/premium` or the `/premium` page, choose all-cities or one-city access, and pay in Telegram Stars (`XTR`). Before Telegram charges, the bot verifies the invoice payload, user ID, currency, amount, database availability, and current price. A successful payment is recorded idempotently by Telegram charge ID and extends access from the current expiry when applicable.

Default prices are 1,500 Stars/30 days and 12,000/year for all cities; 900/30 days and 7,000/year for one city. Actual prices are stored in settings and can be changed without a deploy from the admin menu or the corresponding `/set club_price_*` settings.

### Manual payment

The user chooses “get access through a manager” and admins receive a pending manual order. An admin runs `/manual`, reviews the order and scope, then approves or rejects it with the inline buttons. On approval the user is notified and access is granted. A manual order is not proof of payment by itself; verify the transfer through the approved payment channel before approving.

### Support flow

1. Ask for the Telegram user ID, scope (city/all), approximate payment time, and payment method.
2. For Stars, ask for the Telegram payment charge code shown in `/premium`/admin payment information. Never ask for card details or the bot token.
3. Check `/premium` as an admin and inspect the access record. Use `/members` for active access and recent manual changes.
4. If access is valid but the catalogue is locked, check that the user is opening the Mini App as the same Telegram account and that the selected city matches the paid scope. Ask them to reopen `/premium` from the bot.
5. If Telegram charged the user but recording failed, the bot notifies admins with the charge code. Resolve the database state first; if access cannot be safely granted, use `/refund <charge-code>`.
6. For a refund, confirm the request and charge code, run `/refund <charge-code>` as an admin, and tell the user that access time is reduced by the paid days. The `refunded_payment` event also updates recorded access when Telegram reports a refund.

Required Telegram support commands are `/paysupport` and `/terms`. Do not promise access to meetings or services.

## Paid self-placement

Models and partner agencies use `/join`; they manage their listing with `/my`. The workflow requires neutral text with no prices, contacts, or explicit content, model consent from the model's own Telegram account, an 18+ document for moderator review, admin moderation, and then a placement payment. The document is shown to admins but is not stored on disk.

Products are placement for 30 days, top for 7 days, and top for 30 days. Defaults are 1,000, 500, and 1,500 Stars; admins can change the settings. `/listings` shows moderation/payment summaries. A listing does not go live before moderation; a top purchase requires a published listing.

For a listing payment problem, preserve the Telegram charge code, check the listing state and database, and use `/refund` only after confirming the state. If a payment succeeded but the listing cannot be made valid, the bot explicitly tells admins to refund or resolve the listing manually.

## Limitations and safety

There is no card-payment gateway, automatic bank-transfer reconciliation, partial refund UI, or customer-facing payment history screen. Manual transfers are approved by an admin. Never paste payment receipts, identity documents, or secrets into code, ordinary support notes, or public Telegram messages.
