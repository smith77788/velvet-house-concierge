# Gate 3 — migration, rollout и rollback plan

## Фаза 0: design verification

- только synthetic fixtures и contract tests;
- проверка DTO/state/auth matrix;
- никаких migrations, production writes или feature flags.

## Фаза 1: read-only shadow adapter

- адаптер читает существующие источники и строит envelope;
- S1–S4 только показывают internal diagnostics менеджеру;
- S5 принимает только подтверждённые outcome receipts и остаётся `mode=shadow`;
- client/bot не получают новые sensitive fields;
- метрики: stale rate, blocked rate, projection parity, duplicate idempotency,
  disclosure denials, per-group regression, latency.

## Фаза 2: ограниченный manager pilot

Возможен только после отдельного Gate 4 approval. Pilot имеет allowlist managers,
фиксированный policy version, audit sampling, kill switch и daily review. Любое
решение trust, consent, booking, payment или refund остаётся ручным.

## Данные и миграции

Первый vertical slice должен быть migration-free: envelope и derived decisions
могут жить как append-only adapter records либо в существующем event/audit
механизме после проверки его retention и access semantics. Новая таблица допустима
только после доказанной необходимости и отдельного migration review.

## Rollback

1. Выключить feature flag для projection/adapter.
2. Прекратить создание новых shadow records.
3. Оставить исходные Request Room, availability, trust и payment paths без
   изменений.
4. Не удалять audit evidence автоматически; сохранить incident reference.
5. Повторно включать только с новым policy version после root-cause review.

Rollback не должен требовать удаления production rows, переписывания quote/payment
state или force-push. Разрушительные миграции запрещены.

## Gate 4 entry criteria

- contract/API tests и abuse tests зелёные;
- permission/purpose matrix утверждена владельцем;
- provider-backed payment/refund fixtures доступны;
- retention/deletion и incident runbook утверждены;
- feature flag, metrics, alert и rollback drill проверены;
- доказан parity client/manager/bot на одном decision hash;
- отдельное разрешение на конкретный vertical slice.
