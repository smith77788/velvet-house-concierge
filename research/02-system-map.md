# Gate 0 — карта текущей системы

Эта карта описывает фактические зависимости на `3c0d5bf`, а не желаемую
архитектуру. Источник каждого узла указан рядом с ним.

## Клиентский путь

```text
Telegram / web entry
  -> age gate + privacy consent
  -> Telegram initData/session verification
  -> catalog / profile / smart match / concierge
  -> inquiry or Request Room snapshot
  -> clarification -> matching -> availability
  -> manager commitment + hold
  -> quote lock -> Stars/payment verification
  -> confirmed service -> completed / cancelled
```

Фактические границы:

1. Entry/app shell: `src/client.tsx`, `src/start.ts`, `src/routes/__root.tsx`,
   `src/components/site/AppShell.tsx`, `src/components/site/AgeGate.tsx`.
2. Catalog/profile: `src/routes/profiles.index.tsx`,
   `src/routes/profiles.$id.tsx`, `src/lib/catalog.server.ts`,
   `src/server/listings.ts`, `src/server/trust-passport.ts`.
3. Intent/search: `src/routes/match.tsx`, `src/lib/match-intent.ts`,
   `src/lib/smart-search.server.ts`, `src/components/site/ConciergeControlTower.tsx`.
4. Request creation and read model: `src/routes/request-room.index.tsx`,
   `src/routes/request-room.$requestId.tsx`,
   `src/components/site/RequestRoom.tsx`,
   `src/lib/request-room.server.ts`.
5. Commitment/availability: `src/server/request-room.ts`,
   `src/server/multi-city-planner.ts`, `src/server/availability-integrity.ts`,
   `src/server/calendar.ts`.
6. Quote/payment: `src/routes/quote-lock.$requestId.tsx`,
   `src/components/site/QuoteLockPanel.tsx`, `src/lib/quote-lock.server.ts`,
   `src/server/quote-lock.ts`, `src/server/quote-lock-stars.ts`.
7. Completion/feedback: leads, reviews and analytics modules; no single
   independently verified outcome receipt spans all steps.

## Agency path

```text
channel intake / manual lead
  -> parser + provenance + duplicate signals
  -> profile/trust/compliance review
  -> manager sees lead/request room
  -> chooses clarification/match/availability
  -> creates hold and commitment
  -> creates quote / invoice / refund transition
  -> bot notifications + admin panels
  -> closed outcome + aggregate analytics
```

Key implementation nodes:

- Channel intake and parser: `src/bot/intake.ts`, `src/bot/parser.ts`,
  `src/server/channel-provenance.ts`, `src/server/listings.ts`.
- Duplicate/photo/trust review: `src/server/duplicate-intelligence.ts`,
  `src/server/photo-hash.ts`, `src/server/trust-passport.ts`,
  `src/components/admin/TrustReviewPanel.tsx`.
- Lead/admin operations: `src/lib/admin.server.ts`, `src/components/admin/*`,
  `src/server/crm.ts`, `src/server/crm-automation.ts`.
- Bot delivery: `src/bot/relay.ts`, `src/bot/relay-queue.ts`,
  `src/bot/status.ts`, `src/bot/guest-menu.ts`.
- Analytics: `src/server/analytics.ts`, `src/lib/analytics.server.ts`,
  `src/components/admin/AnalyticsPanel.tsx`.

## State and data ownership

| Domain        | Durable source                                | Read projections                        | Main invariant / limitation                                        |
| ------------- | --------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------ |
| Profile       | `profiles`, `photos`, location/service tables | public catalog, admin, bot              | published/private/trust filtering must remain role-scoped          |
| Lead          | `leads` and status events                     | admin, bot notifications, analytics     | lead is still an operational fallback beside Request Room          |
| Request Room  | `request_rooms`, events, commitments, holds   | client and manager views                | optimistic version/idempotency; legacy JSON must remain readable   |
| Availability  | calendar/busy days + integrity reservations   | planner, hold UI, quote gate            | absence of data is not proof of availability                       |
| Quote         | `quote_locks`, quote events                   | quote client/manager views              | immutable snapshot/hash; Stars confirmation must be real           |
| Trust/consent | trust/compliance/photo/video tables           | passport and admin review               | freshness and role-safe redaction                                  |
| Intent        | currently pure capsule contract               | no proven durable end-to-end projection | TTL/revocation exist only in storage-agnostic core                 |
| Analytics     | events + aggregate queries                    | admin metrics                           | allowlist and privacy boundaries; no causal attribution by default |

## Access control map

- Telegram signed `initData` is verified in `src/server/telegram-auth.ts`; raw
  `initDataUnsafe` is not a trust boundary per Telegram contract.
- Manager classification in Request Room requires admin identity plus `leads`
  permission (`src/lib/request-room.server.ts`).
- Room access is actor-scoped in `src/server/request-room.ts`; client error
  mapping avoids leaking whether another UUID exists.
- Client view redacts payment/reference fields; admin/staff permissions are
  server-enforced via `requirePerm` and `staff-perms.ts`.
- Consent/privacy functions are separately owned by `src/server/privacy.ts`,
  `src/server/compliance.ts` and `src/components/site/PrivacyControlCenter.tsx`.

## Systemic bottlenecks

Observed from code, not inferred from marketing:

1. **Parallel truth builders:** Case Truth is recalculated from current signal
   readers; Request Room, quote and analytics each retain adjacent state models.
2. **Intent integration gap:** pure Intent Capsule is not shown as a durable
   adapter used by bot intake and Request Room creation.
3. **Operational next action gap:** admin panels expose status and suggestions,
   but a single state-derived, auditable action queue is not established.
4. **Simulation gap:** availability holds protect writes, but pre-commitment
   counterfactual conflict previews are not demonstrated.
5. **Bot/Mini App parity evidence gap:** shared server modules exist, but no
   matrix/E2E contract proves that each important user state is reachable with
   equivalent meaning in both surfaces.
6. **Experiment evidence gap:** current tests prove local invariants; they do not
   provide baseline-vs-treatment outcome measurements.
7. **Database capacity risk:** `src/server/db.ts` sets pool `max: 5`; a new
   cross-domain query inside transactions can deadlock on pool availability even
   when individual functions are correct.
8. **Migration/rollback limitation:** schemas are created by application startup
   DDL; new durable mechanisms need an idempotent, backward-compatible rollout
   and a feature flag rather than an unreviewed live migration.

## Safe research boundary

Gate 1 may add only research artifacts. It must not change runtime behavior,
production data, migrations, package manifests, bot commands or UI. Any Gate 2
prototype must use synthetic/anonymized fixtures and an explicit baseline.

## Revalidation текущего runtime на `9029f4f`

После исторической карты появились следующие фактические UI-точки:

- `/me` монтирует `src/components/site/ConciergeMemory.tsx`; доступ остаётся
  opt-in, с retention и удалением.
- Manager Request Room монтирует
  `src/components/site/ContradictionLedgerPanel.tsx` и
  `src/components/site/MinimalDisclosurePanel.tsx`.
- S1 использует `room.id` как case ID и manager permission; клиентская
  projection не получает эти controls.
- S3 не обходит `TRUSTED_DISCLOSURE_ISSUERS`, expiry, purpose/audience или
  revoke checks server boundary.

Не подключены к безопасной пользовательской projection: S2 frontier, S4 work
kernel, S5 promise-quality measurement, duplicate intelligence, smart
availability и intent capsule. Для них нет полного канонического snapshot /
adapter или owner/permission flow. Произвольное отображение создало бы вторую
правду либо ложное обещание доступности.
