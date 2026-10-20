import type { Localized } from "../site";

// Page titles and meta descriptions (search results and share previews) in
// every language. Kept apart from the UI dictionaries so the `head()` of each
// route can read them on the server. Wording stays factual and non-explicit.

type PageSeo = { title: Localized; description: Localized };

export const SEO_COPY = {
  home: {
    title: {
      ru: "TRUMP CURVES — частное международное агентство сопровождения",
      en: "TRUMP CURVES — private international companionship agency",
      ar: "TRUMP CURVES — وكالة دولية خاصة لخدمات المرافقة",
    },
    description: {
      ru: "Премиальное светское сопровождение и lifestyle-консьерж для приёмов, деловых и культурных событий, поездок. Москва, Санкт-Петербург, города России, Дубай и Абу-Даби.",
      en: "Premium social companionship and lifestyle concierge for receptions, business events and travel. Moscow, Saint Petersburg, other Russian cities, Dubai, Abu Dhabi.",
      ar: "مرافقة اجتماعية راقية وخدمة كونسيرج لأسلوب الحياة للحفلات والفعاليات التجارية والثقافية والسفر. موسكو وسانت بطرسبرغ ومدن روسية أخرى ودبي وأبوظبي.",
    },
  },
  profiles: {
    title: { ru: "Каталог анкет", en: "Profiles", ar: "الملفات الشخصية" },
    description: {
      ru: "Актуальные анкеты сопровождения TRUMP CURVES. Поиск и фильтры по городу, языку и статусу — подберите вариант под ваш повод и формат встречи.",
      en: "Current TRUMP CURVES companion profiles. Search and filter by city, language and availability to find the right match for your occasion.",
      ar: "ملفات المرافقات الحالية لدى TRUMP CURVES. ابحث وصفِّ حسب المدينة واللغة والتوفر لتختار ما يناسب مناسبتك.",
    },
  },
  cities: {
    title: { ru: "Города присутствия", en: "Cities", ar: "المدن" },
    description: {
      ru: "География TRUMP CURVES: Москва, Санкт-Петербург, Сочи, Екатеринбург, Казань, Новосибирск, Дубай и Абу-Даби. Выберите город, чтобы узнать формат сопровождения.",
      en: "TRUMP CURVES cities: Moscow, Saint Petersburg, Sochi, Ekaterinburg, Kazan, Novosibirsk, Dubai and Abu Dhabi. Choose a city to see how it works there.",
      ar: "أين تعمل TRUMP CURVES: موسكو وسانت بطرسبرغ وسوتشي ويكاترينبورغ وقازان ونوفوسيبيرسك ودبي وأبوظبي. اختر مدينة لتتعرف على طريقة تنظيم المرافقة فيها.",
    },
  },
  services: {
    title: {
      ru: "Услуги и форматы сопровождения",
      en: "Services and companionship formats",
      ar: "الخدمات وأشكال المرافقة",
    },
    description: {
      ru: "Светское и деловое сопровождение, поездки, частные приёмы и lifestyle-консьерж. Форматы описывают возможные сценарии; условия согласовываются индивидуально.",
      en: "Social and business companionship, travel, private receptions and lifestyle concierge. Formats describe possible scenarios; terms are agreed individually.",
      ar: "مرافقة اجتماعية ومرافقة لرجال الأعمال، والسفر، والحفلات الخاصة، وخدمة كونسيرج لأسلوب الحياة. تصف الأشكال سيناريوهات ممكنة، ويتم الاتفاق على الشروط بشكل فردي.",
    },
  },
  premium: {
    title: { ru: "Закрытый каталог", en: "Private catalogue", ar: "الكتالوج الخاص" },
    description: {
      ru: "ТОП-модели, медийные личности и блогеры, которых нет в открытом каталоге TRUMP CURVES. Доступ к одному городу или ко всем, оплата за минуту. 18+.",
      en: "Top models, public figures and bloggers not shown in the open TRUMP CURVES catalogue. Access to one city or all of them, paid in a minute. 18+.",
      ar: "عارضات بارزات وشخصيات عامة ومدوّنات غير موجودات في كتالوج TRUMP CURVES المفتوح. وصول إلى مدينة واحدة أو إلى كل المدن، والدفع خلال دقيقة. ‎18+‎.",
    },
  },
  privileges: {
    title: { ru: "Привилегии гостей", en: "Guest privileges", ar: "امتيازات الضيوف" },
    description: {
      ru: "Статусы Silver, Gold и Black для постоянных гостей TRUMP CURVES: приоритет, личный менеджер и особые условия. Статус растёт с каждым запросом и рекомендацией.",
      en: "Silver, Gold and Black statuses for TRUMP CURVES regulars: priority, a dedicated manager and special terms. Status grows with every request and referral.",
      ar: "مستويات Silver وGold وBlack لضيوف TRUMP CURVES الدائمين: أولوية ومدير مخصص وشروط خاصة. يرتفع مستواك مع كل طلب وتوصية.",
    },
  },
  about: {
    title: { ru: "О компании", en: "About", ar: "من نحن" },
    description: {
      ru: "TRUMP CURVES — частное агентство премиального сопровождения и lifestyle-консьержа. Приватность, вкус и надёжная организация на каждом этапе.",
      en: "TRUMP CURVES is a private agency for premium companionship and lifestyle concierge. Discretion, taste and reliable arrangements at every step.",
      ar: "TRUMP CURVES وكالة خاصة للمرافقة الراقية وخدمة كونسيرج لأسلوب الحياة. خصوصية وذوق رفيع وتنظيم موثوق في كل مرحلة.",
    },
  },
  faq: {
    title: { ru: "Частые вопросы", en: "FAQ", ar: "الأسئلة الشائعة" },
    description: {
      ru: "Как оставить запрос, приватность, города присутствия, стоимость и условия использования сервиса TRUMP CURVES — ответы на частые вопросы.",
      en: "How to send a request, privacy, cities, pricing and terms of use of TRUMP CURVES — answers to common questions.",
      ar: "كيفية إرسال طلب، والخصوصية، والمدن، والأسعار، وشروط استخدام خدمة TRUMP CURVES — إجابات عن الأسئلة الشائعة.",
    },
  },
  contact: {
    title: {
      ru: "Контакты и частный запрос",
      en: "Contact and private request",
      ar: "التواصل والطلب الخاص",
    },
    description: {
      ru: "Оставьте частный запрос — консьерж TRUMP CURVES свяжется с вами по выбранному каналу. Регистрация не требуется, данные передаются по защищённому каналу.",
      en: "Send a private request and a TRUMP CURVES concierge will reach you through the channel you choose. No registration needed; data is sent over a secure channel.",
      ar: "أرسل طلبًا خاصًا وسيتواصل معك كونسيرج TRUMP CURVES عبر القناة التي تختارها. لا حاجة للتسجيل، وتُرسل البيانات عبر قناة آمنة.",
    },
  },
  legal: {
    title: { ru: "Правовая информация", en: "Legal", ar: "المعلومات القانونية" },
    description: {
      ru: "Политика конфиденциальности и условия использования сервиса TRUMP CURVES. Сервис доступен только совершеннолетним (18+).",
      en: "Privacy policy and terms of use of TRUMP CURVES. The service is for adults only (18+).",
      ar: "سياسة الخصوصية وشروط استخدام خدمة TRUMP CURVES. الخدمة متاحة للبالغين فقط (‎18+‎).",
    },
  },
  profile: {
    title: { ru: "Анкета сопровождения", en: "Companion profile", ar: "ملف المرافقة" },
    description: {
      ru: "TRUMP CURVES: стоимость — по бесплатному запросу у консьержа. Только 18+.",
      en: "TRUMP CURVES: rates on a free request to the concierge. Adults only (18+).",
      ar: "TRUMP CURVES: الأسعار عند طلب مجاني من الكونسيرج. للبالغين فقط (‎18+‎).",
    },
  },
  book: {
    title: { ru: "Частное приглашение", en: "Private invitation", ar: "دعوة خاصة" },
    description: {
      ru: "Оформление частного запроса. Консьерж свяжется с вами по выбранному каналу.",
      en: "Arrange a private request. The concierge will reach you through the channel you choose.",
      ar: "تقديم طلب خاص. سيتواصل معك الكونسيرج عبر القناة التي تختارها.",
    },
  },
} satisfies Record<string, PageSeo>;

/** "Companionship in <city>" — the city page title in each language. */
export const CITY_TITLE = {
  ru: (cityIn: string) => `Сопровождение ${cityIn}`,
  en: (city: string) => `Companionship in ${city}`,
  ar: (city: string) => `خدمة المرافقة في ${city}`,
};

/** Breadcrumb labels used in structured data. */
export const CRUMB = {
  home: { ru: "Главная", en: "Home", ar: "الرئيسية" },
  cities: { ru: "Города", en: "Cities", ar: "المدن" },
  profiles: { ru: "Каталог", en: "Profiles", ar: "الملفات الشخصية" },
} satisfies Record<string, Localized>;

/** Tab titles of private, noindex pages (shown in the browser and in shared-link cards). */
export const PRIVATE_TITLE = {
  requestRoom: { ru: "Комната запроса", en: "Private request room", ar: "غرفة الطلب الخاصة" },
  quoteLock: { ru: "Фиксация цены", en: "Quote Lock", ar: "تثبيت السعر" },
  drop: { ru: "Частная подборка", en: "Private selection", ar: "مجموعة خاصة" },
  studio: { ru: "Кабинет модели", en: "Model cabinet", ar: "لوحة العارضة" },
  mansion: { ru: "Особняк", en: "The Mansion", ar: "القصر" },
} satisfies Record<string, Localized>;
