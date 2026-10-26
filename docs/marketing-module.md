# Marketing module

Admin tab «Маркетинг». Code: `src/server/marketing/`, API: `src/lib/marketing.server.ts`,
UI: `src/components/admin/MarketingPanel.tsx`. Plan and audit: project file
`marketing/marketing-module-plan.md`.

## What it does

- **Sources.** Every client gets a touch with the source they came from: the
  `/start` parameter, the card's source, the `/sources` ad links. Unknown
  sources start in quarantine (counted in reports, no marketing messages).
- **Campaigns.** Code = link `t.me/<bot>?start=src_<code>`, spend per date and
  currency. A campaign adopts people who already came through that link.
- **Attribution.** Completed bookings (`leads` closed as done, or
  `request_rooms.state = 'completed'`) and paid catalogue access, by first
  touch (acquisition) and last touch within 30 days. Read-only on bookings and
  payments.
- **CAC and margin** per campaign and currency. Margin needs the agency's
  revenue per booking, entered by the owner in the tab.
- **Consent and stop list.** Marketing consent is separate from the request
  consent (`clients.consent_at`), append-only, with evidence. The stop list
  keeps identifier hashes after a card is erased. `canContact()` is the only
  gate for any future marketing message.
- **Duplicates.** Shared phone, e-mail or @username → a candidate for a
  manager. Nothing is merged automatically.
- **Import quarantine.** `createImportBatch()` keeps rows encrypted until the
  owner decides; forbidden sources store nothing; 30-day expiry.
- **Channels.** All known channels are open in every country (owner's
  decision); the owner can switch one off per country. WhatsApp Business,
  Google Ads, Meta Ads, Telegram Ads, Yandex Direct and TikTok Ads are refused
  in code: their rules ban escort advertising.

## Где теряются заявки

`marketing/funnel.ts`, top of the tab, works with the module off. Per source
(first touch, else the card's start link and source) for 7/30/90 days: new
people, requests, answered, waiting for an answer over 60 minutes, paid
(request room confirmed or completed), fell through, took place, median
first answer. Sources with waiting and lost requests come first. Counts only;
groups under 5 hidden for managers, waiting requests always exact.

## Stage 2: hooks into the live flows (only while the module is on)

- **Every arrival is a touch**, not only the first: bot `/start <param>`
  (`src/bot/index.ts`), Mini App `start_param` from signed initData
  (`meTrack`), and website campaign links `?c=<code>` / `?src=<code>`
  remembered for 30 days in the browser (`src/lib/campaign-ref.ts`) and
  credited when the visitor sends a request. Same source from the same guest
  counts once per 24 hours. `src/server/marketing/touch.ts`.
- **Safe linking of website requests** (`attachLead`): a phone, e-mail or
  @username typed into the form no longer attaches the request to the card of
  a signed-in Telegram guest. It joins a website-only card with the same
  contact or starts a new one; the hourly pass offers the pair to a manager
  as a possible duplicate. With the module off the old linking stays.
- **Erasure** (done by a manager on request; there is no self-service erase
  for guests) works as before the module: no stop-list entry is added.
- **CRM import** skips people on the stop list (shown as row errors).
- **News consent**: the guest's switch «Присылать новости и приглашения» in
  «Мой профиль» records marketing consent (or withdrawal) with evidence and
  text version `me-notify-news-2026-10`.
- **Quarantine upload** in the tab: CSV/XLSX with the CRM export's columns,
  a source code and a stated basis. «Одобрить» runs the regular CRM import
  with that source (stop-listed people skipped again) and deletes the
  quarantined copy.
- **Merge log**: a manual merge in the CRM writes `mkt_merge_log`.

## Switching on

1. Railway variables, each at least 32 characters, with a copy kept offline:
   - `MKT_PII_KEYS` — key ring, newest first: `1:<random>`; to rotate,
     `2:<new>,1:<old>`.
   - `MKT_PII_PEPPER` — HMAC secret for lookups. Never change it: every
     hash, including the stop list, depends on it.
2. Owner: tab «Маркетинг» → «Включить». The first pass runs at once, then
   hourly (lock `job:marketing`).

While off, only the retention sweep runs.

## Permissions

`marketing_view` (reports; groups under 5 people are hidden), `marketing_manage`
(campaigns, spend), `marketing_consent` (consent, duplicates). Owner only:
module switch, source status, channel switches, import batches, booking
revenue. Every change is written to `mkt_audit` (append-only, shown in
«Аудит» as `marketing`).

## Retention

Quarantine 30 days · touches 13 months · attributions 24 months · decided
duplicate candidates 90 days · consent events of erased cards 3 years ·
audit 3 years · stop list without limit (hashes only).

## Rollback

Switch the module off. To remove it entirely:

```sql
DROP VIEW IF EXISTS mkt_v_clients, mkt_v_bookings, mkt_v_access_payments;
DROP TABLE IF EXISTS mkt_audit, mkt_booking_financials, mkt_booking_attributions,
  mkt_source_touches, mkt_campaign_costs, mkt_campaigns, mkt_quarantine,
  mkt_import_batches, mkt_suppression, mkt_consent_events, mkt_merge_log,
  mkt_merge_candidates, mkt_identities, mkt_channel_policies, mkt_sources;
DROP FUNCTION IF EXISTS mkt_audit_immutable();
```

No existing table references these, so bookings, payments and the CRM keep
working. Remove the `marketing` step from `src/server/schema.ts` too, or it
recreates them at the next boot.
