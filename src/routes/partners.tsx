import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { Reveal } from "@/components/site/Reveal";
import { useI18n } from "@/lib/i18n";
import { haptic, isTelegram, tg } from "@/lib/telegram";
import { BRAND, localeFromSearch, seo } from "@/lib/site";
import { fetchPlacementOffer } from "@/lib/listings.server";
import { useAppBack } from "@/lib/use-app-back";

// For models and partner agencies: what placement gives, how it works, what it
// costs and the rules. Everything happens in the bot (src/bot/listings.ts);
// this page explains it and opens the bot with ?start=join.

export const Route = createFileRoute("/partners")({
  head: ({ match }) =>
    seo({
      title: {
        ru: "Разместить анкету: моделям и агентствам",
        en: "Place a profile: for models and agencies",
        ar: "انشر ملفك: للعارضات والوكالات",
      },
      description: {
        ru: `Разместите анкету в каталоге ${BRAND.name}: сайт, Telegram-приложение и канал. Проверка модератором, оплата в Telegram Stars только после одобрения. 18+.`,
        en: `Place a profile in the ${BRAND.name} catalogue: website, Telegram app and channel. Moderated, paid in Telegram Stars only after approval. 18+.`,
        ar: `انشر ملفك في كتالوج ${BRAND.name}: الموقع وتطبيق تيليجرام والقناة. مراجعة من المشرف، والدفع بنجوم تيليجرام بعد الموافقة فقط. ‎18+‎`,
      },
      path: "/partners",
      locale: localeFromSearch(match.search),
    }),
  component: PartnersPage,
});

const COPY = {
  ru: {
    eyebrow: "Моделям и агентствам",
    title: `Ваша анкета в каталоге ${BRAND.name}`,
    lede: "Анкета появляется на сайте, в Telegram-приложении и в канале агентства. Клиенты пишут вам в анонимный чат прямо в боте или консьержу: вы получаете заявки, а не спам.",
    cta: "Разместить анкету в боте",
    ctaNote: "Заполнение занимает около 5 минут. Платить ничего не нужно, пока анкету не одобрят.",
    whyTitle: "Что вы получаете",
    why: [
      [
        "Три витрины сразу",
        "Сайт, приложение в Telegram и информационный канал. Анкета публикуется в канале автоматически.",
      ],
      [
        "Только проверенные анкеты",
        "Каждую анкету проверяет модератор. Клиенты доверяют каталогу, где нет подделок.",
      ],
      ["Место в топе", "Поднимите анкету на первые позиции каталога на 7 или 30 дней."],
      ["Полный контроль", "Изменить, снять или удалить анкету можно в любой момент командой /my."],
      [
        "Анонимный чат с клиентами",
        "Клиенты пишут вам прямо в боте. Они не видят ваш Telegram, вы не видите их. Любого собеседника можно заблокировать, а чат выключить.",
      ],
      [
        "Контакты под вашим контролем",
        "Telegram, телефон и WhatsApp указываются отдельно и не публикуются. Вы выбираете, кто их видит: только те, с кем вы сами поделитесь в чате, участники закрытого клуба или только агентство.",
      ],
    ],
    stepsTitle: "Как это работает",
    steps: [
      [
        "Заполните анкету",
        "Имя, возраст, город, языки, описание, фото и контакты для связи. Бот подскажет на каждом шаге.",
      ],
      [
        "Согласие и 18+",
        "Модель сама подтверждает согласие со своего Telegram и присылает фото документа. Документ видит только модератор, мы его не храним.",
      ],
      ["Модерация", "Модератор проверяет анкету и сообщает решение в боте."],
      [
        "Оплата и публикация",
        "После одобрения оплатите размещение звёздами Telegram, и анкета сразу появится в каталоге.",
      ],
    ],
    pricesTitle: "Стоимость",
    place: (d: number) => `Размещение на ${d} дней`,
    vip: (d: number) => `🔒 Закрытый каталог на ${d} дней`,
    top: (d: number) => `Место в топе на ${d} дней`,
    topNote:
      "Топ можно купить для опубликованной анкеты. Оплаченные дни добавляются к текущему сроку. Закрытый каталог — для тех, кто не хочет светиться в открытом: анкету видят только клиенты с платным доступом, её нет на сайте, в поиске и в канале.",
    rulesTitle: "Правила",
    rules: [
      "Только совершеннолетние (18+), возраст подтверждается документом.",
      "Каждая модель лично даёт согласие на публикацию. Агентство получает для неё отдельную ссылку.",
      "Только настоящие фото самой модели, без откровенных снимков.",
      "Спокойное описание без интим-услуг, цен и контактов: контакты указываются отдельным шагом и в тексте не публикуются.",
      "Оплачивается только показ анкеты, а не встречи или услуги.",
      "Любой посетитель может пожаловаться на анкету. Анкеты без согласия или с моделью младше 18 сразу скрываются.",
    ],
    privacy:
      "Данные анкеты обрабатываются только для её публикации (152-ФЗ, GDPR) и удаляются по вашей просьбе.",
    noBot: "Бот временно недоступен, попробуйте позже.",
  },
  en: {
    eyebrow: "For models and agencies",
    title: `Your profile in the ${BRAND.name} catalogue`,
    lede: "Your profile appears on the website, in the Telegram app and in the agency channel. Clients message you in an anonymous chat right in the bot or write to the concierge: you get requests, not spam.",
    cta: "Place a profile in the bot",
    ctaNote: "It takes about 5 minutes. You pay nothing until the profile is approved.",
    whyTitle: "What you get",
    why: [
      [
        "Three showcases at once",
        "Website, Telegram app and the info channel. The profile is posted to the channel automatically.",
      ],
      [
        "Verified profiles only",
        "Every profile is checked by a moderator. Clients trust a catalogue without fakes.",
      ],
      ["A top spot", "Lift the profile to the first positions of the catalogue for 7 or 30 days."],
      ["Full control", "Edit, hide or delete the profile any time with /my."],
      [
        "Anonymous chat with clients",
        "Clients message you right in the bot. They do not see your Telegram and you do not see theirs. Block anyone or switch the chat off.",
      ],
      [
        "Contacts under your control",
        "Telegram, phone and WhatsApp are given separately and never published. You choose who sees them: only those you share them with in the chat, private club members, or only the agency.",
      ],
    ],
    stepsTitle: "How it works",
    steps: [
      [
        "Fill in the profile",
        "Name, age, city, languages, description, photos and contacts. The bot guides every step.",
      ],
      [
        "Consent and 18+",
        "The model confirms consent from her own Telegram and sends a photo of an ID. Only the moderator sees it; we do not keep it.",
      ],
      ["Moderation", "A moderator checks the profile and tells you the decision in the bot."],
      [
        "Payment and publication",
        "After approval pay for placement in Telegram Stars, and the profile goes live at once.",
      ],
    ],
    pricesTitle: "Pricing",
    place: (d: number) => `Placement for ${d} days`,
    vip: (d: number) => `🔒 Private catalogue for ${d} days`,
    top: (d: number) => `Top spot for ${d} days`,
    topNote:
      "A top spot is available for a published profile. Paid days add up to the current period. The private catalogue is for those who prefer not to appear in the open one: only clients with paid access see the profile, and it is not on the website, in search or in the channel.",
    rulesTitle: "Rules",
    rules: [
      "Adults only (18+), age is confirmed with an ID.",
      "Every model personally consents to publication. An agency gets a separate link for her.",
      "Only real photos of the model herself, nothing explicit.",
      "A calm description without intimate services, prices or contacts: contacts are given in a separate step and never published in the text.",
      "You pay only for showing the profile, never for meetings or services.",
      "Any visitor can report a profile. Profiles without consent or with a model under 18 are hidden at once.",
    ],
    privacy:
      "Profile data is processed only to publish it (152-FZ, GDPR) and deleted on your request.",
    noBot: "The bot is temporarily unavailable, please try later.",
  },
  ar: {
    eyebrow: "للعارضات والوكالات",
    title: `ملفك في كتالوج ${BRAND.name}`,
    lede: "يظهر ملفك على الموقع وفي تطبيق Telegram وفي قناة الوكالة. يراسلك العملاء في محادثة مجهولة داخل البوت أو عبر الكونسيرج، فتصلك طلبات حقيقية لا رسائل مزعجة.",
    cta: "انشر ملفك عبر البوت",
    ctaNote: "يستغرق الأمر نحو 5 دقائق. لا تدفع شيئًا قبل الموافقة على الملف.",
    whyTitle: "ما الذي تحصل عليه",
    why: [
      [
        "ثلاث واجهات معًا",
        "الموقع وتطبيق Telegram والقناة الإخبارية. يُنشر الملف في القناة تلقائيًا.",
      ],
      ["ملفات موثّقة فقط", "يراجع المشرف كل ملف. يثق العملاء بكتالوج خالٍ من الملفات المزيّفة."],
      ["مكان في الصدارة", "ارفع ملفك إلى أولى مراتب الكتالوج لمدة 7 أو 30 يومًا."],
      ["تحكّم كامل", "عدّل الملف أو أخفِه أو احذفه في أي وقت عبر الأمر ‎/my‎."],
      [
        "محادثة مجهولة مع العملاء",
        "يراسلك العملاء مباشرة في البوت. لا يرون حسابك في Telegram ولا ترى حساباتهم. يمكنك حظر أي محاور أو إيقاف المحادثة.",
      ],
      [
        "جهات اتصالك تحت سيطرتك",
        "تُضاف جهات الاتصال (Telegram والهاتف وWhatsApp) بشكل منفصل ولا تُنشر. أنت تختار من يراها: من تشاركها معهم في المحادثة، أو أعضاء النادي الخاص، أو الوكالة فقط.",
      ],
    ],
    stepsTitle: "كيف يعمل",
    steps: [
      [
        "املأ الملف",
        "الاسم والعمر والمدينة واللغات والوصف والصور وجهات الاتصال. يرشدك البوت في كل خطوة.",
      ],
      [
        "الموافقة و‎18+‎",
        "تؤكد العارضة موافقتها من حسابها في Telegram وترسل صورة لوثيقة الهوية. لا يراها إلا المشرف، ولا نحتفظ بها.",
      ],
      ["المراجعة", "يراجع المشرف الملف ويبلغك بالقرار في البوت."],
      [
        "الدفع والنشر",
        "بعد الموافقة ادفع رسوم النشر بنجوم Telegram، فيظهر الملف في الكتالوج فورًا.",
      ],
    ],
    pricesTitle: "الأسعار",
    place: (d: number) => `النشر لمدة ${d} يومًا`,
    vip: (d: number) => `🔒 الكتالوج الخاص لمدة ${d} يومًا`,
    top: (d: number) => `الصدارة لمدة ${d} يومًا`,
    topNote: "تتوفر الصدارة للملفات المنشورة. تُضاف الأيام المدفوعة إلى المدة الحالية.",
    rulesTitle: "القواعد",
    rules: [
      "البالغون فقط (‎18+‎)، ويُثبت العمر بوثيقة هوية.",
      "تمنح كل عارضة موافقتها على النشر بنفسها. وتحصل الوكالة على رابط منفصل لها.",
      "صور حقيقية للعارضة نفسها فقط، ومن دون صور فاضحة.",
      "وصف هادئ من دون خدمات حميمة أو أسعار أو وسائل اتصال.",
      "الدفع مقابل عرض الملف فقط، لا مقابل اللقاءات أو الخدمات.",
      "يمكن لأي زائر الإبلاغ عن ملف. تُخفى فورًا الملفات التي تفتقر إلى الموافقة أو لعارضة دون 18 عامًا.",
    ],
    privacy:
      "تُعالج بيانات الملف لغرض نشره فقط (القانون الروسي 152-FZ واللائحة GDPR) وتُحذف بناءً على طلبك.",
    noBot: "البوت غير متاح مؤقتًا، يُرجى المحاولة لاحقًا.",
  },
} as const;

const pad = (n: number) => String(n).padStart(2, "0");

function PartnersPage() {
  const { locale } = useI18n();
  const c = COPY[locale];
  const nav = useNavigate();
  useAppBack(() => nav({ to: "/" }));
  const { data } = useQuery({
    queryKey: ["placement-offer"],
    queryFn: () => fetchPlacementOffer(),
    staleTime: 60_000,
  });

  const openBot = () => {
    haptic.tap();
    if (!data?.bot) {
      window.alert(c.noBot);
      return;
    }
    const url = `https://t.me/${data.bot}?start=join`;
    const w = tg();
    if (isTelegram() && w) w.openTelegramLink(url);
    else window.open(url, "_blank", "noopener");
  };

  const Cta = ({ className = "" }: { className?: string }) => (
    <div className={className}>
      <button type="button" onClick={openBot} className="btn-primary w-full sm:w-auto">
        {c.cta}
      </button>
      <p className="mt-3 text-[13px] leading-relaxed text-ink-muted max-w-md">{c.ctaNote}</p>
    </div>
  );

  return (
    <>
      <section className="container-page pt-8 md:pt-16 pb-14 md:pb-20">
        <p className="meta text-ink-muted animate-fade-up">{c.eyebrow}</p>
        <h1 className="mt-6 md:mt-8 display-xl text-ink max-w-5xl text-balance animate-fade-up delay-1">
          {c.title}
        </h1>
        <p className="mt-8 md:mt-10 max-w-2xl serif font-light text-[1.375rem] md:text-[1.75rem] leading-[1.35] text-ink text-pretty animate-fade-up delay-2">
          {c.lede}
        </p>
        <Cta className="mt-10 animate-fade-up delay-2" />
      </section>

      <section className="container-page">
        <SectionTitle index="01" title={c.whyTitle} />
        <ul className="mt-10 grid sm:grid-cols-2 gap-x-10 gap-y-10">
          {c.why.map(([title, desc], i) => (
            <Reveal as="li" key={title} delay={i * 0.06} className="border-t border-ink/80 pt-6">
              <h2 className="display-sm text-ink">{title}</h2>
              <p className="mt-3 text-[0.9375rem] leading-relaxed text-ink-2">{desc}</p>
            </Reveal>
          ))}
        </ul>
      </section>

      <section className="container-page mt-20 md:mt-28">
        <SectionTitle index="02" title={c.stepsTitle} />
        <ol className="mt-10 grid md:grid-cols-4 gap-x-8 gap-y-10">
          {c.steps.map(([title, desc], i) => (
            <Reveal as="li" key={title} delay={i * 0.06} className="border-t border-line pt-6">
              <span className="meta text-ink-muted">{pad(i + 1)}</span>
              <h3 className="mt-4 text-[1.0625rem] font-medium text-ink">{title}</h3>
              <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink-2">{desc}</p>
            </Reveal>
          ))}
        </ol>
      </section>

      <section className="container-page mt-20 md:mt-28">
        <SectionTitle index="03" title={c.pricesTitle} />
        <ul className="mt-10 grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {(data?.products ?? []).map((p) => (
            <li
              key={p.id}
              className={`rounded-2xl border p-6 ${p.kind === "top" ? "border-brand/60" : "border-line-strong"}`}
            >
              <p className="text-[0.9375rem] text-ink-2">
                {p.private ? c.vip(p.days) : p.kind === "place" ? c.place(p.days) : c.top(p.days)}
              </p>
              <p className="mt-3 serif text-[2.25rem] leading-none text-ink">
                {p.stars} <span aria-hidden="true">⭐</span>
              </p>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[13px] leading-relaxed text-ink-muted max-w-2xl">{c.topNote}</p>
      </section>

      <section className="container-page mt-20 md:mt-28">
        <SectionTitle index="04" title={c.rulesTitle} />
        <ul className="mt-8 max-w-3xl space-y-3">
          {c.rules.map((r) => (
            <li key={r} className="flex gap-3 text-[0.9375rem] leading-relaxed text-ink-2">
              <span aria-hidden="true" className="text-brand">
                ✦
              </span>
              <span>{r}</span>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-[13px] leading-relaxed text-ink-muted max-w-2xl">{c.privacy}</p>
        <Cta className="mt-10" />
      </section>

      <MoreLinks />
    </>
  );
}
