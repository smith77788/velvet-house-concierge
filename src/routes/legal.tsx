import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { useBackButton } from "@/lib/telegram";
import { localeFromSearch, seo } from "@/lib/site";
import { SEO_COPY } from "@/lib/locales/seo";

export const Route = createFileRoute("/legal")({
  head: ({ match }) =>
    seo({ ...SEO_COPY.legal, path: "/legal", locale: localeFromSearch(match.search) }),
  component: LegalPage,
});

/** A dictionary key, or inline copy for sections not in the shared dictionary. */
type Text = DictKey | { ru: string; en: string };

const DOCS: { id: string; title: Text; lede: Text; items: Text[] }[] = [
  {
    id: "privacy",
    title: "legal.privacy",
    lede: "legal.privacy.lede",
    items: ["legal.privacy.1", "legal.privacy.2", "legal.privacy.3", "legal.privacy.4"],
  },
  {
    id: "terms",
    title: "legal.terms",
    lede: "legal.terms.lede",
    items: ["legal.terms.1", "legal.terms.2", "legal.terms.3", "legal.terms.4"],
  },
  {
    // Paid self-placement by models and agencies (src/bot/listings.ts).
    id: "placement",
    title: { ru: "Размещение анкет", en: "Profile placement" },
    lede: {
      ru: "Условия для моделей и агентств, которые размещают анкеты через бота.",
      en: "Terms for models and agencies placing profiles through the bot.",
    },
    items: [
      {
        ru: "Размещаются только совершеннолетние (18+). Возраст каждой модели подтверждается документом, который видит только модератор. Документ не сохраняется: после решения удаляется даже ссылка на него.",
        en: "Adults only (18+). Each model's age is confirmed with an ID seen only by the moderator. The ID is not stored; even the reference to it is deleted after the decision.",
      },
      {
        ru: "Каждая модель лично даёт согласие на публикацию со своего Telegram-аккаунта. Без её согласия анкета не публикуется, а при отказе удаляется вместе с фото.",
        en: "Each model personally consents to publication from her own Telegram account. Without consent the profile is not published; on refusal it is deleted with its photos.",
      },
      {
        ru: "Каждая анкета проходит модерацию. Запрещены откровенные фото и тексты, предложения интим-услуг, цены и контакты.",
        en: "Every profile is moderated. Explicit photos or texts, offers of intimate services, prices and contacts are not allowed.",
      },
      {
        ru: "Оплата в Telegram Stars вносится только после одобрения и только за показ анкеты в каталоге на выбранный срок. Это не оплата встреч или услуг. Возврат возможен по обращению в /paysupport.",
        en: "Payment in Telegram Stars is made only after approval and only for showing the profile in the catalogue for the chosen period. It is not payment for meetings or services. Refunds on request via /paysupport.",
      },
      {
        ru: "Любой посетитель может пожаловаться на анкету. Если сообщают, что модели нет 18 лет или она не давала согласия, анкета скрывается сразу до решения модератора.",
        en: "Any visitor can report a profile. If a report says the model is under 18 or did not consent, the profile is hidden at once until a moderator decides.",
      },
      {
        ru: "Модель или автор может в любой момент снять или удалить анкету командой /my в боте. Данные анкеты обрабатываются только для её публикации (152-ФЗ, GDPR) и удаляются по запросу.",
        en: "The model or the author can hide or delete the profile at any time with /my in the bot. Profile data is processed only for publication (152-FZ, GDPR) and deleted on request.",
      },
    ],
  },
];

function LegalPage() {
  const { t, locale } = useI18n();
  const tx = (x: Text) => (typeof x === "string" ? t(x) : x[locale === "ru" ? "ru" : "en"]);
  const nav = useNavigate();
  useBackButton(() => nav({ to: "/" }));

  return (
    <>
      <section className="container-page pt-8 md:pt-16 pb-10 md:pb-16">
        <SectionTitle
          as="h1"
          size="xl"
          eyebrow={t("legal.eyebrow")}
          title={t("legal.title")}
          rule={false}
        />
      </section>

      <section className="container-page grid md:grid-cols-12 gap-x-10 gap-y-10">
        {/* In-page index */}
        <nav aria-label={t("legal.title")} className="md:col-span-3">
          <ol className="md:sticky md:top-[calc(var(--topbar-h)+2rem)] border-t border-line">
            {DOCS.map((d, i) => (
              <li key={d.id} className="border-b border-line">
                <a
                  href={`#${d.id}`}
                  className="flex items-baseline gap-3 min-h-12 py-3 text-[0.9375rem] text-ink-2 hover:text-ink transition-colors"
                >
                  <span className="meta text-ink-muted">{String(i + 1).padStart(2, "0")}</span>
                  {tx(d.title)}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="md:col-span-9 lg:col-span-7 space-y-16">
          <p className="text-[13px] leading-relaxed text-ink-2 bg-paper-2 px-5 py-4 border-s-2 border-brand/70">
            {t("legal.placeholder")}
          </p>

          {DOCS.map((d, i) => (
            <article key={d.id} id={d.id} className="scroll-mt-24">
              <p className="meta text-ink-muted">{String(i + 1).padStart(2, "0")}</p>
              <h2 className="mt-4 display-md text-ink">{tx(d.title)}</h2>
              <p className="mt-3 text-[1rem] text-ink-muted">{tx(d.lede)}</p>
              <ul className="mt-8 border-t border-line">
                {d.items.map((k, j) => (
                  <li
                    key={j}
                    className="py-4 border-b border-line text-[1rem] leading-[1.7] text-ink-2"
                  >
                    {tx(k)}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <MoreLinks />
    </>
  );
}
