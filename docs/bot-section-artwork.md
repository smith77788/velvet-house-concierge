# Telegram section artwork

The bot has 42 distinct generated section banners in `public/bot-ui/sections`,
alongside the existing `public/bot-ui/admin-menu-v2.jpg`. Each composition is a
wide, text-free charcoal-and-gold illustration. Translated titles, information
and buttons remain native Telegram text; generated artwork contains no claims
about a person's identity or verification.

## Entry points

The explicit routing table in `src/bot/section-art.ts` selects the first eligible
response in a private navigation update. Existing authorization checks still run
in each handler. Artwork routing does not grant access or send anything itself.

| Rooms                                                      | Assets                                                                            |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Welcome, guest menu, extra options                         | `start`, `menu`, `more`                                                           |
| Catalogue, club, evening planner, chats                    | `catalogue`, `club`, `evening`, `chats`                                           |
| Gifts, bonuses, account check, payment assistance          | `gift`, `bonus`, `verify`, `payment-help`                                         |
| Quiet notifications, privacy, signs, returning guest       | `quiet`, `privacy`, `signs`, `recall`                                             |
| Role selection, workspace, own records, request room       | `persona`, `workspace`, `my-records`, `request-room`                              |
| Help, personal mirror setup                                | `help`, `mirror`                                                                  |
| Admin inbox, settings, quick replies, records, requests    | `admin-inbox`, `admin-settings`, `admin-quick`, `admin-records`, `admin-requests` |
| Contacts, brand, channels, site text                       | `admin-contacts`, `admin-appearance`, `admin-channels`, `admin-texts`             |
| Staff, users, backup, health, guide                        | `admin-team`, `admin-users`, `admin-backup`, `admin-status`, `admin-help`         |
| Placement, club accounting, channel posts, broadcast setup | `admin-placement`, `admin-billing`, `admin-posts`, `admin-broadcast`              |
| Mirror administration, privileges, placement prices        | `admin-mirrors`, `admin-privileges`, `admin-pricing`                              |

`/start` without a payload, advertising links and referral links get the welcome
art. Dedicated room links select their room art. Links to specific profiles,
transactions or invitations keep their original content. Admin home and settings
use the existing `admin-illustration.ts` renderer; other rooms use the common
transformer registered immediately after `registerScreens`.

## Message lifecycle

- Text up to 1,024 UTF-16 code units becomes a photo caption with its existing
  formatting and buttons. This conservative limit counts markup too.
- Longer text is kept whole beneath a separate image header. The header and
  body belong to one navigation screen and are removed together on replacement.
  Existing Telegram message limits still apply to the body.
- Existing handlers editing a photo screen update its caption. Long detail
  screens are sent as text before the tracked old screen is removed.
- Screens change only after a successful replacement. A failed long body removes
  its orphan header and leaves the old screen available. Artwork failures fall
  back to the existing text flow.
- The pinned Mini App card is explicitly persistent. Personal chat messages,
  invoices, receipts, actual profile media, force-reply prompts and background
  notifications are not decorated.
- `keepMessage` remains persistent. Only the introductory mirror, user-search
  and broadcast instructions explicitly opt into artwork; actual tokens,
  account cards, broadcast content and delivery reports do not.

Screen grouping is process-local, as in the existing navigation system. After a
restart, recognised navigation callbacks still work, but an old detached header
cannot always be recovered for cleanup. Telegram can also reject deletion of
older messages; cleanup is best effort rather than a guarantee of chat history
erasure.

## Delivery and maintenance

Images are static deployment assets, not generated per interaction. Telegram
`file_id` values are cached per bot and asset URL, with bounded memory. Only an
HTTPS origin is accepted. Increment an asset's filename version when replacing
its contents so cached files cannot hide an update.

`section-art.test.ts` verifies unique image bytes, PNG dimensions and Telegram
upload limits, entry-point routing, text fallback, persistent instructions,
pinned-card survival, long-message grouping and legacy edit compatibility.
`screen.test.ts`, `menu.test.ts` and `app-entry.test.ts` cover the surrounding
navigation. These tests use a fake Telegram API; a deployed bot should also be
checked interactively with guest and owner accounts.
