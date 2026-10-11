# Velvet House — Telegram Mini App

Премиальное приложение агентства сопровождения внутри Telegram (Mini App) + бот
для запуска приложения и приёма заявок.

## Стек

- **TanStack Start** (React 19) + **Vite** + **Tailwind v4**
- **Telegram WebApp SDK** — нативные `MainButton` / `BackButton`, тема, haptics,
  отправка заявок боту через `sendData`
- **framer-motion** — минималистичные плавные анимации
- i18n **RU / EN** (архитектура готова к **AR**: словарь + `dir`, см. `src/lib/site.ts`)

## Структура

```
src/
  routes/            экраны (главная, каталог, профиль, города, услуги, FAQ, контакты, legal, запрос)
  components/site/    TopBar, TabBar, ProfileCard, InquiryForm, AgeGate, LanguageSwitcher, MoreLinks
  lib/
    telegram.ts       обёртка Telegram WebApp SDK (хуки MainButton/BackButton, sendInquiry)
    i18n.tsx          провайдер локализации (авто-выбор языка Telegram)
    locales/          ru.ts (источник) + en.ts
    cities.ts         гео-модель (РФ + ОАЭ) — легко масштабируется
    profiles.ts       демо-анкеты (ЗАГЛУШКИ — заменяются данными владельца)
    site.ts           бренд, контакты, локали (owner-editable)
bot/                  Telegram-бот (grammY): /start открывает Mini App, приём заявок
```

## Данные и честность контента

Анкеты в `src/lib/profiles.ts` — **демонстрационные заглушки** (нейтральные имена,
без реальных фото, обобщённые описания). Реальные фото, тексты, контакты, цены,
отзывы и факты о компании предоставляет владелец. Сайт не содержит выдуманных
цифр, наград, отзывов или партнёрств. Цены не публикуются — «по запросу».

Контакты в `src/lib/site.ts` (`CONTACTS`) по умолчанию пустые → интерфейс честно
показывает «предоставляется по запросу». Заполните значения, чтобы активировать
кнопки. Домен для будущего веб-размещения — `VITE_SITE_URL`.

## Запуск

```bash
bun install
bun run dev          # локальная разработка (вне Telegram работает с фолбэками)
bun run build        # прод-сборка
```

Развёртывание Mini App — на HTTPS (например, Cloudflare, конфиг в `wrangler.jsonc`).
URL сборки указывается боту как `WEBAPP_URL`.

## Бот

Бот (grammY) запускается тем же Railway-сервисом, что и веб: `src/server.ts`
(Nitro node-server entry) вызывает `startBot()` на старте процесса. Используется
**long polling** (getUpdates), поэтому вебхук для токена должен быть снят — при
старте бот сам вызывает `deleteWebhook({ drop_pending_updates: true })`.

Заявки отправляются на сервер (`submitInquiry`) и работают одинаково с сайта и
из Mini App, как бы её ни открыли (кнопка `/start`, inline-кнопка, кнопка меню,
прямая ссылка). Сервер сохраняет заявку в БД и присылает её всем `ADMIN_IDS`.
Если доставить заявку некуда (нет ни БД, ни `BOT_TOKEN` + `ADMIN_IDS`), форма
честно показывает ошибку, а не ложное «отправлено». `WebApp.sendData` остаётся
запасным путём, когда сервер недоступен.

**`ADMIN_IDS` обязателен.** Если он пуст, админом не считается никто: команды
управления отключены, заявки только сохраняются в БД.

## Проверки

```bash
bun run typecheck   # TypeScript
bun run lint        # ESLint + Prettier
bun run test        # unit-тесты (vitest)
```

CI (`.github/workflows/ci.yml`) запускает их, сборку и smoke-тест на каждый PR.

### Проверка в логах Railway (бот запустился)

После деплоя в Deploy Logs должны по очереди появиться строки:

```
[boot] server entry evaluated — initializing Telegram bot…
[bot] webhook cleared — starting long polling…
[bot] @<username> started (long polling).
```

Если третьей строки нет, ищите причину в логах:

- `[bot] BOT_TOKEN not set — bot disabled.` — не задан `BOT_TOKEN`.
- `[bot] FAILED to start long polling: …` — стартовая ошибка (показана целиком).
- `[bot] API error (409) …` / `409 Conflict` — токен уже кто-то опрашивает:
  **запустите ровно ОДНУ реплику** (Railway → Settings → Replicas = 1) и
  убедитесь, что для токена не задан вебхук и не запущен второй процесс
  (локальный dev с тем же `BOT_TOKEN`).

Бот не роняет HTTP-сервер: любые ошибки старта логируются с префиксом `[bot]`,
а сайт продолжает отвечать.

### Проверка с телефона: `/healthz`

Откройте в браузере телефона `https://<ваш-домен>/healthz` (домен Railway или
собственный). Ответ — JSON без секретов (`BOT_TOKEN`/`DATABASE_URL` туда не
попадают, а в тексте ошибки они маскируются):

```json
{
  "ok": true,
  "web": true,
  "bot": {
    "enabled": true,
    "started": true,
    "polling": true,
    "username": "<bot_username>",
    "startedAt": "<ISO-время>",
    "pollingSince": "<ISO-время>",
    "dbAvailable": true,
    "lastError": null
  }
}
```

Как читать:

- страница не открывается — не работает сам веб-сервис (смотрите Railway);
- `enabled: false` — не задан `BOT_TOKEN`;
- `started: true`, `polling: false` + `lastError` — старт long polling упал
  (чаще всего 409: вторая реплика или вебхук, см. выше);
- `polling: true` — бот принимает сообщения; `dbAvailable` — задан ли `DATABASE_URL`.

Если бот в этом процессе ещё не запускался, запрос к `/healthz` сам вызывает
`startBot()` (идемпотентно — второй поллер не создаётся).

То же самое (плюс число анкет в БД) показывает команда бота **`/status`** —
только для администраторов из `ADMIN_IDS`. Остальным пользователям на `/help` и
обычный текст бот вежливо отвечает подсказкой отправить `/start`.

См. также [`bot/README.md`](bot/README.md).
