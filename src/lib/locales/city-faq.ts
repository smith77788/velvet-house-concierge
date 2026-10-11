import type { City } from "../cities";
import type { LocaleCode } from "../site";

// Short city FAQ for the city landing pages (shown on the page and sent to
// search engines as FAQPage data). Answers describe how the service works;
// no invented prices, counts or claims. Wording stays non-explicit.

export type QA = { q: string; a: string };

export function cityFaq(c: City, locale: LocaleCode): QA[] {
  if (locale === "ru") {
    const inCity = c.ruIn;
    return [
      {
        q: `Как заказать сопровождение ${inCity}?`,
        a: `Выберите анкету ${inCity} или оставьте частный запрос. Консьерж уточнит дату, формат и детали и свяжется с вами по удобному каналу. Регистрация не нужна.`,
      },
      {
        q: `Можно ли пригласить спутницу из другого города?`,
        a: `Да. Анкеты с отметкой о поездках доступны и ${inCity}: поездку и логистику консьерж согласует заранее.`,
      },
      {
        q: `Как узнать стоимость?`,
        a: `Условия зависят от формата, длительности и даты. Консьерж сообщает их лично после уточнения деталей. Сам запрос бесплатный и ни к чему не обязывает.`,
      },
      {
        q: `Насколько это конфиденциально?`,
        a: `Мы запрашиваем минимум данных, передаём их по защищённому каналу и используем только для обработки запроса. Сервис только для совершеннолетних (18+).`,
      },
    ];
  }
  if (locale === "ar") {
    const inCity = `في ${c.ar}`;
    return [
      {
        q: `كيف أطلب خدمة المرافقة ${inCity}؟`,
        a: `اختر ملفًا ${inCity} أو أرسل طلبًا خاصًا. سيحدد الكونسيرج التاريخ والشكل والتفاصيل ويتواصل معك عبر القناة التي تناسبك. لا حاجة إلى التسجيل.`,
      },
      {
        q: "هل يمكن دعوة مرافقة من مدينة أخرى؟",
        a: `نعم. الملفات المتاحة للسفر يمكن ترتيبها ${inCity} أيضًا، ويتفق الكونسيرج على السفر والتنقلات مسبقًا.`,
      },
      {
        q: "كيف أعرف السعر؟",
        a: "تعتمد الشروط على شكل الخدمة ومدتها وتاريخها. يوضحها الكونسيرج شخصيًا بعد تحديد التفاصيل. الطلب نفسه مجاني ولا يُلزمك بشيء.",
      },
      {
        q: "ما مدى سرية الخدمة؟",
        a: "نطلب الحد الأدنى من البيانات، ونرسلها عبر قناة آمنة، ونستخدمها فقط لمعالجة الطلب. الخدمة للبالغين فقط (‎18+‎).",
      },
    ];
  }
  const inCity = `in ${c.en}`;
  return [
    {
      q: `How do I arrange companionship ${inCity}?`,
      a: `Choose a profile ${inCity} or send a private request. The concierge confirms the date, format and details and reaches you on the channel you prefer. No registration needed.`,
    },
    {
      q: "Can I invite a companion from another city?",
      a: `Yes. Profiles marked as open to travel are available ${inCity} too; the concierge arranges the trip and logistics in advance.`,
    },
    {
      q: "How do I find out the price?",
      a: "Terms depend on the format, length and date. The concierge shares them personally once the details are clear. The request itself is free and non-binding.",
    },
    {
      q: "How discreet is it?",
      a: "We ask for minimal data, send it over a secure channel and use it only to handle your request. Adults only (18+).",
    },
  ];
}

/** Section heading for the city FAQ. */
export const CITY_FAQ_TITLE: Record<LocaleCode, string> = {
  ru: "Вопросы о сопровождении",
  en: "Questions about companionship",
  ar: "أسئلة حول خدمة المرافقة",
};
