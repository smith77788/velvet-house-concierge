// Partner-facing texts of paid self-placement (/join, /my, the model's consent
// and 18+ steps, payments and reminders) in the three bot languages. Admin
// cards and moderation buttons stay Russian: the team works in Russian.
//
// The language is the person's Telegram language (guestLocale), or the one
// stored in the CRM for messages the bot sends on its own (storedGuestLang).

export type PartnerLang = "ru" | "en" | "ar";

type Kind = "model" | "agency";

const ru = {
  cancelBtn: "✖ Отменить",
  keepBtn: "↪ Оставить как было",
  skipBtn: "Пропустить",
  doneBtn: "Готово",
  resumeBtn: "Продолжить",
  current: (v: string) => `Сейчас: ${v}`,
  step: (i: number, n: number) => `Шаг ${i} из ${n} · `,
  notSet: "не указан",
  noneContacts: "не указаны",
  cm: "см",
  pcs: (n: number) => `${n} шт.`,
  // kind
  joinTitle: (brand: string) => `<b>Разместить анкету в каталоге ${brand}</b>`,
  joinIntro:
    "Сайт, приложение в Telegram и канал агентства. Клиенты пишут вам в анонимный чат " +
    "прямо в этом боте, а консьерж передаёт заявки.",
  priceHead: "<b>Стоимость</b>",
  payAfter: "Платить нужно только после одобрения модератором.",
  whoAreYou: "Кто вы?",
  iModel: "Я модель",
  iAgency: "Я агентство",
  acceptBtn: "✅ Принимаю",
  // questions
  askTitle: "Как называется ваше агентство? Одной строкой.",
  askName: (k: Kind | null): string =>
    k === "agency" ? "Имя модели, как его показать в анкете:" : "Ваше имя для анкеты:",
  askAge: (k: Kind | null): string =>
    k === "agency" ? "Возраст модели, числом:" : "Ваш возраст, числом:",
  askCity: (k: Kind | null): string =>
    k === "agency" ? "Город, где работает модель:" : "Ваш город:",
  askHeight: "Рост в сантиметрах (например, 172):",
  askLanguages: "Языки через запятую (например: русский, английский):",
  askBio: (max: number) =>
    "Короткое описание: характер, увлечения, чем интересно провести вечер.\n" +
    `От 30 до ${max} символов. Без интим-услуг, цен и контактов.`,
  askPhotos: (max: number) =>
    `Пришлите от 1 до ${max} фото модели (можно альбомом).\n` +
    "Только настоящие фото, без откровенных снимков. Когда закончите, нажмите «Готово».",
  myTelegramBtn: (u: string) => `Мой Telegram @${u}`,
  contactsHead: "<b>Контакты для связи</b>",
  contactsWho: (k: Kind | null): string =>
    k === "agency"
      ? "Телеграм, телефон или WhatsApp модели либо агентства."
      : "Ваш Telegram, телефон или WhatsApp.",
  contactsHow: "Пришлите одним сообщением, каждый с новой строки или через запятую. Например:",
  contactsPrivate:
    "🔒 В анкете контакты не публикуются. Следующим шагом вы выберете, кто их видит.",
  visHead: "<b>Кто видит контакты?</b>",
  visAgency: "Агентство видит их всегда. Для клиентов:",
  visRecommend: "Рекомендуем первый вариант. Изменить можно в любой момент: /my",
  previewHead: "📝 <b>Так будет выглядеть анкета</b>",
  previewPhotos: (v: string) => `<i>Фото: ${v}</i>`,
  previewOldPhotos: (n: number) => `прежние (${n})`,
  previewContacts: (v: string) => `🔒 <b>Контакты</b> (не публикуются): ${v}`,
  whoSees: (v: string) => `Кто видит: ${v}`,
  previewEdit: (keepPhotos: boolean) =>
    "После отправки анкета уйдёт на повторную модерацию и будет скрыта до решения. " +
    "Оплаченные дни сохраняются." +
    (keepPhotos ? "" : " Новые фото потребуют заново подтвердить возраст документом."),
  submitModelBtn: "✅ Подтверждаю и отправляю",
  submitAgencyBtn: "✅ Отправить на модерацию",
  restartBtn: "↺ Заполнить заново",
  ageDoc:
    "<b>Подтверждение возраста 18+</b>\n" +
    "Пришлите фото документа, где видны фото, имя и дата рождения. Остальное можно закрыть.\n" +
    "Документ увидит только модератор. Мы его не сохраняем: после проверки удаляется даже ссылка на него.",
  // answers
  removeIt: (what: string) => `Уберите ${what}.`,
  titleLen: "Название от 1 до 60 символов.",
  nameOnly: "Только имя, буквами. Например: Алина.",
  ageNumber: "Напишите возраст числом, например 24.",
  underage: "Анкеты моделей младше 18 лет не принимаются.",
  heightRange: "Рост числом от 140 до 200, или нажмите «Пропустить».",
  listLanguages: "Перечислите языки через запятую.",
  bioHas: (what: string) => `В описании есть ${what}. Перепишите, пожалуйста.`,
  bioLen: (max: number, n: number) => `Описание от 30 до ${max} символов, сейчас ${n}.`,
  sendPhotoOrDone: "Пришлите фото или нажмите «Готово».",
  checkContacts: (errs: string[]) => `Проверьте контакты:\n${errs.map((e) => `• ${e}`).join("\n")}`,
  oneContact: "Укажите хотя бы один контакт: Telegram, телефон или WhatsApp.",
  saved: (lines: string[]) => `Сохранено:\n${lines.join("\n")}`,
  pickAbove: "Выберите вариант кнопкой выше.",
  docPhotoOnly: "Пришлите именно фото документа.",
  pressAbove: "Нажмите одну из кнопок выше или /cancel, чтобы выйти.",
  photosLater: "Фото пригодятся чуть позже. Сначала ответьте на вопрос выше.",
  photosFull: (n: number, extra: boolean) =>
    `Фото: ${n}, это максимум.${extra ? " Лишние фото не добавлены." : ""} Нажмите «Готово».`,
  photosMore: (n: number) => `Фото: ${n}. Пришлите ещё или нажмите «Готово».`,
  textOrPhoto: "Пришлите текст или фото, как просит бот. Выйти: /cancel",
  // submit
  missingData: "В анкете не хватает данных. Заполните её заново: /join",
  saving: "Сохраняю анкету и фото…",
  savingPhotos: "Сохраняю фото…",
  photoUploadFailed: "Не удалось загрузить фото. Попробуйте ещё раз чуть позже: /join",
  agencySaved: (name: string, link: string) =>
    "✅ <b>Анкета сохранена.</b> Она пока скрыта.\n\n" +
    `Перешлите эту ссылку модели <b>${name}</b>. Она должна открыть её со своего ` +
    `Telegram, подтвердить согласие на публикацию и прислать документ 18+:\n${link}\n\n` +
    "После этого анкету проверит модератор. Статус: /my",
  shareLinkBtn: "📤 Отправить ссылку модели",
  shareLinkText: (brand: string) =>
    `Подтверди, пожалуйста, согласие на публикацию анкеты в ${brand}`,
  notAwaitingDoc: "Эта анкета уже не ждёт документа. Статус: /my",
  docReceived: "✅ Документ получен. Анкета ушла на модерацию, ответ придёт сюда. Статус: /my",
  modelConfirmed: (name: string) =>
    `Модель ${name} подтвердила согласие и возраст. Анкета на модерации.`,
  notFoundList: "Анкета не найдена. Список: /my",
  contactsSaved: "✅ Контакты сохранены.",
  // editing
  cannotEdit: "Эту анкету сейчас нельзя изменить. Статус: /my",
  editHead: (name: string) =>
    `✏️ <b>Изменение анкеты ${name}</b>\nНа каждом шаге можно ввести новое значение или оставить как было.`,
  editPhotoFailed: "Не удалось загрузить фото, анкета не изменена. Попробуйте ещё раз: /my",
  agencyEditedPhotos: (name: string) =>
    `Агентство изменило вашу анкету <b>${name}</b> и обновило фото. ` +
    "Чтобы она снова появилась в каталоге, подтвердите возраст документом.",
  sendDocBtn: "📄 Отправить документ 18+",
  editSavedAskModel:
    "✅ Изменения сохранены. Модели отправлен запрос подтвердить возраст, затем анкета уйдёт на модерацию. Статус: /my",
  editSaved:
    "✅ Изменения сохранены и отправлены на модерацию. Пока идёт проверка, анкета скрыта. Статус: /my",
  // /my
  inClosed: "🔒 В закрытом каталоге",
  inCatalogue: "В каталоге",
  until: (d: string) => `до ${d}`,
  status: (v: string) => `Статус: ${v}`,
  hidden: "скрыта",
  topUntil: (d: string) => `⭐ В топе до ${d}`,
  editBtn: "✏️ Изменить анкету",
  contactsBtn: "📇 Контакты",
  chatOnBtn: "💬 Включить чат",
  chatOffBtn: "🔕 Выключить чат",
  hideBtn: "Снять с публикации",
  deleteBtn: "🗑 Удалить анкету и фото",
  cabinetBtn: "⚙️ Кабинет модели",
  noListings: "У вас пока нет анкет. Разместить: /join",
  contactsLine: (v: string, who: string) => `🔒 Контакты: ${v}\nКто видит: ${who}`,
  noContactsLine: "🔒 Контакты не указаны: добавьте их кнопкой «Контакты».",
  chatOff: "🔕 Чат с клиентами выключен.",
  chatOn: "💬 Чат с клиентами включён: сообщения приходят сюда, в бот.",
  wantTop: "Хотите больше заявок? В топе анкету видят первой.",
  moderation: {
    awaiting_consent: "ждёт согласия модели",
    awaiting_age: "ждёт документ 18+",
    pending: "на модерации",
    approved: "одобрена, ждёт оплаты размещения",
    rejected: "отклонена",
    withdrawn: "снята с публикации",
  } as Record<string, string>,
  // entry / misc
  joinUnavailable: "Размещение анкет временно недоступно.",
  joinBlocked: "Размещение анкет для вас закрыто. Вопросы: напишите агентству.",
  docStale: "Эта анкета уже не ждёт документа или ссылка устарела.",
  docStaleShort: "Эта анкета уже не ждёт документа.",
  linkStale: "Ссылка устарела или уже использована.",
  linkForModel:
    "Эту ссылку должна открыть сама модель со своего Telegram, а не агентство. Перешлите её модели.",
  consentHead: "<b>Согласие на публикацию анкеты</b>",
  consentAsk: (title: string, brand: string) =>
    `Агентство${title ? ` «${title}»` : ""} хочет разместить вашу анкету в каталоге ${brand}:`,
  agreeBtn: "✅ Да, это я, согласна",
  refuseBtn: "✖ Нет, не согласна",
  refused: "Понятно. Анкета и фото удалены, никто их не увидит.",
  modelRefused: (name: string) => `Модель ${name} не дала согласия. Анкета удалена.`,
  reportAsk: (name: string) => `Пожаловаться на анкету <b>${name}</b>. Что не так?`,
  notFound: "Анкета не найдена.",
  serviceDown: "Сервис временно недоступен.",
  canceled: "Отменено. Начать заново: /join",
  formStale: "Форма устарела. Начните заново: /join",
  alreadyHave: "У вас уже есть анкета. Управлять ей: /my",
  agencyLimit: "Достигнут лимит анкет агентства. Напишите менеджеру.",
  needPhoto: "Нужно хотя бы одно фото.",
  noUsername: "У вас нет имени пользователя в Telegram. Пришлите контакты текстом.",
  savedTg: (u: string) => `Сохранено: Telegram @${u}. Телефон можно добавить позже через /my.`,
  saveFailed: "Не удалось сохранить анкету. Попробуйте позже: /join",
  contactsOf: (name: string) => `📇 <b>Контакты анкеты ${name}</b>`,
  chatEnabled: "Чат включён: клиенты снова могут вам писать.",
  chatDisabled: "Чат выключен: новые сообщения клиентов не принимаются.",
  notPayable: "Анкета сейчас недоступна для оплаты.",
  mgrAsked: "Менеджер получил запрос и напишет вам здесь в Telegram.",
  hiddenDone: "Анкета снята с публикации. Вернуть её можно только через новую модерацию: /join",
  deletedDone: "Анкета и все фото удалены.",
  otherHidden: (name: string) => `Анкета ${name} снята с публикации.`,
  otherDeleted: (name: string) => `Анкета ${name} удалена.`,
  notApproved: "Анкета ещё не одобрена.",
  payPlaceFirst: "Сначала оплатите размещение: в топ можно поднять только опубликованную анкету.",
  // pre-checkout errors (Telegram shows them in the payment window)
  invoiceStale: "Этот счёт устарел. Откройте /my заново.",
  payDown: "Оплата временно недоступна. Попробуйте позже.",
  wrongAmount: "Неверная сумма.",
  otherAccount: "Этот счёт выписан на другой аккаунт.",
  priceChanged: "Цена изменилась. Откройте /my, чтобы увидеть новую.",
  payPlaceFirstShort: "Сначала оплатите размещение анкеты.",
  // after payment
  paidNotApplied:
    "Оплата получена, но анкета сейчас недоступна для показа. Менеджер свяжется с вами: " +
    "вернёт звёзды или включит анкету.",
  paidPlace: (name: string, closed: boolean, d: string) =>
    `✦ <b>Оплачено.</b> Анкета ${name} ${closed ? "в закрытом каталоге" : "в каталоге"} до <b>${d}</b>.`,
  paidTop: (name: string, d: string) => `✦ <b>Оплачено.</b> Анкета ${name} в топе до <b>${d}</b>.`,
  openProfileBtn: "Открыть анкету",
  upsellTop: "Хотите, чтобы анкету видели первой? Поднимите её в топ кнопками выше.",
  paidNotSaved: "Оплата получена. Менеджер включит анкету вручную в ближайшее время.",
  // reports
  reportGone: "Анкета уже удалена.",
  tooManyReports: "Вы отправили много жалоб. Модератор уже их разбирает.",
  reportDuplicate: "Эта жалоба уже зарегистрирована. Модератор проверит её.",
  reportAutoHidden:
    "Спасибо. После нескольких независимых жалоб анкета временно скрыта до решения модератора.",
  reportUrgent:
    "Спасибо. Жалоба направлена на срочную проверку. Одна жалоба не скрывает анкету автоматически.",
  reportThanks: "Спасибо. Модератор проверит анкету.",
  // reminders
  expired: (name: string) =>
    `Срок размещения анкеты <b>${name}</b> закончился, она скрыта. Продлить:`,
  unpaid: (name: string) =>
    `Анкета <b>${name}</b> одобрена, но ещё не видна клиентам. ` +
    "Оплатите размещение, и она сразу появится в каталоге:",
  placeEnds: (name: string, d: string, reach: string | null) =>
    `⏳ Размещение анкеты <b>${name}</b> заканчивается ${d}. ` +
    (reach ? `\n${reach}\n` : "") +
    "Продлите заранее, чтобы анкета не пропала из каталога:",
  topEnds: (name: string, d: string) =>
    `⏳ Анкета <b>${name}</b> выйдет из топа ${d}. Продлить топ:`,
  nudgeDoc: "Осталось прислать фото документа 18+, и анкета уйдёт на модерацию.",
  nudgeForm: "Вы не закончили анкету. Ответы сохранены, можно продолжить с того же места.",
  backMenu: "← Меню",
};

export type ListingTexts = typeof ru;

const en: ListingTexts = {
  cancelBtn: "✖ Cancel",
  keepBtn: "↪ Keep as it was",
  skipBtn: "Skip",
  doneBtn: "Done",
  resumeBtn: "Continue",
  current: (v) => `Now: ${v}`,
  step: (i, n) => `Step ${i} of ${n} · `,
  notSet: "not set",
  noneContacts: "none",
  cm: "cm",
  pcs: (n) => `${n}`,
  joinTitle: (brand) => `<b>Place a profile in the ${brand} catalogue</b>`,
  joinIntro:
    "The website, the app inside Telegram and the agency's channel. Clients write to you in an " +
    "anonymous chat right in this bot, and the concierge passes on requests.",
  priceHead: "<b>Prices</b>",
  payAfter: "You pay only after a moderator approves the profile.",
  whoAreYou: "Who are you?",
  iModel: "I'm a model",
  iAgency: "I'm an agency",
  acceptBtn: "✅ I accept",
  askTitle: "What is your agency called? One line.",
  askName: (k) =>
    k === "agency"
      ? "The model's name as it should appear in the profile:"
      : "Your name for the profile:",
  askAge: (k) => (k === "agency" ? "The model's age, as a number:" : "Your age, as a number:"),
  askCity: (k) => (k === "agency" ? "The city where the model works:" : "Your city:"),
  askHeight: "Height in centimetres (for example, 172):",
  askLanguages: "Languages, separated by commas (for example: English, Russian):",
  askBio: (max) =>
    "A short description: personality, interests, how you like to spend an evening.\n" +
    `30 to ${max} characters. No intimate services, prices or contacts.`,
  askPhotos: (max) =>
    `Send 1 to ${max} photos of the model (an album is fine).\n` +
    "Real photos only, nothing explicit. When you are done, tap “Done”.",
  myTelegramBtn: (u) => `My Telegram @${u}`,
  contactsHead: "<b>Contact details</b>",
  contactsWho: (k) =>
    k === "agency"
      ? "Telegram, phone or WhatsApp of the model or the agency."
      : "Your Telegram, phone or WhatsApp.",
  contactsHow: "Send them in one message, each on a new line or separated by commas. For example:",
  contactsPrivate:
    "🔒 Contacts are never published in the profile. In the next step you choose who sees them.",
  visHead: "<b>Who sees the contacts?</b>",
  visAgency: "The agency always sees them. For clients:",
  visRecommend: "We recommend the first option. You can change it any time: /my",
  previewHead: "📝 <b>This is how the profile will look</b>",
  previewPhotos: (v) => `<i>Photos: ${v}</i>`,
  previewOldPhotos: (n) => `the current ones (${n})`,
  previewContacts: (v) => `🔒 <b>Contacts</b> (not published): ${v}`,
  whoSees: (v) => `Who sees them: ${v}`,
  previewEdit: (keepPhotos) =>
    "Once sent, the profile goes back to moderation and stays hidden until a decision. " +
    "Paid days are kept." +
    (keepPhotos ? "" : " New photos mean the age has to be confirmed with a document again."),
  submitModelBtn: "✅ I confirm and send",
  submitAgencyBtn: "✅ Send for moderation",
  restartBtn: "↺ Start over",
  ageDoc:
    "<b>18+ age confirmation</b>\n" +
    "Send a photo of an ID document showing the photo, name and date of birth. You may cover the rest.\n" +
    "Only the moderator sees the document. We don't keep it: after the check even the link to it is deleted.",
  removeIt: (what) => `Please remove ${what}.`,
  titleLen: "The name must be 1 to 60 characters.",
  nameOnly: "Just the name, in letters. For example: Alina.",
  ageNumber: "Write the age as a number, for example 24.",
  underage: "Profiles of models under 18 are not accepted.",
  heightRange: "Height as a number from 140 to 200, or tap “Skip”.",
  listLanguages: "List the languages separated by commas.",
  bioHas: (what) => `The description contains ${what}. Please rewrite it.`,
  bioLen: (max, n) => `The description must be 30 to ${max} characters, now ${n}.`,
  sendPhotoOrDone: "Send photos or tap “Done”.",
  checkContacts: (errs) => `Please check the contacts:\n${errs.map((e) => `• ${e}`).join("\n")}`,
  oneContact: "Give at least one contact: Telegram, phone or WhatsApp.",
  saved: (lines) => `Saved:\n${lines.join("\n")}`,
  pickAbove: "Choose an option with the buttons above.",
  docPhotoOnly: "Please send a photo of the document.",
  pressAbove: "Tap one of the buttons above, or /cancel to leave.",
  photosLater: "Photos come a bit later. First answer the question above.",
  photosFull: (n, extra) =>
    `Photos: ${n}, that's the maximum.${extra ? " The extra photos were not added." : ""} Tap “Done”.`,
  photosMore: (n) => `Photos: ${n}. Send more or tap “Done”.`,
  textOrPhoto: "Send text or a photo, as the bot asks. To leave: /cancel",
  missingData: "The profile is missing some details. Please fill it in again: /join",
  saving: "Saving the profile and photos…",
  savingPhotos: "Saving the photos…",
  photoUploadFailed: "Couldn't upload the photos. Please try again a little later: /join",
  agencySaved: (name, link) =>
    "✅ <b>Profile saved.</b> It is hidden for now.\n\n" +
    `Forward this link to the model <b>${name}</b>. She must open it from her own ` +
    `Telegram, confirm her consent to publication and send an 18+ document:\n${link}\n\n` +
    "After that a moderator reviews the profile. Status: /my",
  shareLinkBtn: "📤 Send the link to the model",
  shareLinkText: (brand) => `Please confirm your consent to publishing your profile on ${brand}`,
  notAwaitingDoc: "This profile no longer needs a document. Status: /my",
  docReceived:
    "✅ Document received. The profile has gone to moderation; the answer will come here. Status: /my",
  modelConfirmed: (name) =>
    `The model ${name} confirmed her consent and age. The profile is in moderation.`,
  notFoundList: "Profile not found. Your list: /my",
  contactsSaved: "✅ Contacts saved.",
  cannotEdit: "This profile can't be changed right now. Status: /my",
  editHead: (name) =>
    `✏️ <b>Editing the profile ${name}</b>\nAt each step you can enter a new value or keep the current one.`,
  editPhotoFailed: "Couldn't upload the photos, the profile was not changed. Try again: /my",
  agencyEditedPhotos: (name) =>
    `The agency changed your profile <b>${name}</b> and updated the photos. ` +
    "To bring it back to the catalogue, please confirm your age with a document.",
  sendDocBtn: "📄 Send the 18+ document",
  editSavedAskModel:
    "✅ Changes saved. The model has been asked to confirm her age, then the profile goes to moderation. Status: /my",
  editSaved:
    "✅ Changes saved and sent for moderation. The profile is hidden while it is checked. Status: /my",
  inClosed: "🔒 In the private catalogue",
  inCatalogue: "In the catalogue",
  until: (d) => `until ${d}`,
  status: (v) => `Status: ${v}`,
  hidden: "hidden",
  topUntil: (d) => `⭐ In the top until ${d}`,
  editBtn: "✏️ Edit profile",
  contactsBtn: "📇 Contacts",
  chatOnBtn: "💬 Turn chat on",
  chatOffBtn: "🔕 Turn chat off",
  hideBtn: "Unpublish",
  deleteBtn: "🗑 Delete profile and photos",
  cabinetBtn: "⚙️ Model cabinet",
  noListings: "You have no profiles yet. To place one: /join",
  contactsLine: (v, who) => `🔒 Contacts: ${v}\nWho sees them: ${who}`,
  noContactsLine: "🔒 No contacts yet: add them with the “Contacts” button.",
  chatOff: "🔕 Chat with clients is off.",
  chatOn: "💬 Chat with clients is on: messages arrive here, in the bot.",
  wantTop: "Want more requests? A profile in the top is seen first.",
  moderation: {
    awaiting_consent: "waiting for the model's consent",
    awaiting_age: "waiting for the 18+ document",
    pending: "in moderation",
    approved: "approved, waiting for placement payment",
    rejected: "rejected",
    withdrawn: "unpublished",
  },
  joinUnavailable: "Profile placement is temporarily unavailable.",
  joinBlocked: "Profile placement is closed for you. Questions: write to the agency.",
  docStale: "This profile no longer needs a document, or the link has expired.",
  docStaleShort: "This profile no longer needs a document.",
  linkStale: "The link has expired or was already used.",
  linkForModel:
    "This link must be opened by the model herself from her own Telegram, not by the agency. Please forward it to the model.",
  consentHead: "<b>Consent to publishing the profile</b>",
  consentAsk: (title, brand) =>
    `The agency${title ? ` “${title}”` : ""} wants to place your profile in the ${brand} catalogue:`,
  agreeBtn: "✅ Yes, it's me, I agree",
  refuseBtn: "✖ No, I don't agree",
  refused: "Understood. The profile and photos have been deleted; no one will see them.",
  modelRefused: (name) => `The model ${name} did not give consent. The profile was deleted.`,
  reportAsk: (name) => `Report the profile <b>${name}</b>. What's wrong?`,
  notFound: "Profile not found.",
  serviceDown: "The service is temporarily unavailable.",
  canceled: "Cancelled. To start again: /join",
  formStale: "This form has expired. Start again: /join",
  alreadyHave: "You already have a profile. To manage it: /my",
  agencyLimit: "The agency's profile limit is reached. Please write to a manager.",
  needPhoto: "At least one photo is needed.",
  noUsername: "You don't have a Telegram username. Please send your contacts as text.",
  savedTg: (u) => `Saved: Telegram @${u}. You can add a phone later via /my.`,
  saveFailed: "Couldn't save the profile. Please try later: /join",
  contactsOf: (name) => `📇 <b>Contacts of the profile ${name}</b>`,
  chatEnabled: "Chat is on: clients can write to you again.",
  chatDisabled: "Chat is off: new messages from clients are not accepted.",
  notPayable: "This profile can't be paid for right now.",
  mgrAsked: "A manager has your request and will write to you here in Telegram.",
  hiddenDone: "The profile is unpublished. It can only come back through a new moderation: /join",
  deletedDone: "The profile and all photos have been deleted.",
  otherHidden: (name) => `The profile ${name} was unpublished.`,
  otherDeleted: (name) => `The profile ${name} was deleted.`,
  notApproved: "The profile is not approved yet.",
  payPlaceFirst: "Pay for placement first: only a published profile can be raised to the top.",
  invoiceStale: "This invoice has expired. Open /my again.",
  payDown: "Payment is temporarily unavailable. Please try later.",
  wrongAmount: "Wrong amount.",
  otherAccount: "This invoice was issued to another account.",
  priceChanged: "The price has changed. Open /my to see the new one.",
  payPlaceFirstShort: "Pay for the profile's placement first.",
  paidNotApplied:
    "Payment received, but the profile can't be shown right now. A manager will contact you to " +
    "refund the Stars or switch the profile on.",
  paidPlace: (name, closed, d) =>
    `✦ <b>Paid.</b> The profile ${name} is ${closed ? "in the private catalogue" : "in the catalogue"} until <b>${d}</b>.`,
  paidTop: (name, d) => `✦ <b>Paid.</b> The profile ${name} is in the top until <b>${d}</b>.`,
  openProfileBtn: "Open profile",
  upsellTop: "Want the profile to be seen first? Raise it to the top with the buttons above.",
  paidNotSaved: "Payment received. A manager will switch the profile on by hand shortly.",
  reportGone: "The profile has already been deleted.",
  tooManyReports: "You have sent many reports. A moderator is already reviewing them.",
  reportDuplicate: "This report is already registered. A moderator will check it.",
  reportAutoHidden:
    "Thank you. After several independent reports the profile is hidden until a moderator decides.",
  reportUrgent:
    "Thank you. The report went for an urgent check. One report does not hide a profile automatically.",
  reportThanks: "Thank you. A moderator will check the profile.",
  expired: (name) => `The placement of the profile <b>${name}</b> has ended, it is hidden. Renew:`,
  unpaid: (name) =>
    `The profile <b>${name}</b> is approved but not yet visible to clients. ` +
    "Pay for placement and it appears in the catalogue at once:",
  placeEnds: (name, d, reach) =>
    `⏳ The placement of the profile <b>${name}</b> ends on ${d}. ` +
    (reach ? `\n${reach}\n` : "") +
    "Renew in advance so the profile doesn't drop out of the catalogue:",
  topEnds: (name, d) => `⏳ The profile <b>${name}</b> leaves the top on ${d}. Renew the top:`,
  nudgeDoc: "Only the photo of the 18+ document is left, then the profile goes to moderation.",
  nudgeForm:
    "You haven't finished the profile. Your answers are saved; you can continue where you left off.",
  backMenu: "← Menu",
};

const ar: ListingTexts = {
  cancelBtn: "✖ إلغاء",
  keepBtn: "↪ إبقاء كما كان",
  skipBtn: "تخطٍّ",
  doneBtn: "تم",
  resumeBtn: "متابعة",
  current: (v) => `الحالي: ${v}`,
  step: (i, n) => `الخطوة ${i} من ${n} · `,
  notSet: "غير محدد",
  noneContacts: "لا يوجد",
  cm: "سم",
  pcs: (n) => `${n}`,
  joinTitle: (brand) => `<b>انشر ملفًا في كتالوج ${brand}</b>`,
  joinIntro:
    "الموقع والتطبيق داخل Telegram وقناة الوكالة. يكتب إليك العملاء في محادثة مجهولة " +
    "داخل هذا البوت مباشرة، وينقل الكونسيرج الطلبات.",
  priceHead: "<b>الأسعار</b>",
  payAfter: "تدفع فقط بعد موافقة المشرف على الملف.",
  whoAreYou: "من أنت؟",
  iModel: "أنا عارضة",
  iAgency: "أنا وكالة",
  acceptBtn: "✅ أوافق",
  askTitle: "ما اسم وكالتك؟ في سطر واحد.",
  askName: (k) => (k === "agency" ? "اسم العارضة كما سيظهر في الملف:" : "اسمك في الملف:"),
  askAge: (k) => (k === "agency" ? "عمر العارضة، بالأرقام:" : "عمرك، بالأرقام:"),
  askCity: (k) => (k === "agency" ? "المدينة التي تعمل فيها العارضة:" : "مدينتك:"),
  askHeight: "الطول بالسنتيمتر (مثلًا 172):",
  askLanguages: "اللغات مفصولة بفواصل (مثلًا: العربية، الإنجليزية):",
  askBio: (max) =>
    "وصف قصير: الشخصية والاهتمامات وكيف تحبين قضاء الأمسية.\n" +
    `من 30 إلى ${max} حرفًا. بدون خدمات حميمة أو أسعار أو جهات اتصال.`,
  askPhotos: (max) =>
    `أرسل من 1 إلى ${max} صور للعارضة (يمكن كألبوم).\n` +
    "صور حقيقية فقط وبدون محتوى صريح. عند الانتهاء اضغط «تم».",
  myTelegramBtn: (u) => `حسابي في Telegram @${u}`,
  contactsHead: "<b>بيانات التواصل</b>",
  contactsWho: (k) =>
    k === "agency"
      ? "Telegram أو الهاتف أو WhatsApp الخاص بالعارضة أو بالوكالة."
      : "حسابك في Telegram أو هاتفك أو WhatsApp.",
  contactsHow: "أرسلها في رسالة واحدة، كل واحدة في سطر جديد أو مفصولة بفواصل. مثال:",
  contactsPrivate: "🔒 لا تُنشر جهات الاتصال في الملف. في الخطوة التالية تختار من يراها.",
  visHead: "<b>من يرى جهات الاتصال؟</b>",
  visAgency: "الوكالة تراها دائمًا. بالنسبة للعملاء:",
  visRecommend: "ننصح بالخيار الأول. يمكنك تغييره في أي وقت: /my",
  previewHead: "📝 <b>هكذا سيبدو الملف</b>",
  previewPhotos: (v) => `<i>الصور: ${v}</i>`,
  previewOldPhotos: (n) => `الحالية (${n})`,
  previewContacts: (v) => `🔒 <b>جهات الاتصال</b> (لا تُنشر): ${v}`,
  whoSees: (v) => `من يراها: ${v}`,
  previewEdit: (keepPhotos) =>
    "بعد الإرسال يعود الملف إلى المراجعة ويبقى مخفيًا حتى القرار. " +
    "الأيام المدفوعة محفوظة." +
    (keepPhotos ? "" : " الصور الجديدة تتطلب تأكيد العمر بوثيقة من جديد."),
  submitModelBtn: "✅ أؤكد وأرسل",
  submitAgencyBtn: "✅ إرسال للمراجعة",
  restartBtn: "↺ البدء من جديد",
  ageDoc:
    "<b>تأكيد العمر 18+</b>\n" +
    "أرسل صورة وثيقة تظهر فيها الصورة والاسم وتاريخ الميلاد. يمكن إخفاء الباقي.\n" +
    "لا يرى الوثيقة إلا المشرف. لا نحتفظ بها: بعد التحقق يُحذف حتى الرابط إليها.",
  removeIt: (what) => `يرجى إزالة ${what}.`,
  titleLen: "الاسم من 1 إلى 60 حرفًا.",
  nameOnly: "الاسم فقط، بالحروف. مثال: Alina.",
  ageNumber: "اكتب العمر بالأرقام، مثلًا 24.",
  underage: "لا تُقبل ملفات العارضات دون 18 عامًا.",
  heightRange: "الطول رقم من 140 إلى 200، أو اضغط «تخطٍّ».",
  listLanguages: "اذكر اللغات مفصولة بفواصل.",
  bioHas: (what) => `يحتوي الوصف على ${what}. يرجى إعادة كتابته.`,
  bioLen: (max, n) => `الوصف من 30 إلى ${max} حرفًا، والآن ${n}.`,
  sendPhotoOrDone: "أرسل صورًا أو اضغط «تم».",
  checkContacts: (errs) => `تحقّق من جهات الاتصال:\n${errs.map((e) => `• ${e}`).join("\n")}`,
  oneContact: "أضف جهة اتصال واحدة على الأقل: Telegram أو هاتف أو WhatsApp.",
  saved: (lines) => `تم الحفظ:\n${lines.join("\n")}`,
  pickAbove: "اختر أحد الخيارات بالأزرار أعلاه.",
  docPhotoOnly: "يرجى إرسال صورة الوثيقة.",
  pressAbove: "اضغط أحد الأزرار أعلاه، أو /cancel للخروج.",
  photosLater: "الصور لاحقًا قليلًا. أجب أولًا عن السؤال أعلاه.",
  photosFull: (n, extra) =>
    `الصور: ${n}، وهذا هو الحد الأقصى.${extra ? " لم تُضف الصور الزائدة." : ""} اضغط «تم».`,
  photosMore: (n) => `الصور: ${n}. أرسل المزيد أو اضغط «تم».`,
  textOrPhoto: "أرسل نصًا أو صورة كما يطلب البوت. للخروج: /cancel",
  missingData: "تنقص الملف بعض البيانات. املأه من جديد: /join",
  saving: "جارٍ حفظ الملف والصور…",
  savingPhotos: "جارٍ حفظ الصور…",
  photoUploadFailed: "تعذّر رفع الصور. حاول مرة أخرى بعد قليل: /join",
  agencySaved: (name, link) =>
    "✅ <b>تم حفظ الملف.</b> وهو مخفي حاليًا.\n\n" +
    `أعد توجيه هذا الرابط إلى العارضة <b>${name}</b>. يجب أن تفتحه من حسابها ` +
    `في Telegram وتؤكد موافقتها على النشر وترسل وثيقة 18+:\n${link}\n\n` +
    "بعد ذلك يراجع المشرف الملف. الحالة: /my",
  shareLinkBtn: "📤 إرسال الرابط إلى العارضة",
  shareLinkText: (brand) => `يرجى تأكيد موافقتك على نشر ملفك في ${brand}`,
  notAwaitingDoc: "هذا الملف لم يعد بانتظار وثيقة. الحالة: /my",
  docReceived: "✅ تم استلام الوثيقة. أُرسل الملف للمراجعة، وسيصل الرد هنا. الحالة: /my",
  modelConfirmed: (name) => `أكدت العارضة ${name} موافقتها وعمرها. الملف قيد المراجعة.`,
  notFoundList: "لم يُعثر على الملف. قائمتك: /my",
  contactsSaved: "✅ تم حفظ جهات الاتصال.",
  cannotEdit: "لا يمكن تعديل هذا الملف الآن. الحالة: /my",
  editHead: (name) =>
    `✏️ <b>تعديل الملف ${name}</b>\nفي كل خطوة يمكنك إدخال قيمة جديدة أو إبقاء الحالية.`,
  editPhotoFailed: "تعذّر رفع الصور، ولم يتغير الملف. حاول مرة أخرى: /my",
  agencyEditedPhotos: (name) =>
    `عدّلت الوكالة ملفك <b>${name}</b> وحدّثت الصور. ` +
    "ليعود إلى الكتالوج، يرجى تأكيد عمرك بوثيقة.",
  sendDocBtn: "📄 إرسال وثيقة 18+",
  editSavedAskModel:
    "✅ تم حفظ التغييرات. طُلب من العارضة تأكيد عمرها، ثم يذهب الملف للمراجعة. الحالة: /my",
  editSaved: "✅ تم حفظ التغييرات وإرسالها للمراجعة. يبقى الملف مخفيًا أثناء التحقق. الحالة: /my",
  inClosed: "🔒 في الكتالوج الخاص",
  inCatalogue: "في الكتالوج",
  until: (d) => `حتى ${d}`,
  status: (v) => `الحالة: ${v}`,
  hidden: "مخفي",
  topUntil: (d) => `⭐ في المقدمة حتى ${d}`,
  editBtn: "✏️ تعديل الملف",
  contactsBtn: "📇 جهات الاتصال",
  chatOnBtn: "💬 تشغيل المحادثة",
  chatOffBtn: "🔕 إيقاف المحادثة",
  hideBtn: "إلغاء النشر",
  deleteBtn: "🗑 حذف الملف والصور",
  cabinetBtn: "⚙️ لوحة العارضة",
  noListings: "ليس لديك ملفات بعد. للنشر: /join",
  contactsLine: (v, who) => `🔒 جهات الاتصال: ${v}\nمن يراها: ${who}`,
  noContactsLine: "🔒 لا توجد جهات اتصال: أضفها بزر «جهات الاتصال».",
  chatOff: "🔕 المحادثة مع العملاء متوقفة.",
  chatOn: "💬 المحادثة مع العملاء مفعّلة: تصل الرسائل هنا في البوت.",
  wantTop: "تريد طلبات أكثر؟ الملف في المقدمة يُرى أولًا.",
  moderation: {
    awaiting_consent: "بانتظار موافقة العارضة",
    awaiting_age: "بانتظار وثيقة 18+",
    pending: "قيد المراجعة",
    approved: "تمت الموافقة، بانتظار دفع النشر",
    rejected: "مرفوض",
    withdrawn: "أُلغي نشره",
  },
  joinUnavailable: "نشر الملفات غير متاح مؤقتًا.",
  joinBlocked: "نشر الملفات مغلق بالنسبة لك. للاستفسار: راسل الوكالة.",
  docStale: "هذا الملف لم يعد بانتظار وثيقة، أو انتهت صلاحية الرابط.",
  docStaleShort: "هذا الملف لم يعد بانتظار وثيقة.",
  linkStale: "انتهت صلاحية الرابط أو استُخدم من قبل.",
  linkForModel:
    "يجب أن تفتح العارضة هذا الرابط بنفسها من حسابها في Telegram، وليس الوكالة. أعد توجيهه إليها.",
  consentHead: "<b>الموافقة على نشر الملف</b>",
  consentAsk: (title, brand) =>
    `تريد الوكالة${title ? ` «${title}»` : ""} نشر ملفك في كتالوج ${brand}:`,
  agreeBtn: "✅ نعم، هذه أنا وأوافق",
  refuseBtn: "✖ لا، لا أوافق",
  refused: "مفهوم. تم حذف الملف والصور، ولن يراها أحد.",
  modelRefused: (name) => `لم تعطِ العارضة ${name} موافقتها. تم حذف الملف.`,
  reportAsk: (name) => `الإبلاغ عن الملف <b>${name}</b>. ما المشكلة؟`,
  notFound: "لم يُعثر على الملف.",
  serviceDown: "الخدمة غير متاحة مؤقتًا.",
  canceled: "تم الإلغاء. للبدء من جديد: /join",
  formStale: "انتهت صلاحية النموذج. ابدأ من جديد: /join",
  alreadyHave: "لديك ملف بالفعل. لإدارته: /my",
  agencyLimit: "تم بلوغ الحد الأقصى لملفات الوكالة. راسل المدير.",
  needPhoto: "يلزم صورة واحدة على الأقل.",
  noUsername: "ليس لديك اسم مستخدم في Telegram. أرسل جهات الاتصال كنص.",
  savedTg: (u) => `تم الحفظ: Telegram @${u}. يمكنك إضافة هاتف لاحقًا عبر /my.`,
  saveFailed: "تعذّر حفظ الملف. حاول لاحقًا: /join",
  contactsOf: (name) => `📇 <b>جهات اتصال الملف ${name}</b>`,
  chatEnabled: "المحادثة مفعّلة: يمكن للعملاء مراسلتك من جديد.",
  chatDisabled: "المحادثة متوقفة: لا تُقبل رسائل جديدة من العملاء.",
  notPayable: "لا يمكن الدفع لهذا الملف الآن.",
  mgrAsked: "استلم المدير طلبك وسيكتب إليك هنا في Telegram.",
  hiddenDone: "أُلغي نشر الملف. لا يعود إلا عبر مراجعة جديدة: /join",
  deletedDone: "تم حذف الملف وجميع الصور.",
  otherHidden: (name) => `أُلغي نشر الملف ${name}.`,
  otherDeleted: (name) => `تم حذف الملف ${name}.`,
  notApproved: "لم تتم الموافقة على الملف بعد.",
  payPlaceFirst: "ادفع للنشر أولًا: لا يمكن رفع ملف إلى المقدمة إلا إذا كان منشورًا.",
  invoiceStale: "انتهت صلاحية هذه الفاتورة. افتح /my من جديد.",
  payDown: "الدفع غير متاح مؤقتًا. حاول لاحقًا.",
  wrongAmount: "المبلغ غير صحيح.",
  otherAccount: "صدرت هذه الفاتورة لحساب آخر.",
  priceChanged: "تغيّر السعر. افتح /my لرؤية السعر الجديد.",
  payPlaceFirstShort: "ادفع لنشر الملف أولًا.",
  paidNotApplied:
    "تم استلام الدفع، لكن لا يمكن عرض الملف الآن. سيتواصل معك المدير " +
    "لإعادة النجوم أو تفعيل الملف.",
  paidPlace: (name, closed, d) =>
    `✦ <b>تم الدفع.</b> الملف ${name} ${closed ? "في الكتالوج الخاص" : "في الكتالوج"} حتى <b>${d}</b>.`,
  paidTop: (name, d) => `✦ <b>تم الدفع.</b> الملف ${name} في المقدمة حتى <b>${d}</b>.`,
  openProfileBtn: "فتح الملف",
  upsellTop: "تريد أن يُرى الملف أولًا؟ ارفعه إلى المقدمة بالأزرار أعلاه.",
  paidNotSaved: "تم استلام الدفع. سيفعّل المدير الملف يدويًا قريبًا.",
  reportGone: "تم حذف الملف بالفعل.",
  tooManyReports: "أرسلت بلاغات كثيرة. المشرف يراجعها بالفعل.",
  reportDuplicate: "هذا البلاغ مسجّل بالفعل. سيتحقق منه المشرف.",
  reportAutoHidden: "شكرًا. بعد عدة بلاغات مستقلة أُخفي الملف مؤقتًا حتى قرار المشرف.",
  reportUrgent: "شكرًا. أُرسل البلاغ لتحقق عاجل. بلاغ واحد لا يخفي الملف تلقائيًا.",
  reportThanks: "شكرًا. سيتحقق المشرف من الملف.",
  expired: (name) => `انتهت مدة نشر الملف <b>${name}</b>، وهو مخفي الآن. للتمديد:`,
  unpaid: (name) =>
    `تمت الموافقة على الملف <b>${name}</b> لكنه غير ظاهر للعملاء بعد. ` +
    "ادفع للنشر وسيظهر في الكتالوج فورًا:",
  placeEnds: (name, d, reach) =>
    `⏳ ينتهي نشر الملف <b>${name}</b> في ${d}. ` +
    (reach ? `\n${reach}\n` : "") +
    "مدّده مسبقًا كي لا يختفي من الكتالوج:",
  topEnds: (name, d) => `⏳ يخرج الملف <b>${name}</b> من المقدمة في ${d}. لتمديد المقدمة:`,
  nudgeDoc: "بقيت صورة وثيقة 18+ فقط، ثم يذهب الملف للمراجعة.",
  nudgeForm: "لم تُكمل الملف. إجاباتك محفوظة ويمكنك المتابعة من حيث توقفت.",
  backMenu: "→ القائمة",
};

export const LISTING_TEXTS: Record<PartnerLang, ListingTexts> = { ru, en, ar };

/** Placement rules shown before the form and to a model asked for consent. */
export const RULES: Record<PartnerLang, string> = {
  ru: [
    "<b>Правила размещения анкет</b>",
    "",
    "1. Только совершеннолетние (18+). Каждая модель подтверждает возраст фото документа. " +
      "Его видит только модератор, он не сохраняется.",
    "2. Каждая модель сама даёт согласие на публикацию со своего Telegram. " +
      "Агентство получает для этого личную ссылку для модели.",
    "3. Только настоящие фото самой модели, без откровенных снимков.",
    "4. Спокойное описание: без интим-услуг, цен и контактов. Контакты для связи " +
      "указываются отдельным шагом и не публикуются: вы сами выбираете, кто их видит.",
    "5. Каждую анкету проверяет модератор. Платить нужно только после одобрения, " +
      "и только за показ анкеты в каталоге, а не за встречи или услуги.",
    "6. Модель может в любой момент снять или удалить анкету командой /my.",
    "7. Клиенты пишут вам в анонимный чат прямо в этом боте: они не видят ваш Telegram, " +
      "вы не видите их. Чат можно выключить, а любого собеседника заблокировать.",
    "",
    "Нажимая «Принимаю», вы соглашаетесь на обработку данных анкеты для её публикации " +
      "(152-ФЗ, GDPR). Данные удаляются по вашей просьбе.",
  ].join("\n"),
  en: [
    "<b>Profile placement rules</b>",
    "",
    "1. Adults only (18+). Every model confirms her age with a photo of an ID document. " +
      "Only the moderator sees it, and it is not kept.",
    "2. Every model gives consent to publication herself, from her own Telegram. " +
      "For this the agency receives a personal link for the model.",
    "3. Only real photos of the model herself, nothing explicit.",
    "4. A calm description: no intimate services, prices or contacts. Contact details " +
      "are given in a separate step and are not published: you choose who sees them.",
    "5. A moderator checks every profile. You pay only after approval, and only for " +
      "showing the profile in the catalogue, not for meetings or services.",
    "6. The model can unpublish or delete the profile at any time with /my.",
    "7. Clients write to you in an anonymous chat right in this bot: they don't see your " +
      "Telegram and you don't see theirs. The chat can be turned off and anyone can be blocked.",
    "",
    "By tapping “I accept” you agree to the processing of the profile data for its publication " +
      "(152-FZ, GDPR). The data is deleted at your request.",
  ].join("\n"),
  ar: [
    "<b>قواعد نشر الملفات</b>",
    "",
    "1. للبالغين فقط (18+). تؤكد كل عارضة عمرها بصورة وثيقة هوية. " +
      "لا يراها إلا المشرف، ولا يتم الاحتفاظ بها.",
    "2. تعطي كل عارضة موافقتها على النشر بنفسها من حسابها في Telegram. " +
      "تحصل الوكالة لذلك على رابط شخصي للعارضة.",
    "3. صور حقيقية للعارضة نفسها فقط، وبدون محتوى صريح.",
    "4. وصف هادئ: بدون خدمات حميمة أو أسعار أو جهات اتصال. تُضاف بيانات التواصل " +
      "في خطوة منفصلة ولا تُنشر: أنت تختار من يراها.",
    "5. يراجع المشرف كل ملف. تدفع فقط بعد الموافقة، ومقابل عرض الملف في الكتالوج فقط، " +
      "وليس مقابل لقاءات أو خدمات.",
    "6. يمكن للعارضة إلغاء نشر الملف أو حذفه في أي وقت بالأمر /my.",
    "7. يكتب إليك العملاء في محادثة مجهولة داخل هذا البوت: لا يرون حسابك في Telegram " +
      "ولا ترى حساباتهم. يمكن إيقاف المحادثة وحظر أي شخص.",
    "",
    "بالضغط على «أوافق» توافق على معالجة بيانات الملف لنشره (152-FZ، GDPR). " +
      "تُحذف البيانات بناءً على طلبك.",
  ].join("\n"),
};

/** What a model confirms by sending her own profile or agreeing to an agency's. */
export const CONSENT: Record<PartnerLang, string> = {
  ru:
    "Подтверждаю, что мне есть 18 лет, на фото я, и я сама согласна на публикацию этой " +
    "анкеты в каталоге. Я могу снять её в любой момент командой /my.",
  en:
    "I confirm that I am 18 or older, that the photos are of me, and that I myself agree to " +
    "this profile being published in the catalogue. I can unpublish it at any time with /my.",
  ar:
    "أؤكد أن عمري 18 عامًا أو أكثر، وأن الصور لي، وأنني أوافق بنفسي على نشر هذا الملف " +
    "في الكتالوج. يمكنني إلغاء نشره في أي وقت بالأمر /my.",
};

/** Product names on buttons and invoices. */
export const PRODUCT_NAMES: Record<PartnerLang, Record<string, string>> = {
  ru: {
    place30: "Размещение на 30 дней",
    vip30: "🔒 Закрытый каталог на 30 дней",
    top1: "Топ на 24 часа",
    top7: "Топ на 7 дней",
    top30: "Топ на 30 дней",
  },
  en: {
    place30: "Placement for 30 days",
    vip30: "🔒 Private catalogue, 30 days",
    top1: "Top for 24 hours",
    top7: "Top for 7 days",
    top30: "Top for 30 days",
  },
  ar: {
    place30: "النشر لمدة 30 يومًا",
    vip30: "🔒 الكتالوج الخاص لـ30 يومًا",
    top1: "المقدمة لمدة 24 ساعة",
    top7: "المقدمة لمدة 7 أيام",
    top30: "المقدمة لمدة 30 يومًا",
  },
};

export const PAY_VIA_MANAGER: Record<PartnerLang, string> = {
  ru: "💬 Оплатить через менеджера",
  en: "💬 Pay via a manager",
  ar: "💬 الدفع عبر المدير",
};

export const LISTING_INVOICE_DESCRIPTION: Record<PartnerLang, (brand: string) => string> = {
  ru: (b) =>
    `Показ анкеты в каталоге ${b}. Оплачивается только размещение анкеты, не встречи и не услуги. 18+.`,
  en: (b) =>
    `Showing a profile in the ${b} catalogue. You pay only for the placement, not for meetings or services. 18+.`,
  ar: (b) => `عرض ملف في كتالوج ${b}. تدفع مقابل النشر فقط، وليس مقابل لقاءات أو خدمات. 18+.`,
};

/** Report reasons as guests see them on the buttons. */
export const REPORT_REASON_TEXT: Record<PartnerLang, Record<string, string>> = {
  ru: {
    minor: "Модели может быть меньше 18 лет",
    consent: "Это я, и я не давала согласия",
    photos: "Чужие или украденные фото",
    explicit: "Откровенный контент или цены",
    other: "Другое",
  },
  en: {
    minor: "The model may be under 18",
    consent: "This is me and I did not consent",
    photos: "Someone else's or stolen photos",
    explicit: "Explicit content or prices",
    other: "Other",
  },
  ar: {
    minor: "قد يكون عمر العارضة أقل من 18",
    consent: "هذه أنا ولم أعطِ موافقتي",
    photos: "صور لشخص آخر أو مسروقة",
    explicit: "محتوى صريح أو أسعار",
    other: "أخرى",
  },
};

/** Why a free text can't be published (contentProblem codes). */
export const CONTENT_PROBLEM_TEXT: Record<PartnerLang, Record<string, string>> = {
  ru: {
    explicit: "откровенные слова (разрешены только нейтральные описания)",
    price: "цены (цены в анкетах не публикуются)",
    contact:
      "контакты или ссылки (их указывают отдельным шагом, в тексте анкеты они не публикуются)",
  },
  en: {
    explicit: "explicit words (only neutral descriptions are allowed)",
    price: "prices (prices are not published in profiles)",
    contact:
      "contacts or links (they are given in a separate step and never published in the text)",
  },
  ar: {
    explicit: "كلمات صريحة (يُسمح بالأوصاف المحايدة فقط)",
    price: "أسعار (لا تُنشر الأسعار في الملفات)",
    contact: "جهات اتصال أو روابط (تُضاف في خطوة منفصلة ولا تُنشر في النص)",
  },
};

/** "For 30 days: 👁 120 views · 💬 9 interested · 📩 3 requests". */
export const REACH_TEXT: Record<
  PartnerLang,
  (days: number, views: number, interested: number, requests: number) => string
> = {
  ru: (d, v, i, r) => `За ${d} дней: 👁 ${v} просмотров · 💬 ${i} интересовались · 📩 ${r} запросов`,
  en: (d, v, i, r) => `Last ${d} days: 👁 ${v} views · 💬 ${i} interested · 📩 ${r} requests`,
  ar: (d, v, i, r) => `آخر ${d} يومًا: 👁 ${v} مشاهدة · 💬 ${i} مهتم · 📩 ${r} طلب`,
};

/** Moderation decisions as the owner and the model read them. */
export const DECISION_TEXT: Record<
  PartnerLang,
  {
    published: (name: string, d: string, closed: boolean) => string;
    topUntil: (name: string, d: string) => string;
    approvedLive: (name: string, d: string) => string;
    approved: (name: string) => string;
    payToShow: string;
    rejected: (name: string, why: string) => string;
    deletedAfterReport: (name: string) => string;
    reject: Record<"photo" | "text" | "age", string>;
    openBtn: string;
  }
> = {
  ru: {
    published: (n, d, closed) =>
      closed
        ? `🔒 Анкета <b>${n}</b> размещена в закрытом каталоге до ${d}.`
        : `✅ Анкета <b>${n}</b> опубликована до ${d}.`,
    topUntil: (n, d) => `⭐ Анкета <b>${n}</b> в топе до ${d}.`,
    approvedLive: (n, d) =>
      `✅ Анкета <b>${n}</b> одобрена и опубликована до ${d}. Управление: /my`,
    approved: (n) => `✅ Анкета <b>${n}</b> одобрена.`,
    payToShow:
      "Чтобы анкета появилась в каталоге, оплатите размещение. Звёзды можно купить прямо " +
      "в окне оплаты Telegram (картой, Apple Pay или Google Pay), это занимает минуту:",
    rejected: (n, why) =>
      `Анкета <b>${n}</b> не прошла модерацию: ${why}. ` +
      "Исправьте её в /my (кнопка «Изменить анкету») и отправьте снова.",
    deletedAfterReport: (n) => `Анкета <b>${n}</b> удалена модератором после жалобы.`,
    reject: {
      photo: "фото не подходят (нужны настоящие фото модели без откровенных снимков)",
      text: "описание не подходит (без интим-услуг, цен и контактов)",
      age: "возраст 18+ не подтверждён документом",
    },
    openBtn: "Открыть анкету",
  },
  en: {
    published: (n, d, closed) =>
      closed
        ? `🔒 The profile <b>${n}</b> is placed in the private catalogue until ${d}.`
        : `✅ The profile <b>${n}</b> is published until ${d}.`,
    topUntil: (n, d) => `⭐ The profile <b>${n}</b> is in the top until ${d}.`,
    approvedLive: (n, d) =>
      `✅ The profile <b>${n}</b> is approved and published until ${d}. Manage: /my`,
    approved: (n) => `✅ The profile <b>${n}</b> is approved.`,
    payToShow:
      "To show the profile in the catalogue, pay for placement. You can buy Stars right in " +
      "Telegram's payment window (card, Apple Pay or Google Pay); it takes a minute:",
    rejected: (n, why) =>
      `The profile <b>${n}</b> did not pass moderation: ${why}. ` +
      "Fix it in /my (the “Edit profile” button) and send it again.",
    deletedAfterReport: (n) => `The profile <b>${n}</b> was deleted by a moderator after a report.`,
    reject: {
      photo: "the photos don't fit (real photos of the model are needed, nothing explicit)",
      text: "the description doesn't fit (no intimate services, prices or contacts)",
      age: "the 18+ age was not confirmed with a document",
    },
    openBtn: "Open profile",
  },
  ar: {
    published: (n, d, closed) =>
      closed
        ? `🔒 نُشر الملف <b>${n}</b> في الكتالوج الخاص حتى ${d}.`
        : `✅ نُشر الملف <b>${n}</b> حتى ${d}.`,
    topUntil: (n, d) => `⭐ الملف <b>${n}</b> في المقدمة حتى ${d}.`,
    approvedLive: (n, d) => `✅ تمت الموافقة على الملف <b>${n}</b> ونُشر حتى ${d}. الإدارة: /my`,
    approved: (n) => `✅ تمت الموافقة على الملف <b>${n}</b>.`,
    payToShow:
      "ليظهر الملف في الكتالوج، ادفع للنشر. يمكنك شراء النجوم مباشرة في نافذة الدفع " +
      "في Telegram (بالبطاقة أو Apple Pay أو Google Pay)، ويستغرق ذلك دقيقة:",
    rejected: (n, why) =>
      `لم يجتز الملف <b>${n}</b> المراجعة: ${why}. ` +
      "صحّحه في /my (زر «تعديل الملف») وأرسله مجددًا.",
    deletedAfterReport: (n) => `حذف المشرف الملف <b>${n}</b> بعد بلاغ.`,
    reject: {
      photo: "الصور غير مناسبة (يلزم صور حقيقية للعارضة وبدون محتوى صريح)",
      text: "الوصف غير مناسب (بدون خدمات حميمة أو أسعار أو جهات اتصال)",
      age: "لم يتم تأكيد العمر 18+ بوثيقة",
    },
    openBtn: "فتح الملف",
  },
};
