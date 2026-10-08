import { createFileRoute } from "@tanstack/react-router";
import { Send, MessageCircle, Mail, Phone, Clock } from "lucide-react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { InquiryForm } from "@/components/site/InquiryForm";
import { MoreLinks } from "@/components/site/MoreLinks";
import { CONTACTS } from "@/lib/site";
import { useI18n } from "@/lib/i18n";
import { useSettings } from "@/lib/useCatalog";
import { tg, haptic } from "@/lib/telegram";
import { seo } from "@/lib/site";

export const Route = createFileRoute("/contact")({
  head: () =>
    seo({
      title: "Контакты и частный запрос",
      description:
        "Оставьте частный запрос — консьерж Velvet House свяжется с вами по выбранному каналу. Регистрация не требуется, данные передаются по защищённому каналу.",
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
    {
      icon: Send,
      label: "Telegram",
      value: c.telegram,
      onClick: () => open(c.telegram, true),
    },
    {
      icon: MessageCircle,
      label: "WhatsApp",
      value: c.whatsapp,
      onClick: () => open(c.whatsapp),
    },
    {
      icon: Mail,
      label: "Email",
      value: c.email,
      onClick: () => open(`mailto:${c.email}`),
    },
    {
      icon: Phone,
      label: t("form.method"),
      value: c.phone,
      onClick: () => open(`tel:${c.phone}`),
    },
  ];

  return (
    <>
      <section className="pt-8 pb-4">
        <div className="container-luxe">
          <SectionTitle eyebrow={t("contact.eyebrow")} title={t("contact.title")}>
            {t("contact.lede")}
          </SectionTitle>
        </div>
      </section>

      <section className="pb-8">
        <div className="container-luxe">
          <InquiryForm />

          <div className="mt-10">
            <div className="text-[10px] uppercase tracking-[0.25em] text-gold mb-4">
              {t("contact.channels")}
            </div>
            <div className="grid grid-cols-2 gap-3">
              {channels.map((c) => (
                <button
                  key={c.label}
                  onClick={c.value ? c.onClick : undefined}
                  disabled={!c.value}
                  className="flex items-center gap-3 p-3.5 gold-border text-left disabled:opacity-70 hover:border-gold transition-colors"
                >
                  <c.icon className="w-4 h-4 text-gold shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-xs text-ivory">{c.label}</span>
                    <span className="block text-[11px] text-ivory/50 truncate">
                      {c.value || t("contact.onRequest")}
                    </span>
                  </span>
                </button>
              ))}
            </div>
            <p className="mt-4 inline-flex items-center gap-2 text-[11px] text-ivory/50">
              <Clock className="w-3.5 h-3.5 text-gold" /> {t("contact.hours")}: {c.hours}
            </p>
          </div>
        </div>
      </section>

      <MoreLinks />
    </>
  );
}
