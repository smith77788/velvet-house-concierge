# Gate 0 — Failure Audit прошлой Genesis-итерации

## Метод

Аудит сравнивает заявление о пяти механизмах в
`docs/project-genesis.md` с исходным кодом на `3c0d5bf`. Проверялись Git diff,
поиск импортов/вызовов и существующие тесты. Формулировки ниже разделяют
`implemented`, `partial`, `not evidenced`; слово «революционный» нигде не
считается подтверждённым.

Команды воспроизведения:

```text
git diff --stat 0e1429c..3c0d5bf
rg -n "buildCaseTruthSnapshot|toClientCaseTruth|roomForResponse" src
rg -n "createIntentCapsule|upsertIntentField|intentCapsule" src
rg -n "createRequestRoomAvailabilityHold|planMultiCityItinerary|commitment" src/server src/lib
rg -n "product-controls|control tower|nextAction|SLA|policy" src/server src/lib src/components/admin
rg -n "serviceContract|toServiceContractItem|profile service" src/server src/lib src/components
```

## Механизм M1 — Case Truth

**Заявлено:** одна версионированная snapshot/projection из trust, consent,
availability, conditions и payment gate.

**Фактически подтверждено:**

- `src/server/case-truth.ts` содержит pure `buildCaseTruthSnapshot` с blockers,
  decision и nextAction.
- `src/lib/request-room.server.ts` вызывает `roomForResponse`, строит snapshot
  из текущих signal readers и отдаёт client или manager projection.
- Есть unit tests в `src/server/case-truth.test.ts`.

**Что не подтверждено:** snapshot не является отдельной durable graph записью;
он вычисляется при чтении из текущих объектов. Нет доказательства, что каждая
значимая операция клиента и оператора использует одну и ту же сохранённую
correlation/version record. Нет production E2E сравнения manual corrections или
расхождений до/после.

**Приёмка:** `partial`, не «полностью реализовано».

## Механизм M2 — Intent Capsule

**Заявлено:** краткоживущий структурированный запрос с TTL, source, confidence,
visibility и revocation, общий для клиента, concierge и поиска.

**Фактически подтверждено:**

- `src/server/intent-capsule.ts` — storage-agnostic pure contract с allowlist,
  bounded TTL, stale revision, duplicate kind, visibility и revocation rules.
- `src/server/intent-capsule.test.ts` покрывает pure operations.
- `docs/intent-capsule.md` описывает ограничения и rollout.

**Что не подтверждено:** поиск импортирует этот contract в Request Room/intake и
bot relay не доказано: `rg` показывает модуль в основном в собственном test и
docs контексте. Нет durable storage adapter, server function, bot parity flow
или измерения сокращения повторных вопросов.

**Приёмка:** `partial proof-of-concept`, не end-to-end механизм.

## Механизм M3 — Commitment Graph

**Заявлено:** promise вычисляется из ресурсов, буферов, multi-city legs и
versions; quote истекает при изменении ресурса.

**Фактически подтверждено:**

- `src/server/multi-city-planner.ts`, `availability.ts` и
  `availability-integrity.ts` содержат deterministic planner/hold contracts.
- `src/server/request-room.ts` хранит room version, commitment versions,
  planner hash и room-level availability hold.
- `src/server/quote-lock.ts` проверяет active confirmed commitment и срок.

**Что не подтверждено:** это связка нескольких bounded modules, а не доказанная
единая graph computation. Нет экспериментального сравнения conflict rate,
stale promise rate или конкурентных изменений на реальных сопоставимых данных.
Отсутствует доказательство, что все операционные пути (включая bot) используют
один graph result.

**Приёмка:** `partial`, сильная техническая база, но ценность не измерена.

## Механизм M4 — Policy-to-Action Control Plane

**Заявлено:** state + policy дают allowed actions, SLA, owner, blockers и
безопасное next action для UI, bot и audit.

**Фактически подтверждено:**

- `src/lib/product-controls.ts` и server wrapper содержат bounded policy-like
  decisions для product controls.
- `src/server/control-tower-recommendations.ts` и
  `src/server/concierge-control-tower.ts` формируют объяснимые рекомендации.
- Admin health/analytics panels существуют.

**Что не подтверждено:** нет одного доказанного policy result, который является
обязательным источником для Mini App, bot и admin; не найдено durable work item
lifecycle с owner/SLA/acknowledgement. Рекомендация или dashboard не равны
control plane. Нет before/after SLA experiment.

**Приёмка:** `partial`, без доказанного operational mechanism.

## Механизм M5 — Service Contract Loop

**Заявлено:** typed service dictionary проходит через profile override, Request
Room snapshot, localization, confirmation и receipt.

**Фактически подтверждено:**

- `src/lib/profile-services.ts` проецирует service definitions в bounded
  `ServiceContractItem`.
- `src/server/request-room.ts` копирует включённые услуги в commitment conditions;
  `src/components/site/RequestRoom.tsx` показывает snapshot клиенту.
- `src/server/service-contract-safety.test.ts` и связанные tests проверяют
  redaction/immutability.

**Что не подтверждено:** отдельного customer-readable machine receipt после
каждого существенного подтверждения нет; bot parity для этого contract не
предъявлена; нет experiment по повторным уточнениям или конфликтам текста.
Кроме того, вычисление каталога внутри DB transaction требует отдельного
concurrency test, потому что pool ограничен пятью соединениями.

**Приёмка:** `implemented slice`, но не доказанный category-changing loop.

## Что в diff было обычной вспомогательной работой

- `index.html` удалён и `vite.config.ts` направлен на production client entry:
  это важный release/build fix после blank screen, но не новая product ability.
- Quick Match и `InquiryForm` получили новые вопросы/состояния: это UX/form
  improvement, не фундаментальный механизм без causal experiment.
- Health panel и admin release view улучшают observability: полезная supporting
  infrastructure, но не отдельное изобретение.
- Локализованные строки, CSS и app-home concierge brief — presentation/support
  layers; они не являются самостоятельными инновациями.

## Причина провала процесса

Прошлая итерация перепутала наличие pure contracts, экранов и тестов с доказанной
новой категорией продукта. Реальный масштаб diff значителен инженерно, но
доказательств двойного эффекта (новый клиентский результат + новый операционный
результат), baseline comparison, production E2E и независимой приёмки нет.
Поэтому правильный статус — не «пять мировых инноваций», а «несколько полезных
частичных verticals, требующих research gates».

## Revalidation после Gate 0 на `9029f4f`

Исторический аудит выше остаётся привязанным к `3c0d5bf`. На текущем `main`
фактически подтверждено:

| Срез                         | Что подтверждено кодом                                                                                            | Что всё ещё не доказано                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| S1 Contradiction Ledger      | Pure ledger, server boundary и manager-only panel в Request Room; ручные `resolve/dismiss` требуют прав и причины | Автоматическое извлечение claims из всех источников, снижение конфликтов и production E2E             |
| S2 Counterfactual Frontier   | Read-only simulator, boundary и synthetic tests                                                                   | Канонический production snapshot, пользовательский сценарий и измерение безопасных альтернатив        |
| S3 Minimal Disclosure        | Issuance/authorization/revoke core, trusted issuer gate и manager-only controls                                   | Настроенный trusted issuer в production, client projection и доказанная ценность selective disclosure |
| S4 State-Derived Work Kernel | Pure policy kernel, TTL/action token/contradiction guards и tests                                                 | Обязательное использование одного результата Mini App, manager и bot                                  |
| S5 Promise Quality           | Shadow measurement contract и tests                                                                               | Реальные receipt/outcome данные, baseline, decision threshold и rollback evidence                     |

`ConciergeMemory` теперь смонтирован в `/me`, но это supporting privacy surface,
а не отдельная Genesis-инновация. Наличие кода, boundary, UI или тестов не
равно доказанному двойному эффекту; Evidence Matrix и независимая приёмка всё
ещё отсутствуют.
