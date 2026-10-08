import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { getProfile } from "@/lib/profiles";
import { useCatalog } from "@/lib/useCatalog";
import { InquiryForm } from "@/components/site/InquiryForm";
import { useI18n } from "@/lib/i18n";
import { useBackButton } from "@/lib/telegram";
import { seo } from "@/lib/site";

export const Route = createFileRoute("/book/$profileId")({
  head: ({ params }) =>
    seo({
      title: "Частное приглашение",
      description: "Оформление частного запроса. Консьерж свяжется с вами по выбранному каналу.",
      path: `/book/${params.profileId}`,
      noindex: true,
    }),
  component: BookPage,
});

function BookPage() {
  const { profileId } = Route.useParams();
  const nav = useNavigate();
  const { t } = useI18n();
  const { profiles } = useCatalog();
  const profile = getProfile(profiles, profileId);

  useBackButton(() => nav({ to: "/profiles/$id", params: { id: profileId } }));

  return (
    <section className="pt-6 pb-10">
      <div className="container-luxe">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
        >
          <div className="text-[10px] uppercase tracking-[0.35em] text-gold mb-3">
            — {t("inquiry.step")}
          </div>
          <h1 className="serif text-3xl md:text-4xl text-ivory">
            {t("inquiry.title")}
            {profile ? `: ${profile.name}` : ""}
          </h1>
          <p className="mt-3 text-sm text-ivory/65">{t("inquiry.lede")}</p>
        </motion.div>

        <div className="mt-8">
          <InquiryForm profileId={profileId} profileName={profile?.name} />
        </div>
      </div>
    </section>
  );
}
