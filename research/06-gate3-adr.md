# Gate 3 — ADR: единый контур доказательств и безопасных действий

**Статус:** design-only, не production implementation.

**Решение:** пять прошедших Gate 2 механизмов объединяются через общий
`CaseEvidenceEnvelope` и версионированные read-модели, но не через новую
микросервисную платформу и не через обязательный event sourcing. Существующие
Request Room, availability, trust, privacy, quote/payment и analytics остаются
владельцами своих доменных данных.

## Почему это решение

Сейчас один и тот же кейс может быть по-разному интерпретирован Request Room,
панелью менеджера и ботом. Gate 3 должен добавить общий способ передавать
доказательства, ограничения и решение, не создавая второй mutable source of
truth.

```text
existing domain sources
  -> normalized evidence adapters
  -> CaseEvidenceEnvelope(version, policy, visibility, expiry)
  -> deterministic projections
     ├─ S1 contradiction ledger
     ├─ S2 simulation frontier
     ├─ S3 minimal disclosure claim
     ├─ S4 work kernel action
     └─ S5 shadow promise report
  -> client / manager / bot projections
```

## Нормативные инварианты

1. Любой derived result содержит `sourceVersion`, `policyVersion`, `expiresAt`
   и объяснение решения.
2. Simulation, shadow policy и disclosure не создают hold, booking, payment,
   trust approval или identity decision.
3. Конфликт не уничтожает исходные claims и не разрешается last-write-wins.
4. Sensitive decisions остаются fail-closed и требуют человека с соответствующим
   permission; UI может показать рекомендацию, но не принять её автоматически.
5. Все write-переходы идемпотентны по `(caseId, sourceVersion, idempotencyKey)`.
6. Клиент получает только projection, разрешённую его actor/purpose/audience;
   raw documents, private notes и payment references не входят в общий envelope.

## Границы владения

| Область       | Владелец данных           | Gate 3 адаптер           | Запрещено адаптеру                |
| ------------- | ------------------------- | ------------------------ | --------------------------------- |
| Request Room  | request/commitment events | чтение case snapshot     | менять commitment                 |
| Availability  | calendar/integrity        | чтение proof и freshness | создавать hold/reservation        |
| Trust/consent | trust/compliance/privacy  | derived claim metadata   | выдавать approval автоматически   |
| Quote/payment | quote lock/Stars          | receipt/promise outcome  | подтверждать payment mock-данными |
| Analytics     | allowlisted events        | aggregate outcome        | раскрывать person-level data      |

## Нерешённые вопросы до Gate 4

- точная таблица permission/purpose для каждого claim;
- retention и deletion policy для ledger, receipts и audit trail;
- concurrency contract поверх текущей optimistic versioning модели;
- provider-backed payment/refund fixtures для S5 outcome receipt;
- latency budget и лимит размера envelope.

Gate 3 не утверждает production readiness и не разрешает миграции.
