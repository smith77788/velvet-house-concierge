import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { InquiryForm } from "@/components/site/InquiryForm";
import { MoreLinks } from "@/components/site/MoreLinks";
import { PremiumAccessPromo } from "@/components/site/PremiumAccessPromo";
import { CONTACTS } from "@/lib/site";
import { useI18n } from "@/lib/i18n";
import { useSettings } from "@/lib/useCatalog";
import { telegramUrl, whatsappUrl } from "@/lib/site-content";
import { openExternal, haptic } from "@/lib/telegram";
import { localeFromSearch, seo } from "@/lib/site";
import { SEO_COPY } from "@/lib/locales/seo";
import { inHorizon, isDayKey, todayKey } from "@/lib/calendar";
import { getCity } from "@/lib/cities";
import { DEFAULT_PROFILE_SERVICES } from "@/lib/profile-services";
import { fetchServiceCatalog } from "@/lib/catalog.server";
import type { ConciergeBrief, ConciergeLeg } from "@/lib/concierge-brief";

/** A date and city can arrive from the catalogue ("everyone is booked that day"). */
type ContactSearch = {
  lang?: string;
  date?: string;
  city?: string;
  budget?: string;
  services?: string;
  route?: string;
};

function parseRoute(value: unknown): ConciergeLeg[] {
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .map((part) => {
      const [city, date] = part.split(":");
      return city && date && getCity(city) && isDayKey(date)
        ? { city: getCity(city)!.slug, date }
        : null;
    })
    .filter((leg): leg is ConciergeLeg => leg !== null)
    .slice(0, 6);
}

export const Route = createFileRoute("/contact")({
  validateSearch: (s: Record<string, unknown>): ContactSearch => ({
    ...(typeof s.lang === "string" ? { lang: s.lang } : {}),
    ...(typeof s.date === "string" && isDayKey(s.date) ? { date: s.date } : {}),
    ...(typeof s.city === "string" ? { city: s.city } : {}),
    ...(typeof s.budget === "string" ? { budget: s.budget.slice(0, 120) } : {}),
    ...(typeof s.services === "string" ? { services: s.services.slice(0, 500) } : {}),
    route: typeof s.route === "string" ? s.route.slice(0, 500) : undefined,
  }),
  head: ({ match }) =>
    seo({ ...SEO_COPY.contact, path: "/contact", locale: localeFromSearch(match.search) }),
  component: ContactPage,
});

function ContactPage() {
  const { t, locale } = useI18n();
  const settings = useSettings();
  const serviceCatalog = useQuery({
    queryKey: ["service-catalog"],
    queryFn: () => fetchServiceCatalog(),
    staleTime: 60_000,
  });
  const { date, city, budget, services, route } = Route.useSearch();
  const legs = parseRoute(route);
  const serviceLocale = locale === "ru" || locale === "ar" ? locale : "en";
  const serviceDefinitions = serviceCatalog.data ?? DEFAULT_PROFILE_SERVICES;
  const selectedServices = new Set((services ?? "").split(",").filter(Boolean));
  const serviceLabels = serviceDefinitions
    .filter((service) => selectedServices.has(service.slug))
    .map((service) => service.title[serviceLocale]);
  const initialNotes = serviceLabels.length
    ? `${locale === "ru" ? "Обязательные услуги" : locale === "ar" ? "الخدمات المطلوبة" : "Required services"}: ${serviceLabels.join(", ")}`
    : undefined;
  const initialBrief: ConciergeBrief | null =
    city || date || budget || selectedServices.size || legs.length
      ? {
          city: city || null,
          date: date || null,
          budget: budget || null,
          services: [...selectedServices],
          legs,
          locale: serviceLocale,
        }
      : null;

  // Owner-editable settings (DB) take precedence over static config.
  const c = {
    telegram: settings?.telegram || CONTACTS.telegram,
    whatsapp: settings?.whatsapp || CONTACTS.whatsapp,
    email: settings?.email || CONTACTS.email,
    phone: settings?.phone || CONTACTS.phone,
    hours: settings?.hours || CONTACTS.hours,
    channel: settings?.channel ?? "",
  };

  // openExternal: WebApp.openLink throws on mailto:/tel:, and in a plain
  // browser the SDK's openTelegramLink would navigate the site away.
  const open = (url: string) => {
    haptic.tap();
    openExternal(url);
  };

  const channels = [
    { label: "Telegram", value: c.telegram, onClick: () => open(telegramUrl(c.telegram)) },
    { label: "WhatsApp", value: c.whatsapp, onClick: () => open(whatsappUrl(c.whatsapp)) },
    { label: "Email", value: c.email, onClick: () => open(`mailto:${c.email}`) },
    { label: t("contact.phone"), value: c.phone, onClick: () => open(`tel:${c.phone}`) },
    {
      label: t("contact.channel"),
      value: c.channel.replace(/^https:\/\/t\.me\//, "@"),
      onClick: () => open(telegramUrl(c.channel)),
    },
    // Only channels the owner has filled in are shown.
  ].filter((ch) => ch.value.trim());
  const hours = c.hours.trim();

  return (
    <>
      <section className="container-page pt-6 md:pt-14 pb-6 md:pb-12">
        <SectionTitle
          as="h1"
          size="lg"
          eyebrow={t("contact.eyebrow")}
          title={t("contact.title")}
          rule={false}
        >
          {t("contact.lede")}
        </SectionTitle>
        <div className="mt-7 max-w-xl">
          <PremiumAccessPromo compact />
        </div>
      </section>

      <section className="container-page grid lg:grid-cols-12 gap-x-12 gap-y-10">
        <div className="lg:col-span-7 lg:order-2">
          <InquiryForm
            initialDate={date && inHorizon(date, todayKey()) ? date : undefined}
            citySlug={city}
            initialBudget={budget}
            initialNotes={initialNotes}
            initialBrief={initialBrief}
            serviceDefinitions={serviceDefinitions}
          />
        </div>

        {(channels.length > 0 || hours) && (
          <aside className="inq-aside lg:col-span-5 lg:order-1" aria-label={t("contact.channels")}>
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
