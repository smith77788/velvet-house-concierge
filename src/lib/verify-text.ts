// Texts of the "is this really us?" check (/verify, the bot's /check and the
// short anti-impostor note shown next to requests and payments).

type Role = "manager" | "bot" | "channel" | "site" | "phone" | "whatsapp" | "email" | "payment";

type VerifyText = {
  eyebrow: string;
  title: string;
  lede: string;
  label: string;
  /** Fits a 360px phone field; the intro above lists every kind of contact. */
  placeholder: string;
  check: string;
  checking: string;
  official: string;
  officialHint: string;
  unknown: string;
  unknownHint: string;
  modelNote: string;
  invalid: string;
  rateLimited: string;
  error: string;
  roles: Record<Role, string>;
  rulesTitle: string;
  rules: string[];
  report: string;
  /** One line under a request or a payment: "Write only to verified accounts". */
  shield: string;
  shieldLink: string;
};

export const VERIFY_TEXT: Record<string, VerifyText> = {
  ru: {
    eyebrow: "Безопасность",
    title: "Проверьте, что это действительно мы",
    lede: "Мошенники иногда пишут от имени известных агентств: похожий никнейм, копия сайта, «залог» на карту. Вставьте аккаунт, номер, ссылку или реквизиты — проверка займёт секунду и ни к чему не обязывает.",
    label: "Что проверить",
    placeholder: "@username, телефон, карта…",
    check: "Проверить",
    checking: "Проверяем…",
    official: "Да, это Trump Curves",
    officialHint: "Это наш официальный контакт. Можно продолжать общение.",
    unknown: "Это не наш контакт",
    unknownHint:
      "Его нет среди официальных контактов Trump Curves. Не переводите деньги и не отправляйте личные данные. Перешлите переписку нашему консьержу — мы проверим и предупредим других клиентов.",
    modelNote:
      "Личные контакты моделей мы не подтверждаем: модель отправляет их сама в анонимном чате бота. Если контакт пришёл не оттуда — будьте осторожны.",
    invalid:
      "Не распознали. Вставьте @username, ссылку t.me, телефон, адрес сайта, номер карты или кошелька.",
    rateLimited: "Слишком много проверок подряд. Попробуйте через несколько минут.",
    error: "Не удалось проверить. Проверьте соединение и попробуйте ещё раз.",
    roles: {
      manager: "консьерж агентства",
      bot: "официальный бот",
      channel: "официальный канал",
      site: "официальный сайт",
      phone: "телефон агентства",
      whatsapp: "WhatsApp агентства",
      email: "почта агентства",
      payment: "реквизиты для оплаты доступа",
    },
    rulesTitle: "Как мы работаем",
    rules: [
      "Мы пишем только с контактов, которые проходят эту проверку.",
      "Реквизиты для оплаты доступа присылает наш бот. Любые реквизиты «от нашего имени» сначала проверьте здесь.",
      "Если вас торопят перевести «залог», «за такси» или «бронь» — остановитесь и проверьте получателя.",
      "Мы никогда не просим коды из SMS, пароли и доступ к вашему Telegram.",
      "Сомневаетесь — напишите консьержу через сайт или бот: подтвердим лично.",
    ],
    report: "Сообщить о мошеннике",
    shield: "Мы пишем только с проверенных контактов.",
    shieldLink: "Проверить контакт",
  },
  en: {
    eyebrow: "Security",
    title: "Check that it is really us",
    lede: "Impostors sometimes write in the name of well-known agencies: a look-alike username, a copy of the site, a “deposit” to a card. Paste the account, number, link or payment details — the check takes a second and commits you to nothing.",
    label: "What to check",
    placeholder: "@username, phone, card…",
    check: "Check",
    checking: "Checking…",
    official: "Yes, this is Trump Curves",
    officialHint: "This is our official contact. You can carry on.",
    unknown: "This is not our contact",
    unknownHint:
      "It is not among Trump Curves' official contacts. Do not send money or personal data. Forward the conversation to our concierge — we will check it and warn other clients.",
    modelNote:
      "We do not confirm models' personal contacts: models share them only in the bot's anonymous chat. If the contact came from anywhere else, be careful.",
    invalid:
      "Not recognised. Paste a @username, a t.me link, a phone, a site address, a card or wallet number.",
    rateLimited: "Too many checks in a row. Please try again in a few minutes.",
    error: "Could not check. Check your connection and try again.",
    roles: {
      manager: "agency concierge",
      bot: "official bot",
      channel: "official channel",
      site: "official site",
      phone: "agency phone",
      whatsapp: "agency WhatsApp",
      email: "agency email",
      payment: "payment details for access",
    },
    rulesTitle: "How we work",
    rules: [
      "We only write from contacts that pass this check.",
      "Payment details for access are sent by our bot. Check any details “from us” here first.",
      "If you are rushed to pay a “deposit”, “for the taxi” or “to hold the booking”, stop and check the recipient.",
      "We never ask for SMS codes, passwords or access to your Telegram.",
      "In doubt? Write to the concierge through the site or the bot and we will confirm in person.",
    ],
    report: "Report an impostor",
    shield: "We only write from verified contacts.",
    shieldLink: "Check a contact",
  },
  ar: {
    eyebrow: "الأمان",
    title: "تحقق من أننا نحن فعلاً",
    lede: "يكتب المحتالون أحياناً باسم وكالات معروفة: اسم مستخدم مشابه، نسخة من الموقع، «عربون» إلى بطاقة. الصق الحساب أو الرقم أو الرابط أو بيانات الدفع — يستغرق التحقق ثانية ولا يلزمك بشيء.",
    label: "ما الذي تريد التحقق منه",
    placeholder: "@username أو هاتف أو بطاقة…",
    check: "تحقق",
    checking: "جارٍ التحقق…",
    official: "نعم، هذه Trump Curves",
    officialHint: "هذه جهة اتصال رسمية لنا. يمكنك المتابعة.",
    unknown: "هذه ليست جهة اتصال تابعة لنا",
    unknownHint:
      "ليست ضمن جهات الاتصال الرسمية لـ Trump Curves. لا ترسل أموالاً أو بيانات شخصية. أعد توجيه المحادثة إلى الكونسيرج — سنتحقق منها وننبّه العملاء الآخرين.",
    modelNote:
      "لا نؤكد جهات الاتصال الشخصية للعارضات: ترسلها العارضة بنفسها في الدردشة المجهولة داخل البوت. إذا وصلت من مكان آخر فكن حذراً.",
    invalid:
      "لم نتعرف عليه. الصق @username أو رابط t.me أو هاتفاً أو عنوان موقع أو رقم بطاقة أو محفظة.",
    rateLimited: "عمليات تحقق كثيرة متتالية. حاول بعد بضع دقائق.",
    error: "تعذّر التحقق. تحقق من الاتصال وحاول مرة أخرى.",
    roles: {
      manager: "كونسيرج الوكالة",
      bot: "البوت الرسمي",
      channel: "القناة الرسمية",
      site: "الموقع الرسمي",
      phone: "هاتف الوكالة",
      whatsapp: "واتساب الوكالة",
      email: "بريد الوكالة",
      payment: "بيانات الدفع للوصول",
    },
    rulesTitle: "كيف نعمل",
    rules: [
      "نكتب فقط من جهات اتصال تجتاز هذا التحقق.",
      "يرسل البوت الخاص بنا بيانات الدفع للوصول. تحقق هنا أولاً من أي بيانات «باسمنا».",
      "إذا استُعجلت لدفع «عربون» أو «أجرة تاكسي» أو «حجز» فتوقف وتحقق من المستلم.",
      "لا نطلب أبداً رموز الرسائل القصيرة أو كلمات المرور أو الوصول إلى حسابك في تيليجرام.",
      "إذا ساورك الشك فاكتب إلى الكونسيرج عبر الموقع أو البوت وسنؤكد لك شخصياً.",
    ],
    report: "الإبلاغ عن محتال",
    shield: "نكتب فقط من جهات اتصال موثّقة.",
    shieldLink: "تحقق من جهة اتصال",
  },
};
