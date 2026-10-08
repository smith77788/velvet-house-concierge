import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { useI18n } from "@/lib/i18n";
import { useBackButton } from "@/lib/telegram";
import { seo } from "@/lib/site";

export const Route = createFileRoute("/legal")({
  head: () =>
    seo({
      title: "Правовая информация",
      description:
        "Политика конфиденциальности и условия использования сервиса Velvet House. Сервис доступен только совершеннолетним (18+).",
      path: "/legal",
    }),
  component: LegalPage,
});

function LegalPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  useBackButton(() => nav({ to: "/" }));

  return (
    <>
      <section className="pt-8 pb-4">
        <div className="container-luxe">
          <SectionTitle eyebrow={t("legal.eyebrow")} title={t("legal.title")} />
        </div>
      </section>

      <section className="pb-8">
        <div className="container-luxe space-y-8">
          <div className="rounded-sm border border-gold/20 bg-gold/5 p-4">
            <p className="text-[12px] leading-relaxed text-ivory/70">{t("legal.placeholder")}</p>
          </div>

          <article>
            <h2 className="serif text-2xl text-ivory">{t("legal.privacy")}</h2>
            <p className="mt-1 text-sm text-ivory/55">{t("legal.privacy.lede")}</p>
            <ul className="mt-4 space-y-2 text-sm text-ivory/70 leading-relaxed list-disc pl-5">
              <li>Мы запрашиваем только данные, необходимые для обработки запроса.</li>
              <li>Данные передаются по защищённым каналам и не публикуются.</li>
              <li>Вы можете запросить удаление своих данных в любой момент.</li>
              <li>Cookies используются только для работы приложения.</li>
            </ul>
          </article>

          <article>
            <h2 className="serif text-2xl text-ivory">{t("legal.terms")}</h2>
            <p className="mt-1 text-sm text-ivory/55">{t("legal.terms.lede")}</p>
            <ul className="mt-4 space-y-2 text-sm text-ivory/70 leading-relaxed list-disc pl-5">
              <li>Сервис предназначен только для совершеннолетних (18+).</li>
              <li>Приложение предоставляет информацию и приём запросов на сопровождение.</li>
              <li>Условия и стоимость согласовываются индивидуально.</li>
              <li>Итоговая редакция документов и реквизиты предоставляются владельцем.</li>
            </ul>
          </article>
        </div>
      </section>

      <MoreLinks />
    </>
  );
}
