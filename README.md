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

См. [`bot/README.md`](bot/README.md). Важно: Mini App нужно открывать из
**reply-keyboard кнопки** `/start` — только так работает отправка заявок
(`WebApp.sendData`). Вне этого контекста приложение показывает подтверждение
внутри себя (graceful fallback).
