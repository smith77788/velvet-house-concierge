import { createFileRoute } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { InquiryForm } from "@/components/site/InquiryForm";
import { MoreLinks } from "@/components/site/MoreLinks";
import { CONTACTS } from "@/lib/site";
import { useI18n } from "@/lib/i18n";
import { useSettings } from "@/lib/useCatalog";
import { telegramUrl, whatsappUrl } from "@/lib/site-content";
import { tg, haptic } from "@/lib/telegram";
import { seo } from "@/lib/site";

export const Route = createFileRoute("/contact")({
  head: () =>
    seo({
      title: "Контакты и частный запрос",
      description:
        "Оставьте частный запрос — консьерж RASPUTIN свяжется с вами по выбранному каналу. Регистрация не требуется, данные передаются по защищённому каналу.",
      path: "/contact",
    }),
  component: ContactPage,
});

function ContactPage() {
  const { t } = useI18n();
  const settings = useSettings();

  // Owner-editable settings (DB) take precedence over static config.
  const c = {
    telegram: settings?.telegram || CONTACTS.telegram,
    whatsapp: settings?.whatsapp || CONTACTS.whatsapp,
    email: settings?.email || CONTACTS.email,
    phone: settings?.phone || CONTACTS.phone,
    hours: settings?.hours || CONTACTS.hours,
    channel: settings?.channel ?? "",
  };

  const open = (url: string, telegram = false) => {
    haptic.tap();
    const w = tg();
    if (w) {
      if (telegram) w.openTelegramLink(url);
      else w.openLink(url);
    } else {
      window.open(url, "_blank");
    }
  };

  const channels = [
    { label: "Telegram", value: c.telegram, onClick: () => open(telegramUrl(c.telegram), true) },
    { label: "WhatsApp", value: c.whatsapp, onClick: () => open(whatsappUrl(c.whatsapp)) },
    { label: "Email", value: c.email, onClick: () => open(`mailto:${c.email}`) },
    { label: t("contact.phone"), value: c.phone, onClick: () => open(`tel:${c.phone}`) },
    {
      label: t("contact.channel"),
      value: c.channel.replace(/^https:\/\/t\.me\//, "@"),
      onClick: () => open(c.channel, true),
    },
    // Only channels the owner has filled in are shown.
  ].filter((ch) => ch.value.trim());
  const hours = c.hours.trim();

  return (
    <>
      <section className="container-page pt-8 md:pt-16 pb-12 md:pb-16">
        <SectionTitle
          as="h1"
          size="xl"
          eyebrow={t("contact.eyebrow")}
          title={t("contact.title")}
          rule={false}
        >
          {t("contact.lede")}
        </SectionTitle>
      </section>

      <section className="container-page grid lg:grid-cols-12 gap-x-16 gap-y-16">
        <div className="lg:col-span-7 lg:order-2">
          <InquiryForm />
        </div>

        {(channels.length > 0 || hours) && (
          <aside className="lg:col-span-5 lg:order-1" aria-label={t("contact.channels")}>
            {channels.length > 0 && (
              <>
                <h2
                  id="channels-title"
                  className="flex items-center gap-3 meta text-ink-muted mb-2"
                >
                  {t("contact.channels")}
                  <span className="h-px flex-1 bg-line" aria-hidden="true" />
                </h2>
                <ul>
                  {channels.map((ch) => (
                    <li key={ch.label} className="border-b border-line">
                      <button
                        type="button"
                        onClick={ch.onClick}
                        className="group w-full flex items-center justify-between gap-4 min-h-16 py-4 text-start"
                      >
                        <span className="min-w-0">
                          <span className="block serif text-[1.375rem] leading-tight text-ink">
                            {ch.label}
                          </span>
                          <span className="mt-1 block text-[13px] text-ink-muted truncate">
                            {ch.value}
                          </span>
                        </span>
                        <ArrowUpRight
                          className="w-5 h-5 shrink-0 text-ink-muted group-hover:text-ink transition-colors rtl:-scale-x-100"
                          strokeWidth={1.25}
                          aria-hidden="true"
                        />
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {hours && (
              <dl className="mt-8 flex items-baseline justify-between gap-6">
                <dt className="meta text-ink-muted">{t("contact.hours")}</dt>
                <dd className="text-[0.9375rem] text-ink tabular-nums">{hours}</dd>
              </dl>
            )}
          </aside>
        )}
      </section>

      <MoreLinks />
    </>
  );
}
