# Trump Curves — план перехода к мировому Telegram Mini App

Цель проекта — не копировать сайт внутри Telegram, а дать пользователю ощущение быстрого приватного приложения: короткие сценарии, понятное состояние, персональные рекомендации, безопасная связь с concierge и полный контроль владельца без ручной работы в базе.

## 1. App-first оболочка

- Сделать Telegram главным режимом: компактный top bar, нижняя навигация, native Back/MainButton, safe-area для iOS/Android, корректная клавиатура и haptic feedback.
- Убрать из основных сценариев SEO-тексты и второстепенные блоки; оставить их только в справке и web fallback.
- Перевести каталог на быстрые rails, фильтры в bottom sheet, сохранённые поиски, историю просмотра и персональный раздел «для вас».
- Ввести единый layout contract: ни один fixed/sticky CTA не перекрывает другой CTA, tab bar, safe-area или контент; все действия имеют loading, success, error и disabled-состояния.
- Поддержать RU/EN/AR с RTL-QA, форматами дат/часов и текстами одинаковой длины без переполнений.

## 2. Каталог и discovery

- Модель может быть привязана к нескольким городам; primary city используется для сортировки, остальные — для availability и поиска.
- Фильтры: город, даты, доступность, языки, поездки, формат, verified/trust status и private access.
- Ранжирование учитывает город пользователя, избранное, историю, сроки ответа и актуальную доступность; объяснение рекомендации показывается короткой причиной.
- Добавить availability calendar, уведомление об освободившемся окне, compare/shortlist и быстрый запрос из карточки.
- Не показывать устаревшие, неполные или неподтверждённые данные как подтверждённый факт.

## 3. Импорт анкет и качество данных

- Единый pipeline: Telegram message/album → parser → canonical profile → validation → duplicate check → preview → publish/update.
- Парсер должен понимать RU/EN/AR, варианты возраста (`лет`, `год`, `y`, `yo`, `years old`, арабские формы), города, рост, языки, поездки, availability, интересы, ссылки, цены и параметры тела.
- Все распознанные, пропущенные и подозрительные поля показывать администратору в preview; ничего молча не терять.
- Ввести content fingerprint и нормализованный exact-match: повтор той же анкеты обновляет существующую запись, а не создаёт вторую.
- Для близких, но не идентичных анкет — очередь «возможный дубль» с diff по полям, фото, источнику и решением merge/keep.
- Сохранять source channel/message/album, время импорта, автора действия и историю изменений.

## 4. Реальные люди и trust

- Отдельные статусы для individual model, verified agency и pending review; менеджер не может выдать себя за individual.
- Telegram identity proof, повторная проверка при смене контактов/фото и ручная trust-review очередь.
- Проверять ownership/consent модели и связь агентства с моделями; запрещать публикацию до завершения обязательных проверок.
- Добавить rate limits, abuse reports, блокировки, аудит админских действий, приватное хранение документов и минимизацию персональных данных.

## 5. Платный доступ

- Единый entitlement layer для all-cities и city-scoped access, включая профили с несколькими городами.
- Идемпотентные платежи, ручная оплата с receipt/hash, expiry/renewal, grace period, уведомления до окончания и понятная история доступа.
- Locked preview должен объяснять ценность без утечки приватных данных; после оплаты обновление доступа происходит без перезагрузки.
- Метрики воронки: paywall view → request → payment → approved → private catalogue open.

## 6. Concierge и клиентский путь

- Быстрый request composer с профилем, городом, датой, языком, форматом и предпочтительным каналом.
- В приложении: статус заявки, timeline, сообщения concierge, напоминания, изменение/отмена и история.
- В админке: inbox с SLA, приоритетами, assignment, шаблонами, заметками, follow-up и уведомлениями о просрочке.
- Все повторные действия идемпотентны: двойной tap, retry сети и повторное Telegram-событие не создают дубли.

## 7. Операционная панель

- Разделы: каталог, импорт, possible duplicates, trust, clients, leads, payments, availability, content, settings, analytics и audit log.
- Настройки с понятным scope и preview: брендинг, города, цены, каналы, уведомления, правила публикации, feature flags, локали и доступы администраторов.
- Массовые действия с подтверждением, dry-run для импорта, экспорт/импорт JSON/CSV, rollback последнего изменения и журнал причин.
- Health panel: database, bot, queue, webhook, Railway deploy, error rate, latency, failed notifications и last successful import.

## 8. Надёжность и выпуск

- Typecheck, lint, unit/integration tests, parser fixtures, Playwright smoke flows и visual regression для 360/390/768/1440px и RTL.
- CI блокирует merge при failed checks; deploy только из `main`, миграции backwards-compatible и повторяемы.
- Feature flags для рискованных функций, structured logs без чувствительных данных, Sentry/аналитика с privacy allowlist.
- Каждое изменение должно иметь acceptance criteria и безопасный rollback; коммиты не теряются, перед push проверяются `HEAD`, `origin/main`, diff и CI.

## 9. Дифференциация

- Personal concierge memory: пользовательские предпочтения и контекст, который можно просмотреть и удалить.
- Smart availability graph: совмещает города, поездки, даты и окна без ручного поиска.
- Trust passport: видимый пользователю уровень проверки, дата последней проверки и понятное объяснение.
- Duplicate intelligence: fingerprint + similarity diff + безопасный merge вместо бесконтрольного роста каталога.
- Private collections и concierge-curated drops с ограниченным сроком, уведомлениями и прозрачным доступом.

## Приоритет ближайших итераций

1. Закрыть все layout/CTA-overlap дефекты и ввести app-shell layout contract.
2. Завершить canonical parser с полным набором языковых вариантов и импортом без потери данных.
3. Включить exact duplicate prevention и очередь похожих дублей.
4. Довести multi-city access, calendar, watchlists и paid entitlements до единого поведения.
5. Расширить admin control plane, trust workflow и клиентский inbox.
6. Подключить visual/smoke regression и выпускать только проверенные изменения через `main`.

Критерий готовности: новый пользователь понимает следующий шаг без подсказки, повторное событие не создаёт дубль, приватные данные не просачиваются, а оператор может пройти путь «импорт → проверка → публикация → запрос → доступ» из одной панели.
