# Gate 0 — baseline и границы исследования

Дата проверки: 2026-10-17 (Europe/Kiev)

## Проверенная база

- Remote: `origin/main`
- SHA: `3c0d5bf505d5b345db57fc5db8f0bd2ae425d41f`
- Рабочее дерево при создании исследования: чистое.
- Расхождение `HEAD...origin/main`: `0 0` (`git rev-list --left-right --count HEAD...origin/main`).
- Исследование выполняется в изолированном worktree `codex/genesis-v2-research-gates`, созданном от `origin/main`.
- Исходный checkout проекта не изменяется этим исследованием.

Проверяемые команды:

```text
git status --short --branch
git rev-parse HEAD
git rev-parse origin/main
git rev-list --left-right --count HEAD...origin/main
```

## Baseline tests

Команда:

```text
pnpm test
```

Результат на том же SHA в чистом основном checkout:

```text
Test Files  134 passed | 35 skipped (169)
Tests       761 passed | 160 skipped (921)
Duration    19.73s
```

Ограничение воспроизводимости: новый изолированный worktree не содержит
`node_modules`, поэтому попытка запустить `pnpm test` непосредственно там
закончилась сообщением `vitest is not recognized` и не установкой зависимостей.
Зависимости не устанавливались и lock-файлы не менялись. Baseline был запущен
в исходном чистом checkout, который в момент проверки также указывал на
`3c0d5bf`. Это результат проверки кода, а не доказательство идентичности
операционной среды Railway.

## Архитектурная карта фактов

### Runtime и границы

- TanStack Start/Nitro является единым runtime: `src/start.ts`, `src/server.ts`,
  `vite.config.ts`, `src/client.tsx`.
- Server functions — основная граница браузерного клиента: `src/lib/*.server.ts`.
- Telegram Mini App authentication проверяет подписанный `initData`; его
  небезопасная проекция не используется как источник доверия:
  `src/server/telegram-auth.ts`, `src/lib/telegram.ts`.
- Администратор определяется через Telegram ID и разрешения staff; Request Room
  различает client/manager в `src/lib/request-room.server.ts`.
- Telegram bot вызывает общий доменный слой напрямую через `src/bot/*` и
  `src/server/*`, но отдельного доказанного parity-теста для каждого Request
  Room сценария в bot UI не найдено.

### Данные и доменные границы

- Основные таблицы и ленивый пул PostgreSQL находятся в `src/server/db.ts`;
  пул ограничен `max: 5`, схемы создаются идемпотентно в `src/server/schema.ts`.
- Профили, фотографии, leads и source provenance принадлежат `db.ts`,
  `src/server/listings.ts`, `src/server/channel-provenance.ts`.
- Request Room хранит snapshot, versioned events, commitments и availability
  holds в `src/server/request-room.ts`.
- Quote Lock хранит immutable quote snapshot, hash, payment/refund states и
  Stars binding в `src/server/quote-lock.ts` и `src/server/quote-lock-stars.ts`.
- Trust/consent/photo/video signals находятся в `src/server/trust*.ts`,
  `src/server/compliance.ts`, `src/server/photo-hash.ts`,
  `src/server/video-check.ts`.
- Service catalog и его profile overrides находятся в
  `src/server/profile-services.ts`, `src/lib/profile-services.ts`.
- Analytics намеренно ограничивает поля allowlist и исключает Telegram ID,
  контакты и тексты: `src/server/analytics.ts`, `src/lib/analytics.schemas.ts`.

### Проверенные текущие проекции

- Client Request Room получает redacted view через
  `clientRequestRoomView` (`src/server/request-room.ts`); payment reference
  не возвращается клиенту.
- Manager Request Room получает более подробную проекцию и может создавать
  commitment/hold через `src/lib/request-room.server.ts`.
- Mini App Request Room имеет мобильный UI в
  `src/components/site/RequestRoom.tsx`.
- Admin имеет panels для health, trust, analytics, services и operations:
  `src/components/admin/*`, `src/routes/admin.tsx`.
- Бот имеет меню, intake, listings, relay и payment-related flows:
  `src/bot/menu.ts`, `src/bot/intake.ts`, `src/bot/listings.ts`,
  `src/bot/relay.ts`, `src/bot/inline.ts`.

## Выбранная граница сравнения прошлой итерации

Для forensic diff выбран `0e1429c` как последний доступный baseline до серии
Genesis-related изменений. Это не утверждение, что `0e1429c` — исторически
идеальный product baseline; это воспроизводимая инженерная граница, потому что
последовательность после него видна в Git:

```text
50bb832 feat: expose admin health release panel
5f059db chore: format health panel
fc65256 fix: build client entry without production index fallback
8dbba0c feat: add privacy-scoped intent capsule core
a4ff646 feat: persist service contract in request commitments
8ad44fb Update quick match questions
3c0d5bf feat: surface live concierge brief on app home
```

Воспроизводимая команда:

```text
git diff --stat 0e1429c..3c0d5bf
```

Результат: **28 файлов, 1 361 добавление и 184 удаления**.

## Наблюдения, а не гипотезы

1. В репозитории есть несколько pure/domain contracts и тестов, но их наличие
   само по себе не доказывает изменение пользовательского результата или
   операционной эффективности.
2. Основной workflow уже имеет state transitions, idempotency keys, optimistic
   versions, availability holds и payment states. Любая новая гипотеза должна
   доказать дополнительную способность поверх этого baseline.
3. PostgreSQL schema создаётся при старте через application DDL, а отдельного
   проверенного migration runner в inspected path не найдено. Это ограничивает
   безопасный масштаб новых долговечных сущностей.
4. Пул базы равен пяти соединениям. Любой новый cross-domain read внутри
   внешней транзакции должен быть проверен на pool starvation.
5. Build может завершаться успешно при наличии предупреждений о больших чанках и
   смешанных dynamic/static imports. Это не равно performance evidence.
6. В текущем suite нет доказательства production E2E через Telegram client,
   реального Stars webhook или Railway rollback. Эти пункты остаются unknown.

## Revalidation на текущем `origin/main`

Историческая точка выше сохранена для воспроизводимости. Повторная проверка
выполнена 2026-10-17 (Europe/Kiev):

```text
git status --short --branch
git rev-parse HEAD
git rev-parse origin/main
git rev-list --left-right --count HEAD...origin/main
```

Результат: рабочее дерево чистое, `HEAD = origin/main =
9029f4fc665cda4edf389d6a98a20893ceeb8f51`, расхождение `0 0`.

Граница сравнения с историческим baseline:

```text
git diff --shortstat 3c0d5bf..HEAD
```

Результат: `99 files changed, 8630 insertions(+), 131 deletions(-)`. Это
размер инженерного diff, а не доказательство продуктовой ценности.

Текущий suite: `pnpm test` → `143 passed | 35 skipped` test files и
`818 passed | 160 skipped` tests. `pnpm run typecheck` останавливается на
известной инфраструктурной ошибке `src/nitro/start-bot.ts: Cannot find module
'nitro'`; это не доказательство ошибки исследовательских контрактов.

По-прежнему нет доказательства production E2E через Telegram, реального Stars
webhook/refund, Railway rollback, baseline-vs-treatment метрик или независимой
приёмки. Эти критерии остаются `unknown`.
