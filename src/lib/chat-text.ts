import type { LocaleCode } from "./site";

// Interface texts of the in-app client ⇄ model chat (/chats, /chats/$id).
// Conversation content and system notes stay in the language they were written.

export const CHAT_TEXT = {
  ru: {
    sharedContacts: "Контакты модели",
    offline: "Нет связи. Новые сообщения появятся, как только связь вернётся.",
    loadError: "Не удалось загрузить чаты. Проверьте связь и попробуйте ещё раз.",
    retry: "Повторить",
    undelivered:
      "Сообщение сохранено в переписке, но уведомление в Telegram сейчас не дошло. Его увидят, открыв чат.",
    today: "Сегодня",
    yesterday: "Вчера",
    seen: "Прочитано",
    delivered: "Отправлено",
    newMessages: "Новые сообщения",
    starters: "Начните с готовой фразы:",
    eyebrow: "Приватное пространство",
    title: "Мои чаты",
    lede: "Анонимные переписки с моделями. Те же чаты продолжаются в Telegram-боте: отвечайте там или здесь.",
    empty: "Чатов пока нет. Откройте анкету в каталоге и нажмите «Написать модели».",
    catalog: "Открыть каталог",
    signin:
      "Чтобы переписываться, откройте приложение из Telegram или войдите через Telegram в профиле.",
    signinCta: "Войти",
    you: "Вы",
    noMessages: "Сообщений пока нет",
    model: "Модель",
    client: "Клиент",
    placeholder: "Сообщение…",
    send: "Отправить",
    sending: "Отправка…",
    notFound: "Переписка не найдена.",
    back: "Все чаты",
    media: "Вложение доступно в Telegram-боте",
    anon: "Собеседник не видит ваш Telegram. Модель может сама поделиться контактами.",
    anonModel: "Клиент не видит ваш Telegram. Контакты отправляются только по вашей кнопке.",
    share: "Отправить мои контакты",
    shareConfirm: "Отправить клиенту ваши контакты? После этого он сможет писать вам напрямую.",
    noContacts: "Добавьте контакты в боте: /my → «Контакты»",
    block: "Заблокировать",
    blockConfirm: "Заблокировать клиента? Он больше не сможет вам писать.",
    unblock: "Разблокировать",
    report: "Пожаловаться",
    reportConfirm: "Отправить переписку модератору?",
    inBot: "Открыть в боте",
    roleModel: "вам пишут",
    blocked: "заблокирован",
    closed: "закрыт",
    write: "Написать модели",
    error: "Не удалось отправить. Попробуйте ещё раз.",
  },
  en: {
    sharedContacts: "The model's contacts",
    offline: "No connection. New messages will appear as soon as it is back.",
    loadError: "Could not load the chats. Check your connection and try again.",
    retry: "Try again",
    undelivered:
      "The message is saved in the conversation, but the Telegram notification did not get through. It will be seen when the chat is opened.",
    today: "Today",
    yesterday: "Yesterday",
    seen: "Seen",
    delivered: "Sent",
    newMessages: "New messages",
    starters: "Start with a ready phrase:",
    eyebrow: "Private space",
    title: "My chats",
    lede: "Anonymous conversations with models. The same chats continue in the Telegram bot: answer there or here.",
    empty: "No chats yet. Open a profile in the catalogue and tap “Message the model”.",
    catalog: "Open the catalogue",
    signin: "To chat, open the app from Telegram or sign in with Telegram in your profile.",
    signinCta: "Sign in",
    you: "You",
    noMessages: "No messages yet",
    model: "Model",
    client: "Client",
    placeholder: "Message…",
    send: "Send",
    sending: "Sending…",
    notFound: "Conversation not found.",
    back: "All chats",
    media: "The attachment is available in the Telegram bot",
    anon: "The other side does not see your Telegram. The model may share her contacts herself.",
    anonModel: "The client does not see your Telegram. Contacts are sent only with your button.",
    share: "Send my contacts",
    shareConfirm: "Send your contacts to the client? They will be able to write to you directly.",
    noContacts: "Add contacts in the bot: /my → “Контакты”",
    block: "Block",
    blockConfirm: "Block this client? They will not be able to write to you.",
    unblock: "Unblock",
    report: "Report",
    reportConfirm: "Send this conversation to a moderator?",
    inBot: "Open in the bot",
    roleModel: "client",
    blocked: "blocked",
    closed: "closed",
    write: "Message the model",
    error: "Could not send. Please try again.",
  },
  ar: {
    sharedContacts: "جهات اتصال العارضة",
    offline: "لا يوجد اتصال. ستظهر الرسائل الجديدة فور عودته.",
    loadError: "تعذّر تحميل المحادثات. تحقّق من الاتصال وحاول مرة أخرى.",
    retry: "إعادة المحاولة",
    undelivered:
      "حُفظت الرسالة في المحادثة، لكن إشعار تيليجرام لم يصل الآن. ستُرى عند فتح المحادثة.",
    today: "اليوم",
    yesterday: "أمس",
    seen: "تمت القراءة",
    delivered: "أُرسلت",
    newMessages: "رسائل جديدة",
    starters: "ابدأ بعبارة جاهزة:",
    eyebrow: "مساحة خاصة",
    title: "محادثاتي",
    lede: "محادثات مجهولة مع العارضات. تستمر المحادثات نفسها في بوت تيليجرام: أجب هناك أو هنا.",
    empty: "لا توجد محادثات بعد. افتح ملفًا في الكتالوج واضغط «راسل العارضة».",
    catalog: "افتح الكتالوج",
    signin: "للمراسلة افتح التطبيق من تيليجرام أو سجّل الدخول عبر تيليجرام في ملفك.",
    signinCta: "تسجيل الدخول",
    you: "أنت",
    noMessages: "لا رسائل بعد",
    model: "العارضة",
    client: "العميل",
    placeholder: "رسالة…",
    send: "إرسال",
    sending: "جارٍ الإرسال…",
    notFound: "المحادثة غير موجودة.",
    back: "كل المحادثات",
    media: "المرفق متاح في بوت تيليجرام",
    anon: "لا يرى الطرف الآخر حسابك في تيليجرام. قد تشارك العارضة جهات اتصالها بنفسها.",
    anonModel: "لا يرى العميل حسابك في تيليجرام. تُرسل جهات الاتصال بزرّك فقط.",
    share: "أرسل جهات اتصالي",
    shareConfirm: "إرسال جهات اتصالك إلى العميل؟ سيتمكن من مراسلتك مباشرة.",
    noContacts: "أضف جهات الاتصال في البوت: ‎/my‎",
    block: "حظر",
    blockConfirm: "حظر هذا العميل؟ لن يتمكن من مراسلتك.",
    unblock: "إلغاء الحظر",
    report: "إبلاغ",
    reportConfirm: "إرسال هذه المحادثة إلى المشرف؟",
    inBot: "افتح في البوت",
    roleModel: "عميل",
    blocked: "محظور",
    closed: "مغلقة",
    write: "راسل العارضة",
    error: "تعذّر الإرسال. حاول مرة أخرى.",
  },
} satisfies Record<LocaleCode, Record<string, string>>;

/**
 * Why the chat refused something, as a code the server sends next to its
 * Russian text, so the guest reads it in the app's language. `{n}` is a count.
 */
export type ChatProblem =
  // Opening a conversation from a profile.
  | "missing"
  | "off"
  | "own"
  | "blocked"
  | "closed"
  | "limit"
  // Writing in a conversation.
  | "blockedByMe"
  | "unanswered"
  | "signin"
  | "unavailable"
  | "notFound"
  | "rate"
  | "empty"
  // Buttons in a conversation.
  | "notAllowed"
  | "noContacts"
  | "contactsSent"
  | "reported"
  | "alreadyReported"
  | "clientBlocked"
  | "clientUnblocked";

export const CHAT_PROBLEM = {
  ru: {
    missing: "Анкета не найдена или скрыта.",
    off: "Эта модель не принимает сообщения в чате. Напишите консьержу: менеджер поможет.",
    own: "Это ваша анкета: писать самой себе нельзя.",
    blocked: "Модель завершила переписку с вами. Можно написать консьержу.",
    closed: "Эта переписка закрыта модератором. Вопросы: напишите консьержу.",
    limit:
      "Сегодня вы уже начали много новых чатов. Продолжите существующие или попробуйте завтра.",
    blockedByMe: "Вы заблокировали этого клиента. Разблокируйте, чтобы написать.",
    unanswered: "Вы отправили {n} сообщений подряд. Дождитесь ответа, затем пишите дальше.",
    signin: "Войдите через Telegram.",
    unavailable: "Чат временно недоступен.",
    notFound: "Переписка не найдена.",
    rate: "Слишком много сообщений. Подождите минуту.",
    empty: "Пустое сообщение.",
    notAllowed: "Недоступно.",
    noContacts: "Контакты не указаны. Добавьте их в боте: /my → «Контакты».",
    contactsSent: "Контакты отправлены.",
    reported: "Жалоба отправлена модератору.",
    alreadyReported: "Жалоба уже у модератора.",
    clientBlocked: "Клиент заблокирован.",
    clientUnblocked: "Клиент разблокирован.",
  },
  en: {
    missing: "The profile was not found or is hidden.",
    off: "This model doesn't take chat messages. Write to the concierge: a manager will help.",
    own: "This is your own profile: you can't write to yourself.",
    blocked: "The model has ended the conversation with you. You can write to the concierge.",
    closed: "A moderator has closed this conversation. Any questions: write to the concierge.",
    limit: "You have started many new chats today. Continue the existing ones or try tomorrow.",
    blockedByMe: "You have blocked this client. Unblock them to write.",
    unanswered: "You have sent {n} messages in a row. Wait for a reply, then write more.",
    signin: "Sign in with Telegram.",
    unavailable: "The chat is temporarily unavailable.",
    notFound: "Conversation not found.",
    rate: "Too many messages. Please wait a minute.",
    empty: "The message is empty.",
    notAllowed: "Not available.",
    noContacts: "No contacts saved. Add them in the bot: /my → “Контакты”.",
    contactsSent: "Contacts sent.",
    reported: "Your complaint went to a moderator.",
    alreadyReported: "A moderator already has your complaint.",
    clientBlocked: "The client is blocked.",
    clientUnblocked: "The client is unblocked.",
  },
  ar: {
    missing: "الملف غير موجود أو مخفي.",
    off: "هذه العارضة لا تستقبل رسائل المحادثة. اكتب إلى الكونسيرج: سيساعدك المدير.",
    own: "هذا ملفك: لا يمكنك مراسلة نفسك.",
    blocked: "أنهت العارضة المحادثة معك. يمكنك الكتابة إلى الكونسيرج.",
    closed: "أغلق المشرف هذه المحادثة. لأي سؤال اكتب إلى الكونسيرج.",
    limit: "بدأت اليوم محادثات جديدة كثيرة. تابع المحادثات الحالية أو حاول غدًا.",
    blockedByMe: "لقد حظرت هذا العميل. ألغِ الحظر لتتمكن من الكتابة.",
    unanswered: "أرسلت {n} رسائل متتالية. انتظر الرد قبل أن تكتب المزيد.",
    signin: "سجّل الدخول عبر تيليجرام.",
    unavailable: "المحادثة غير متاحة مؤقتًا.",
    notFound: "المحادثة غير موجودة.",
    rate: "رسائل كثيرة. انتظر دقيقة من فضلك.",
    empty: "الرسالة فارغة.",
    notAllowed: "غير متاح.",
    noContacts: "لم تُحفظ جهات اتصال. أضفها في البوت: ‎/my ← «Контакты».",
    contactsSent: "أُرسلت جهات الاتصال.",
    reported: "وصلت شكواك إلى المشرف.",
    alreadyReported: "شكواك لدى المشرف بالفعل.",
    clientBlocked: "تم حظر العميل.",
    clientUnblocked: "أُلغي حظر العميل.",
  },
} satisfies Record<LocaleCode, Record<ChatProblem, string>>;

/** The problem in the reader's language (`n`: the count some texts carry). */
export function chatProblemText(code: ChatProblem, locale: LocaleCode, n?: number): string {
  const texts: Record<ChatProblem, string> = CHAT_PROBLEM[locale] ?? CHAT_PROBLEM.ru;
  return texts[code].replace("{n}", String(n ?? ""));
}

/**
 * Notes the chat itself writes into a conversation are stored in Russian;
 * the ones a guest can meet are shown in the reader's language.
 */
const SYSTEM_NOTES: Record<string, Record<Exclude<LocaleCode, "ru">, string>> = {
  "Модель поделилась контактами:": {
    en: "The model shared her contacts:",
    ar: "شاركت العارضة جهات اتصالها:",
  },
  "Модель заблокировала клиента": {
    en: "The model blocked the client",
    ar: "حظرت العارضة العميل",
  },
  "Модель разблокировала клиента": {
    en: "The model unblocked the client",
    ar: "ألغت العارضة حظر العميل",
  },
  "Переписка закрыта модератором": {
    en: "A moderator closed the conversation",
    ar: "أغلق المشرف المحادثة",
  },
  "Переписка открыта модератором": {
    en: "A moderator reopened the conversation",
    ar: "أعاد المشرف فتح المحادثة",
  },
};
const CONTACT_LABELS: Record<string, Record<Exclude<LocaleCode, "ru">, string>> = {
  "Телефон: ": { en: "Phone: ", ar: "الهاتف: " },
  "Другое: ": { en: "Other: ", ar: "أخرى: " },
};

export function systemNoteText(text: string, locale: LocaleCode): string {
  if (locale === "ru") return text;
  return text
    .split("\n")
    .map((line, i) => {
      if (i === 0) return SYSTEM_NOTES[line]?.[locale] ?? line;
      const label = Object.keys(CONTACT_LABELS).find((l) => line.startsWith(l));
      return label ? CONTACT_LABELS[label][locale] + line.slice(label.length) : line;
    })
    .join("\n");
}
