# Health & release control panel

`src/server/health-panel.ts` — read-only operator snapshot для админов с
permission `stats`. Он не пишет в базу, не меняет Railway и не возвращает
Telegram IDs, контакты, тексты сообщений, email, токены или stack trace.

## Что проверяется

| Check | Evidence | Stale/timeout rule | Remediation |
| --- | --- | --- | --- |
| Database readiness | `SELECT 1`, latency, наличие `DATABASE_URL` | 1.5 s timeout; failure — critical | Проверить Postgres, `DATABASE_URL`, connection saturation |
| Telegram bot | enabled/started/polling, наличие последней runtime-ошибки | polling не активен — critical; текст ошибки не раскрывается | Проверить `BOT_TOKEN`, единственный polling process и Railway logs |
| Relay queue | depth/capacity, rejected/dropped, p95 wait | capacity/dropped — critical; back-pressure/p95 > 5 s — warning | Проверить Telegram API latency, fan-out и graceful drain |
| Notification lag | aggregate `crm_automation_jobs`: pending/retry/dead/oldest age | >15 min stale warning, >30 min или dead jobs critical; 1.5 s timeout | Разобрать retry/dead jobs, проверить Bot API и dedupe |
| Deploy/build freshness | allowlisted SHA, deployment id, build/deploy timestamp | >14 days stale warning; future timestamp — warning | Сверить deployed commit с `main` и release evidence |
| Analytics health | accepted/rejected/failures, last event age | после первого события >30 min без новых событий — stale warning; storage/failures — critical | Проверить allowlisted event writer и DB latency; не блокировать продукт |

## Deterministic contract

Порядок checks фиксирован: `database → bot → queue → notifications →
release → analytics`. Итоговая severity выбирается по худшему состоянию:
`critical > warning > info > ok`. Один и тот же набор измерений и timestamp
даёт одинаковые `summary`, `nextAction` и порядок карточек. Все evidence —
агрегаты/флаги; operational text из ошибок не сериализуется.

Сервер ограничивает чтение через `requirePerm(initData, "stats")`. Каждый
операционный probe имеет timeout, а проблемы очереди и уведомлений разделяют
«неизвестно/не установлено», stale и critical failure, чтобы отсутствие
опциональной таблицы не маскировалось под здоровую систему.

## Release/build metadata

Ничего не добавляется в Railway config. Runtime читает только allowlist:

- commit: `RAILWAY_GIT_COMMIT_SHA`, `RAILWAY_GIT_COMMIT`, `GIT_COMMIT_SHA`,
  `COMMIT_SHA`, `RELEASE_SHA`;
- timestamp: `BUILD_TIME`, `BUILT_AT`, `RELEASE_BUILT_AT`,
  `RAILWAY_DEPLOYMENT_CREATED_AT`, `RAILWAY_DEPLOYED_AT`;
- deployment id: `RAILWAY_DEPLOYMENT_ID`.

Невалидный SHA, timestamp или неизвестные переменные отбрасываются. Если
метаданных нет, check остаётся `info`, а не выдаёт неподтверждённую готовность.

## UI boundary

`src/components/admin/HealthPanel.tsx` — готовый read-only компонент с loading,
error, refresh, stale и remediation состояниями. В этом commit он намеренно не
встраивается в существующий admin route: пользовательский scope запрещает
изменять чужие admin-компоненты и `src/server.ts`. Встраивание — отдельный
минимальный UI-шаг после согласования владельца admin shell.

## Acceptance evidence

- unit tests фиксируют deterministic ordering/summary;
- DB timeout, queue loss, notification lag, analytics stale и unknown release
  metadata имеют отдельные assertions;
- test payload проверяет отсутствие PII/secrets;
- `pnpm exec eslint` для четырёх файлов и targeted Vitest должны быть зелёными;
- полный typecheck/test suite оценивается отдельно, потому что unrelated dirty
  worktree changes не входят в эту vertical.
