import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLiveCities } from "@/lib/live-cities";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  LoaderCircle,
  RefreshCw,
  Shield,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  requestRoomAvailabilityConfirm,
  requestRoomAvailabilityHold,
  requestRoomAvailabilityRelease,
  requestRoomCommitment,
  requestRoomCreate,
  requestRoomGet,
  requestRoomItinerary,
  requestRoomTransition,
  type RequestRoomResult,
} from "@/lib/request-room.server";
import { CITIES, getCity, LANGUAGES, languageLabel } from "@/lib/cities";
import { useCatalog } from "@/lib/useCatalog";
import { profileMatchesCity } from "@/lib/profile-locations";
import { DURATIONS, DURATION_LABEL } from "@/lib/durations";
import { quickDates } from "@/lib/quick-dates";
import { todayKey } from "@/lib/calendar";
import type { MultiCityPlannerInput, MultiCityPlannerResult } from "@/server/multi-city-planner";
import type { RequestRoomState, RequestRoomView } from "@/server/request-room";
import type {
  StateDerivedWorkProjection,
  WorkActionCode,
} from "@/server/state-derived-work-kernel";
import { confirmAction, haptic } from "@/lib/telegram";
import { useChatAuth } from "@/lib/use-chat-auth";
import { useI18n } from "@/lib/i18n";
import type { CaseActionCode } from "@/server/case-actions";
import { ContradictionLedgerPanel } from "@/components/site/ContradictionLedgerPanel";
import { MinimalDisclosurePanel } from "@/components/site/MinimalDisclosurePanel";

const COPY = {
  ru: {
    eyebrow: "Ваша заявка",
    title: "Всё важное — в одном защищённом потоке",
    intro:
      "Запрос, подтверждённые условия и следующие шаги сохраняются с версиями. Цена и наличие не угадываются автоматически.",
    profile: "Анкета",
    profileName: "Имя анкеты",
    city: "Город",
    date: "Желаемая дата",
    today: "Сегодня",
    tomorrow: "Завтра",
    saturday: "В субботу",
    duration: "Продолжительность",
    language: "Язык",
    notes: "Пожелания",
    create: "Отправить заявку",
    signin: "Откройте заявку в приложении в Telegram, чтобы она сохранилась в вашем аккаунте.",
    received: "Запрос принят",
    clarification: "Нужно уточнение",
    matching: "Подбираем варианты",
    availability: "Проверяем наличие",
    quote: "Условия готовы",
    payment: "Ожидаем оплату",
    confirmed: "Подтверждено",
    completed: "Завершено",
    cancelled: "Отменено",
    cancel: "Отменить запрос",
    cancelConfirm: "Отменить приватный запрос?",
    emptyCommitments: "Подтверждённых условий пока нет. Менеджер добавит их сюда.",
    ledger: "История условий",
    current: "Текущая версия",
    superseded: "Предыдущая версия",
    polling: "Обновляем статус…",
    retry: "Повторить",
    error: "Заявка временно недоступна. Обновите страницу через минуту.",
    rateLimited: "Слишком много новых запросов подряд. Попробуйте через несколько минут.",
    disabled: "Онлайн-заявка пока доступна не всем. Напишите менеджеру в Telegram.",
    manager: "Режим менеджера",
    transition: "Перевести в",
    addCommitment: "Зафиксировать условия",
    availabilityState: "Наличие",
    unconfirmed: "Не подтверждено",
    available: "Подтверждено",
    unavailable: "Недоступно",
    amount: "Сумма в минимальных единицах",
    currency: "Валюта",
    paymentReference: "Reference оплаты",
    paymentVerified: "Оплата проверена менеджером",
    validUntil: "Условия действуют до",
    managerNotes: "Комментарий менеджера",
    saved: "Сохранено",
    noAmount: "Сумма не указана",
    noPayment: "Оплата не подтверждена",
    unavailableAvailability: "Наличие не подтверждено",
    multiCity: "Маршрут по нескольким городам",
    planOptional:
      "Необязательно. Укажите города и точные интервалы — мы проверим только временную совместимость.",
    addLeg: "Добавить город",
    removeLeg: "Убрать город",
    legStart: "Начало",
    legEnd: "Конец",
    saveItinerary: "Сохранить маршрут",
    clearItinerary: "Убрать маршрут",
    closePlanner: "Закрыть редактор",
    plannerReady: "Временная схема маршрута согласована",
    plannerNeedsConcierge: "Маршрут требует проверки консьержа",
    plannerConflict: "В маршруте найден конфликт",
    plannerNoAvailability: "Это не подтверждение наличия. Менеджер проверит каждый город отдельно.",
    plannerReview: "Маршрут проверен менеджером",
    plannerReviewHint: "Разрешить переход к условиям после ручной проверки маршрута",
    serviceContractTitle: "Форматы, зафиксированные в условиях",
    serviceContractHint:
      "Это версия условий на момент подтверждения. Изменение общих настроек каталога её не переписывает.",
    plannerUpdated: "Маршрут обновлён",
    plannerIssueEmpty: "Добавьте хотя бы один интервал.",
    plannerIssueUnknownCity: "Один из городов не найден в географии проекта.",
    plannerIssueInvalidTimestamp: "Для каждого города нужны корректные дата и время.",
    plannerIssueInvalidRange: "Конец интервала должен быть позже начала.",
    plannerIssueOverlap: "Интервалы пересекаются.",
    plannerIssueTransfer: "Между городами недостаточно времени на переезд.",
    plannerIssueTimezone: "Часовой пояс интервала не совпадает с часовым поясом города.",
    rescueMoveLater: "Перенесите следующий интервал позже.",
    rescueConfirmTransfer: "Менеджер должен подтвердить переезд между городами.",
    rescueChooseOneCity: "Выберите один город или исправьте интервалы.",
    rescueTitle: "Что можно сделать",
    plannerConflictBeforeQuote: "Исправьте конфликт маршрута до подготовки условий.",
    plannerNeedsConciergeBeforeQuote: "Дождитесь ручной проверки маршрута менеджером.",
    plannerCommitmentStale: "Маршрут изменился. Менеджеру нужно заново зафиксировать условия.",
    holdTitle: "Удержание наличия по маршруту",
    holdHint:
      "Каждый интервал удерживается отдельно. Наличие подтверждает только менеджер; автоматического подтверждения нет.",
    holdPreparing: "Создаём удержания…",
    holdHeld: "Интервалы удержаны, требуется подтверждение менеджера",
    holdConfirming: "Менеджер подтверждает каждый интервал…",
    holdConfirmed: "Наличие подтверждено менеджером",
    holdExpired: "Удержание истекло — нужна новая проверка",
    holdReleased: "Удержание освобождено",
    legs: "интервалов",
    holdUntil: "Действует до",
    createHold: "Удержать интервалы",
    confirmHold: "Подтвердить наличие",
    releaseHold: "Освободить удержание",
    holdTtl: "Срок удержания (мин.)",
    holdRequiredBeforeQuote:
      "Перед условиями менеджеру нужно подтвердить удержание всех интервалов маршрута.",
    holdInProgress:
      "Операция с удержанием ещё выполняется. Обновите страницу через несколько секунд.",
    holdNotFound: "Активное удержание не найдено.",
  },
  en: {
    eyebrow: "Your request",
    title: "One protected place for every next step",
    intro:
      "Your request, confirmed terms and next actions are versioned. We never guess a price or availability.",
    profile: "Profile",
    profileName: "Profile name",
    city: "City",
    date: "Requested date",
    today: "Today",
    tomorrow: "Tomorrow",
    saturday: "Saturday",
    duration: "Duration",
    language: "Language",
    notes: "Notes",
    create: "Send request",
    signin: "Open the request in the Telegram app so it is saved to your account.",
    received: "Request received",
    clarification: "Clarification needed",
    matching: "Matching options",
    availability: "Checking availability",
    quote: "Terms ready",
    payment: "Awaiting payment",
    confirmed: "Confirmed",
    completed: "Completed",
    cancelled: "Cancelled",
    cancel: "Cancel request",
    cancelConfirm: "Cancel this private request?",
    emptyCommitments: "No confirmed terms yet. A manager will add them here.",
    ledger: "Terms history",
    current: "Current version",
    superseded: "Previous version",
    polling: "Refreshing status…",
    retry: "Retry",
    error: "The request is temporarily unavailable. Refresh the page in a minute.",
    rateLimited: "Too many new requests in a row. Please try again in a few minutes.",
    disabled: "Online requests are not available to everyone yet. Message the manager in Telegram.",
    manager: "Manager mode",
    transition: "Move to",
    addCommitment: "Record terms",
    availabilityState: "Availability",
    unconfirmed: "Unconfirmed",
    available: "Confirmed",
    unavailable: "Unavailable",
    amount: "Amount in minor units",
    currency: "Currency",
    paymentReference: "Payment reference",
    paymentVerified: "Payment verified by manager",
    validUntil: "Terms valid until",
    managerNotes: "Manager note",
    saved: "Saved",
    noAmount: "No amount provided",
    noPayment: "Payment not confirmed",
    unavailableAvailability: "Availability not confirmed",
    multiCity: "Multi-city itinerary",
    planOptional:
      "Optional. Add cities and exact time windows; we check timing only, never availability automatically.",
    addLeg: "Add city",
    removeLeg: "Remove city",
    legStart: "Start",
    legEnd: "End",
    saveItinerary: "Save itinerary",
    clearItinerary: "Remove itinerary",
    closePlanner: "Close editor",
    plannerReady: "The itinerary timing is coherent",
    plannerNeedsConcierge: "A concierge must review this itinerary",
    plannerConflict: "The itinerary contains a conflict",
    plannerNoAvailability:
      "This does not confirm availability. A manager checks each city separately.",
    plannerReview: "Itinerary reviewed by manager",
    plannerReviewHint: "Allow terms after the itinerary has been reviewed manually",
    serviceContractTitle: "Formats included in these terms",
    serviceContractHint:
      "This is the version captured when the terms were recorded. Later catalogue edits do not rewrite it.",
    plannerUpdated: "Itinerary updated",
    plannerIssueEmpty: "Add at least one time window.",
    plannerIssueUnknownCity: "A city is not in the project's geography.",
    plannerIssueInvalidTimestamp: "Every city needs a valid date and time.",
    plannerIssueInvalidRange: "The end must be after the start.",
    plannerIssueOverlap: "Time windows overlap.",
    plannerIssueTransfer: "There is not enough transfer time between cities.",
    plannerIssueTimezone: "The time zone does not match the selected city.",
    rescueMoveLater: "Move the next time window later.",
    rescueConfirmTransfer: "A manager must confirm the transfer between cities.",
    rescueChooseOneCity: "Choose one city or fix the time windows.",
    rescueTitle: "Next options",
    plannerConflictBeforeQuote: "Fix the itinerary conflict before preparing terms.",
    plannerNeedsConciergeBeforeQuote: "Wait for a manager to review the itinerary.",
    plannerCommitmentStale: "The itinerary changed. A manager must record terms again.",
    holdTitle: "Availability hold for this itinerary",
    holdHint:
      "Each time window is held separately. Only a manager confirms availability; nothing is auto-confirmed.",
    holdPreparing: "Creating holds…",
    holdHeld: "Time windows held; manager confirmation is required",
    holdConfirming: "Manager is confirming every time window…",
    holdConfirmed: "Availability confirmed by manager",
    holdExpired: "The hold expired — a new check is required",
    holdReleased: "The hold was released",
    legs: "legs",
    holdUntil: "Valid until",
    createHold: "Hold time windows",
    confirmHold: "Confirm availability",
    releaseHold: "Release hold",
    holdTtl: "Hold duration (minutes)",
    holdRequiredBeforeQuote:
      "Before terms, a manager must confirm the hold for every itinerary window.",
    holdInProgress: "The hold operation is still running. Refresh the page in a few seconds.",
    holdNotFound: "No active hold was found.",
  },
  ar: {
    eyebrow: "طلبك",
    title: "كل خطوة مهمة في مكان آمن",
    intro: "يتم حفظ الطلب والشروط المؤكدة والإجراءات التالية بإصدارات. لا نخمن السعر أو التوفر.",
    profile: "الملف",
    profileName: "اسم الملف",
    city: "المدينة",
    date: "التاريخ المطلوب",
    today: "اليوم",
    tomorrow: "غدًا",
    saturday: "السبت",
    duration: "المدة",
    language: "اللغة",
    notes: "ملاحظات",
    create: "إرسال الطلب",
    signin: "افتح الطلب في تطبيق Telegram ليُحفظ في حسابك.",
    received: "تم استلام الطلب",
    clarification: "نحتاج توضيحاً",
    matching: "نبحث عن الخيارات",
    availability: "نتحقق من التوفر",
    quote: "الشروط جاهزة",
    payment: "بانتظار الدفع",
    confirmed: "تم التأكيد",
    completed: "اكتمل",
    cancelled: "ملغى",
    cancel: "إلغاء الطلب",
    cancelConfirm: "إلغاء هذا الطلب الخاص؟",
    emptyCommitments: "لا توجد شروط مؤكدة بعد. سيضيفها المدير هنا.",
    ledger: "سجل الشروط",
    current: "الإصدار الحالي",
    superseded: "الإصدار السابق",
    polling: "يتم تحديث الحالة…",
    retry: "إعادة المحاولة",
    error: "الطلب غير متاح مؤقتاً. حدّث الصفحة بعد دقيقة.",
    rateLimited: "طلبات جديدة كثيرة متتالية. حاول مرة أخرى بعد بضع دقائق.",
    disabled: "الطلب عبر الإنترنت غير متاح للجميع بعد. راسل المدير في Telegram.",
    manager: "وضع المدير",
    transition: "الانتقال إلى",
    addCommitment: "تسجيل الشروط",
    availabilityState: "التوفر",
    unconfirmed: "غير مؤكد",
    available: "مؤكد",
    unavailable: "غير متاح",
    amount: "المبلغ بالوحدات الصغرى",
    currency: "العملة",
    paymentReference: "مرجع الدفع",
    paymentVerified: "تم التحقق من الدفع",
    validUntil: "الشروط سارية حتى",
    managerNotes: "ملاحظة المدير",
    saved: "تم الحفظ",
    noAmount: "لم يتم تحديد المبلغ",
    noPayment: "لم يتم تأكيد الدفع",
    unavailableAvailability: "لم يتم تأكيد التوفر",
    multiCity: "مسار متعدد المدن",
    planOptional:
      "اختياري. أضف المدن والفترات الزمنية الدقيقة؛ نتحقق من التوقيت فقط ولا نؤكد التوفر تلقائياً.",
    addLeg: "إضافة مدينة",
    removeLeg: "إزالة المدينة",
    legStart: "البداية",
    legEnd: "النهاية",
    saveItinerary: "حفظ المسار",
    clearItinerary: "إزالة المسار",
    closePlanner: "إغلاق المحرر",
    plannerReady: "التوقيت العام للمسار متناسق",
    plannerNeedsConcierge: "يحتاج المسار إلى مراجعة الكونسيرج",
    plannerConflict: "يوجد تعارض في المسار",
    plannerNoAvailability: "هذا لا يؤكد التوفر. سيتحقق المدير من كل مدينة بشكل منفصل.",
    plannerReview: "تمت مراجعة المسار من المدير",
    plannerReviewHint: "السماح بالانتقال إلى الشروط بعد المراجعة اليدوية للمسار",
    serviceContractTitle: "الأشكال المثبتة في الشروط",
    serviceContractHint: "هذه هي نسخة الشروط وقت التثبيت. لا تغيّرها تعديلات الكتالوج اللاحقة.",
    plannerUpdated: "تم تحديث المسار",
    plannerIssueEmpty: "أضف فترة زمنية واحدة على الأقل.",
    plannerIssueUnknownCity: "إحدى المدن غير موجودة في جغرافية المشروع.",
    plannerIssueInvalidTimestamp: "تحتاج كل مدينة إلى تاريخ ووقت صالحين.",
    plannerIssueInvalidRange: "يجب أن تكون النهاية بعد البداية.",
    plannerIssueOverlap: "الفترات الزمنية متداخلة.",
    plannerIssueTransfer: "الوقت بين المدن غير كافٍ للتنقل.",
    plannerIssueTimezone: "المنطقة الزمنية لا تطابق المدينة المحددة.",
    rescueMoveLater: "انقل الفترة الزمنية التالية إلى وقت لاحق.",
    rescueConfirmTransfer: "يجب على المدير تأكيد الانتقال بين المدن.",
    rescueChooseOneCity: "اختر مدينة واحدة أو أصلح الفترات الزمنية.",
    rescueTitle: "الخيارات التالية",
    plannerConflictBeforeQuote: "أصلح تعارض المسار قبل إعداد الشروط.",
    plannerNeedsConciergeBeforeQuote: "انتظر مراجعة المدير للمسار.",
    plannerCommitmentStale: "تغير المسار. يجب على المدير تسجيل الشروط مرة أخرى.",
    holdTitle: "حجز التوفر لهذا المسار",
    holdHint: "يتم حجز كل فترة بشكل منفصل. المدير فقط يؤكد التوفر؛ لا يوجد تأكيد تلقائي.",
    holdPreparing: "جارٍ إنشاء الحجوزات…",
    holdHeld: "تم حجز الفترات وتحتاج إلى تأكيد المدير",
    holdConfirming: "يؤكد المدير كل فترة…",
    holdConfirmed: "أكد المدير التوفر",
    holdExpired: "انتهى الحجز — يلزم فحص جديد",
    holdReleased: "تم تحرير الحجز",
    legs: "فترات",
    holdUntil: "صالح حتى",
    createHold: "حجز الفترات",
    confirmHold: "تأكيد التوفر",
    releaseHold: "تحرير الحجز",
    holdTtl: "مدة الحجز (بالدقائق)",
    holdRequiredBeforeQuote: "قبل إعداد الشروط، يجب على المدير تأكيد حجز كل فترات المسار.",
    holdInProgress: "لا تزال عملية الحجز قيد التنفيذ. حدّث الغرفة بعد بضع ثوانٍ.",
    holdNotFound: "لم يتم العثور على حجز نشط.",
  },
} as const;

type Copy = (typeof COPY)[keyof typeof COPY];

const ACTION_LABELS: Record<CaseActionCode, { ru: string; en: string; ar: string }> = {
  review_trust: {
    ru: "Проверить доверие профиля",
    en: "Review profile trust",
    ar: "راجع موثوقية الملف",
  },
  review_consent: { ru: "Проверить согласие", en: "Review consent", ar: "راجع الموافقة" },
  review_availability: { ru: "Проверить наличие", en: "Review availability", ar: "راجع التوفر" },
  review_services: {
    ru: "Проверить форматы услуг",
    en: "Review service formats",
    ar: "راجع صيغ الخدمات",
  },
  review_planner: { ru: "Проверить маршрут", en: "Review itinerary", ar: "راجع المسار" },
  create_hold: {
    ru: "Создать удержание наличия",
    en: "Create an availability hold",
    ar: "أنشئ حجز التوفر",
  },
  confirm_hold: {
    ru: "Подтвердить удержание",
    en: "Confirm the availability hold",
    ar: "أكد حجز التوفر",
  },
  renew_commitment: { ru: "Обновить условия", en: "Renew the commitment", ar: "حدّث الالتزام" },
  review_payment: { ru: "Проверить оплату", en: "Review payment", ar: "راجع الدفع" },
  clarify_request: { ru: "Уточнить запрос", en: "Clarify the request", ar: "وضّح الطلب" },
  start_matching: { ru: "Начать подбор", en: "Start matching", ar: "ابدأ المطابقة" },
  check_availability: {
    ru: "Проверить доступность",
    en: "Check availability",
    ar: "تحقق من التوفر",
  },
  prepare_quote: { ru: "Подготовить условия", en: "Prepare the terms", ar: "حضّر الشروط" },
  request_payment: { ru: "Запросить оплату", en: "Request payment", ar: "اطلب الدفع" },
  confirm_request: { ru: "Подтвердить запрос", en: "Confirm the request", ar: "أكد الطلب" },
  complete_request: { ru: "Завершить запрос", en: "Complete the request", ar: "أكمل الطلب" },
  no_action: { ru: "Действий не требуется", en: "No action required", ar: "لا يلزم إجراء" },
};
const ACTION_SECTION_LABEL = {
  ru: "Следующее действие оператора",
  en: "Operational next action",
  ar: "الإجراء التشغيلي التالي",
} as const;

const WORK_PLAN_COPY: Record<
  WorkActionCode,
  Record<"ru" | "en" | "ar", { title: string; description: string }>
> = {
  request_clarification: {
    ru: { title: "Нужно уточнение", description: "Добавьте недостающие детали запроса." },
    en: { title: "Clarification needed", description: "Add the missing request details." },
    ar: { title: "مطلوب توضيح", description: "أضف تفاصيل الطلب الناقصة." },
  },
  review_contradiction: {
    ru: {
      title: "Нужна проверка данных",
      description: "Менеджер проверит противоречивые сведения.",
    },
    en: { title: "Review needed", description: "A manager will review conflicting information." },
    ar: { title: "مطلوب مراجعة", description: "سيراجع المدير المعلومات المتعارضة." },
  },
  show_options: {
    ru: {
      title: "Показать варианты",
      description: "Просмотрите доступные варианты без создания удержания.",
    },
    en: { title: "See options", description: "Review available options without creating a hold." },
    ar: { title: "عرض الخيارات", description: "راجع الخيارات المتاحة من دون إنشاء حجز." },
  },
  request_disclosure: {
    ru: { title: "Нужна проверка доверия", description: "Менеджер обновит необходимую проверку." },
    en: {
      title: "Verification review",
      description: "A manager will refresh the required verification.",
    },
    ar: { title: "مراجعة التحقق", description: "سيحدّث المدير عملية التحقق المطلوبة." },
  },
  pay: {
    ru: {
      title: "Оплатить по зафиксированным условиям",
      description: "Используйте только действующую сумму и ссылку платежа.",
    },
    en: {
      title: "Pay against locked terms",
      description: "Use only the current amount and payment reference.",
    },
    ar: {
      title: "الدفع وفق الشروط المثبتة",
      description: "استخدم المبلغ ومرجع الدفع الحاليين فقط.",
    },
  },
  confirm: {
    ru: {
      title: "Подтвердить запрос",
      description: "Перед подтверждением менеджер повторно проверит текущие условия.",
    },
    en: {
      title: "Confirm request",
      description: "The manager will re-check the current terms before confirming.",
    },
    ar: { title: "تأكيد الطلب", description: "سيعيد المدير التحقق من الشروط الحالية قبل التأكيد." },
  },
  cancel: {
    ru: {
      title: "Отменить запрос",
      description: "Отменяйте только если текущие условия больше не подходят.",
    },
    en: {
      title: "Cancel request",
      description: "Cancel only if the current terms no longer work.",
    },
    ar: { title: "إلغاء الطلب", description: "ألغِ الطلب فقط إذا لم تعد الشروط الحالية مناسبة." },
  },
  contact_manager: {
    ru: {
      title: "Связаться с консьержем",
      description: "Менеджеру нужно проверить текущее состояние.",
    },
    en: { title: "Contact concierge", description: "A manager needs to review the current state." },
    ar: { title: "التواصل مع الكونسيرج", description: "يحتاج المدير إلى مراجعة الحالة الحالية." },
  },
  no_action: {
    ru: {
      title: "Действий не требуется",
      description: "Для этого запроса сейчас нет ожидаемого шага.",
    },
    en: { title: "No action needed", description: "There is no pending action for this request." },
    ar: { title: "لا يلزم إجراء", description: "لا يوجد إجراء معلّق لهذا الطلب." },
  },
};

const WORK_PLAN_SECTION_LABEL = {
  ru: "Безопасный следующий шаг",
  en: "Safe next step",
  ar: "الخطوة الآمنة التالية",
} as const;

function workPlanCopy(plan: StateDerivedWorkProjection, locale: "ru" | "en" | "ar") {
  return WORK_PLAN_COPY[plan.primary.code][locale];
}

function actionLabel(code: CaseActionCode, locale: "ru" | "en" | "ar"): string {
  return ACTION_LABELS[code][locale] ?? ACTION_LABELS[code].en;
}

type ManagerForm = {
  city: string;
  date: string;
  duration: string;
  availability: "unconfirmed" | "confirmed" | "unavailable";
  amount: string;
  currency: string;
  paymentReference: string;
  paymentVerified: boolean;
  validUntil: string;
  notes: string;
  plannerAcknowledged: boolean;
};

// Mirrors ITINERARY_EDITABLE_STATES on the server: after a quote the route is
// part of what was offered, so the editor is not offered any more.
const ITINERARY_EDITABLE: readonly RequestRoomState[] = [
  "received",
  "clarification",
  "matching",
  "availability",
];

type ItineraryDraftLeg = {
  citySlug: string;
  startAt: string;
  endAt: string;
};

function cityName(slug: string, locale: keyof typeof COPY): string {
  const city = getCity(slug);
  return city?.[locale] ?? slug;
}

function cityOffset(slug: string): string {
  const timezone = getCity(slug)?.timezone ?? "GMT+0";
  const match = timezone.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/i);
  if (!match) return "+00:00";
  return `${match[1]}${String(Number(match[2])).padStart(2, "0")}:${match[3] ?? "00"}`;
}

function localDateTimeToZonedIso(slug: string, value: string): string {
  return value ? `${value}:00${cityOffset(slug)}` : "";
}

function zonedIsoToLocal(value: string): string {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) ? value.slice(0, 16) : "";
}

function draftToItinerary(draft: ItineraryDraftLeg[]): MultiCityPlannerInput | null {
  if (!draft.length || draft.some((leg) => !leg.citySlug || !leg.startAt || !leg.endAt))
    return null;
  return {
    legs: draft.map((leg) => ({
      citySlug: leg.citySlug,
      startAt: localDateTimeToZonedIso(leg.citySlug, leg.startAt),
      endAt: localDateTimeToZonedIso(leg.citySlug, leg.endAt),
    })),
    defaultTransferBufferMinutes: 120,
  };
}

function itineraryToDraft(
  itinerary: MultiCityPlannerInput | null | undefined,
): ItineraryDraftLeg[] {
  return (itinerary?.legs ?? []).map((leg) => ({
    citySlug: leg.citySlug,
    startAt: zonedIsoToLocal(leg.startAt),
    endAt: zonedIsoToLocal(leg.endAt),
  }));
}

function makeIdempotencyKey(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`;
  return `${prefix}-${random}`;
}

function errorText(result: RequestRoomResult, T: Copy): string {
  if (result.ok) return "";
  if (result.reason === "disabled") return T.disabled;
  if (result.reason === "unauthorized") return T.signin;
  if (result.reason === "rate_limited") return T.rateLimited;
  if (result.reason === "planner_conflict") return T.plannerConflictBeforeQuote;
  if (result.reason === "planner_needs_concierge") return T.plannerNeedsConciergeBeforeQuote;
  if (result.reason === "planner_commitment_stale") return T.plannerCommitmentStale;
  if (result.reason === "availability_hold_required") return T.holdRequiredBeforeQuote;
  if (result.reason === "availability_hold_stale") return T.holdExpired;
  if (result.reason === "availability_hold_in_progress") return T.holdInProgress;
  if (result.reason === "availability_hold_not_found") return T.holdNotFound;
  return T.error;
}

function stateLabel(state: RequestRoomState, T: Copy): string {
  return T[state];
}

function RequestShell({ children }: { children: ReactNode }) {
  return <section className="container-narrow pt-8 md:pt-16 pb-20">{children}</section>;
}

export function RequestRoomEntry() {
  const { locale } = useI18n();
  const T = COPY[locale];
  const { initData, ready } = useChatAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({
    profileId: null as string | null,
    profileName: "",
    city: CITIES[0]?.slug ?? "",
    date: "",
    duration: "",
    language: "",
    notes: "",
  });
  const [plannerEnabled, setPlannerEnabled] = useState(false);
  const [plannerDraft, setPlannerDraft] = useState<ItineraryDraftLeg[]>([
    { citySlug: CITIES[0]?.slug ?? "dubai", startAt: "", endAt: "" },
  ]);
  // Only cities with profiles; the untouched defaults move to the first of them.
  const [cityTouched, setCityTouched] = useState(false);
  const cityChoices = useLiveCities(cityTouched ? form.city : null);
  const firstLive = cityChoices[0]?.slug;
  useEffect(() => {
    if (cityTouched || !firstLive || cityChoices.some((c) => c.slug === form.city)) return;
    setForm((f) => ({ ...f, city: firstLive }));
    setPlannerDraft((d) =>
      d.length === 1 && !d[0].startAt && !d[0].endAt ? [{ ...d[0], citySlug: firstLive }] : d,
    );
  }, [cityTouched, firstLive, cityChoices, form.city]);
  // Profiles in the chosen city, offered as chips instead of typing a name.
  const { profiles: catalog } = useCatalog();
  const cityProfiles = catalog.filter((p) => profileMatchesCity(p, form.city)).slice(0, 12);
  const create = useMutation({
    mutationFn: () =>
      requestRoomCreate({
        data: {
          initData,
          idempotencyKey: makeIdempotencyKey("room"),
          ...(() => {
            const itinerary = plannerEnabled ? draftToItinerary(plannerDraft) : null;
            return {
              snapshot: {
                profileId: form.profileId,
                profileName: form.profileName,
                city: cityName(form.city, locale),
                date: form.date || null,
                duration: form.duration || null,
                language: form.language || null,
                notes: form.notes || null,
                locale,
                itinerary,
              },
            };
          })(),
        },
      }),
    onSuccess: (result) => {
      if (result.ok) {
        haptic.success();
        void nav({ to: "/request-room/$requestId", params: { requestId: result.room.id } });
      } else haptic.error();
    },
  });

  return (
    <RequestShell>
      <div className="request-room-entry-heading">
        <p className="meta text-ink-muted">{T.eyebrow}</p>
        <h1 className="mt-3 display-lg text-ink">{T.title}</h1>
        <p className="mt-3 lede max-w-xl">{T.intro}</p>
        <ol className="request-room-entry-steps" aria-label={T.eyebrow}>
          {[T.profile, T.multiCity, T.notes].map((step, index) => (
            <li key={step}>
              <span>{index + 1}</span>
              {step}
            </li>
          ))}
        </ol>
      </div>
      {!ready ? (
        <Loading />
      ) : (
        <form
          className="request-room-entry-form mt-6 space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          {/* City first, as one-tap chips: it narrows the profiles offered below. */}
          <QuickPick
            label={T.city}
            value={form.city}
            options={cityChoices.map((city) => ({
              value: city.slug,
              label: cityName(city.slug, locale),
            }))}
            onPick={(city) => {
              setCityTouched(true);
              setForm({ ...form, city });
            }}
          />
          <div>
            <Field
              label={T.profileName}
              value={form.profileName}
              required
              // Typed by hand: no longer tied to a catalogue profile.
              onChange={(v) => setForm({ ...form, profileName: v, profileId: null })}
            />
            {cityProfiles.length > 0 && (
              <QuickPick
                value={form.profileId ?? ""}
                options={cityProfiles.map((p) => ({ value: p.id, label: p.name }))}
                onPick={(id) => {
                  const p = cityProfiles.find((x) => x.id === id);
                  if (p) setForm({ ...form, profileId: p.id, profileName: p.name });
                }}
              />
            )}
          </div>
          <div>
            <Field
              label={T.date}
              type="date"
              min={todayKey()}
              value={form.date}
              onChange={(v) => setForm({ ...form, date: v })}
            />
            {/* The usual answers are today, tomorrow or the coming weekend. */}
            <QuickPick
              value={form.date}
              options={quickDates(T)}
              onPick={(date) => setForm({ ...form, date: form.date === date ? "" : date })}
            />
          </div>
          <Field
            label={T.duration}
            value={form.duration}
            onChange={(v) => setForm({ ...form, duration: v })}
          />
          {/* Common answers one tap away; stored in Russian for the managers. */}
          <QuickPick
            value={form.duration}
            options={DURATIONS.map((d) => ({
              value: DURATION_LABEL[d].ru,
              label: DURATION_LABEL[d][locale],
            }))}
            onPick={(duration) =>
              setForm({ ...form, duration: form.duration === duration ? "" : duration })
            }
          />
          <Field
            label={T.language}
            value={form.language}
            onChange={(v) => setForm({ ...form, language: v })}
          />
          <QuickPick
            value={form.language}
            options={LANGUAGES.slice(0, 5).map((l) => ({
              value: l,
              label: languageLabel(l, locale),
            }))}
            onPick={(language) =>
              setForm({ ...form, language: form.language === language ? "" : language })
            }
          />
          <label className="block text-sm text-ink-2">
            <span className="mb-2 block">{T.notes}</span>
            <textarea
              className="input min-h-28 w-full resize-y"
              maxLength={2000}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </label>
          <label className="flex items-center gap-3 border border-line rounded-2xl bg-paper p-4 text-sm text-ink-2">
            <input
              className="h-5 w-5 shrink-0 accent-[var(--brand)]"
              type="checkbox"
              checked={plannerEnabled}
              onChange={(event) => {
                const on = event.target.checked;
                setPlannerEnabled(on);
                // Start the route where the request is, not in a fixed city.
                if (on && plannerDraft.every((leg) => !leg.startAt && !leg.endAt))
                  setPlannerDraft(plannerDraft.map((leg) => ({ ...leg, citySlug: form.city })));
              }}
            />
            <span>
              <span className="block font-medium text-ink">{T.multiCity}</span>
              <span className="mt-1 block text-xs text-ink-muted">{T.planOptional}</span>
            </span>
          </label>
          {plannerEnabled && (
            <PlannerEditor
              T={T}
              locale={locale}
              draft={plannerDraft}
              setDraft={setPlannerDraft}
              defaultCity={form.city}
            />
          )}
          {create.data && !create.data.ok && <ErrorBox text={errorText(create.data, T)} />}
          {create.error && <ErrorBox text={T.error} />}
          <button className="btn-primary w-full" disabled={create.isPending} type="submit">
            {create.isPending ? (
              <LoaderCircle className="mx-auto h-4 w-4 animate-spin" />
            ) : (
              T.create
            )}
          </button>
        </form>
      )}
    </RequestShell>
  );
}

export function RequestRoom({ requestId }: { requestId: string }) {
  const { locale } = useI18n();
  const T = COPY[locale];
  const { initData, ready } = useChatAuth();
  const qc = useQueryClient();
  const key = ["request-room", requestId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => requestRoomGet({ data: { initData, requestId } }),
    enabled: ready,
    retry: false,
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
  const room = query.data?.ok ? query.data.room : null;
  const manager = query.data?.ok && query.data.viewer === "manager";
  const [plannerDraft, setPlannerDraft] = useState<ItineraryDraftLeg[]>([]);
  const [plannerEditorOpen, setPlannerEditorOpen] = useState(false);
  useEffect(() => {
    if (room?.snapshot.itinerary && !plannerEditorOpen) {
      setPlannerDraft(itineraryToDraft(room.snapshot.itinerary));
    }
  }, [plannerEditorOpen, room?.id, room?.snapshot.itinerary, room?.version]);
  const cancel = useMutation({
    mutationFn: () =>
      requestRoomTransition({
        data: {
          initData,
          requestId,
          to: "cancelled",
          expectedVersion: room?.version ?? 0,
          idempotencyKey: makeIdempotencyKey("cancel"),
        },
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
  });
  const move = useMutation({
    mutationFn: (to: RequestRoomState) =>
      requestRoomTransition({
        data: {
          initData,
          requestId,
          to,
          expectedVersion: room?.version ?? 0,
          idempotencyKey: makeIdempotencyKey(`transition-${to}`),
        },
      }),
    onSuccess: (result) => {
      if (result.ok) haptic.success();
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const updateItinerary = useMutation({
    mutationFn: (itinerary: MultiCityPlannerInput | null) =>
      requestRoomItinerary({
        data: {
          initData,
          requestId,
          itinerary,
          expectedVersion: room?.version ?? 0,
          idempotencyKey: makeIdempotencyKey("itinerary"),
        },
      }),
    onSuccess: (result) => {
      if (result.ok) {
        haptic.success();
        setPlannerEditorOpen(false);
        void qc.invalidateQueries({ queryKey: key });
      }
    },
  });
  const [commitmentForm, setCommitmentForm] = useState<ManagerForm>({
    city: "",
    date: "",
    duration: "",
    availability: "unconfirmed" as "unconfirmed" | "confirmed" | "unavailable",
    amount: "",
    currency: "",
    paymentReference: "",
    paymentVerified: false,
    validUntil: "",
    notes: "",
    plannerAcknowledged: false,
  });
  const commit = useMutation({
    mutationFn: () =>
      requestRoomCommitment({
        data: {
          initData,
          requestId,
          expectedVersion: room?.version ?? 0,
          idempotencyKey: makeIdempotencyKey("commitment"),
          city: commitmentForm.city || null,
          date: commitmentForm.date || null,
          duration: commitmentForm.duration || null,
          availability: commitmentForm.availability,
          amountMinor: commitmentForm.amount ? Number(commitmentForm.amount) : null,
          currency: commitmentForm.currency || null,
          paymentReference: commitmentForm.paymentReference || null,
          paymentVerifiedAt: commitmentForm.paymentVerified ? new Date().toISOString() : null,
          validUntil: commitmentForm.validUntil
            ? new Date(commitmentForm.validUntil).toISOString()
            : null,
          notes: commitmentForm.notes || null,
          plannerAcknowledged: commitmentForm.plannerAcknowledged,
        },
      }),
    onSuccess: (result) => {
      if (result.ok) {
        haptic.success();
        void qc.invalidateQueries({ queryKey: key });
      }
    },
  });
  const [holdTtlMinutes, setHoldTtlMinutes] = useState("5");
  const createHold = useMutation({
    mutationFn: () =>
      requestRoomAvailabilityHold({
        data: {
          initData,
          requestId,
          expectedVersion: room?.version ?? 0,
          idempotencyKey: makeIdempotencyKey("availability-hold"),
          holdTtlMinutes: Number(holdTtlMinutes) || 5,
        },
      }),
    onSuccess: (result) => {
      if (result.ok) haptic.success();
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const confirmHold = useMutation({
    mutationFn: () =>
      requestRoomAvailabilityConfirm({
        data: {
          initData,
          requestId,
          expectedVersion: room?.version ?? 0,
          idempotencyKey: makeIdempotencyKey("availability-confirm"),
          confirmationTtlMinutes: 15,
        },
      }),
    onSuccess: (result) => {
      if (result.ok) haptic.success();
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const releaseHold = useMutation({
    mutationFn: () =>
      requestRoomAvailabilityRelease({
        data: {
          initData,
          requestId,
          expectedVersion: room?.version ?? 0,
          idempotencyKey: makeIdempotencyKey("availability-release"),
        },
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
  });

  if (!ready || query.isPending)
    return (
      <RequestShell>
        <Loading />
      </RequestShell>
    );
  if (query.isError)
    return (
      <RequestShell>
        <ErrorState text={T.error} onRetry={() => void query.refetch()} T={T} />
      </RequestShell>
    );
  if (!query.data?.ok)
    return (
      <RequestShell>
        <ErrorState
          text={errorText(query.data ?? { ok: false, reason: "unavailable" }, T)}
          onRetry={() => void query.refetch()}
          T={T}
        />
      </RequestShell>
    );
  if (!room)
    return (
      <RequestShell>
        <ErrorState text={T.error} onRetry={() => void query.refetch()} T={T} />
      </RequestShell>
    );

  const targets = transitionTargets(room.state, room);
  const active = room.commitments.find((item) => item.status === "active") ?? null;
  const actionPlan =
    manager && query.data.truth && "actionPlan" in query.data.truth
      ? query.data.truth.actionPlan
      : null;
  const workPlan: StateDerivedWorkProjection | null = query.data.truth?.workPlan ?? null;
  const nextStep = workPlan ? workPlanCopy(workPlan, locale) : null;
  return (
    <RequestShell>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="meta text-ink-muted">{T.eyebrow}</p>
          <h1 className="mt-3 display-md text-ink">
            {/* The request is about this profile: one tap back to it. */}
            {room.snapshot.profileId ? (
              <Link
                to="/profiles/$id"
                params={{ id: room.snapshot.profileId }}
                className="underline decoration-gold-line underline-offset-[6px] hover:text-brand-2"
              >
                {room.snapshot.profileName}
              </Link>
            ) : (
              room.snapshot.profileName
            )}
          </h1>
          <p className="mt-2 text-sm text-ink-muted">
            {room.snapshot.city}
            {room.snapshot.date ? ` · ${room.snapshot.date}` : ""}
          </p>
        </div>
        {query.isFetching && (
          <span className="inline-flex items-center gap-2 text-xs text-ink-muted" role="status">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            {T.polling}
          </span>
        )}
      </div>
      <div className="mt-8 flex flex-wrap items-center gap-2" aria-label={T.eyebrow}>
        <span className="rounded-full bg-ink px-3 py-1.5 text-xs text-paper">
          {stateLabel(room.state, T)}
        </span>
        <span className="text-xs text-ink-muted">v{room.version}</span>
      </div>
      {actionPlan && (
        <section
          className="mt-5 border border-gold-line rounded-2xl bg-brand-tint/20 px-4 py-3"
          aria-label={ACTION_SECTION_LABEL[locale]}
        >
          <p className="meta text-brand-2">{ACTION_SECTION_LABEL[locale]}</p>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm text-ink">
              {actionLabel(actionPlan.primary.code, locale)}
            </strong>
            <span className="text-xs text-ink-muted">v{actionPlan.version}</span>
          </div>
        </section>
      )}
      {workPlan && nextStep && (
        <section
          className="mt-5 border border-line rounded-2xl bg-paper-2/40 px-4 py-3"
          aria-label={WORK_PLAN_SECTION_LABEL[locale]}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="meta text-ink-muted">{WORK_PLAN_SECTION_LABEL[locale]}</p>
              <strong className="mt-1 block text-sm text-ink">{nextStep.title}</strong>
              <p className="mt-1 text-xs leading-relaxed text-ink-muted">{nextStep.description}</p>
            </div>
            <span className="shrink-0 rounded-full border border-line px-2.5 py-1 text-xs text-ink-muted">
              v{workPlan.caseVersion}
            </span>
          </div>
        </section>
      )}
      {(room.planner || plannerEditorOpen) && (
        <section className="mt-8 border border-line rounded-2xl bg-paper-2/40 p-5 md:p-7">
          {room.planner && <PlannerStatus planner={room.planner} T={T} locale={locale} />}
          {ITINERARY_EDITABLE.includes(room.state) && (
            <button
              className="btn-secondary mt-5"
              onClick={() => setPlannerEditorOpen((open) => !open)}
              type="button"
            >
              {plannerEditorOpen ? T.closePlanner : T.multiCity}
            </button>
          )}
          {plannerEditorOpen && (
            <PlannerEditor
              T={T}
              locale={locale}
              draft={plannerDraft}
              setDraft={setPlannerDraft}
              defaultCity={citySlugOf(room.snapshot.city)}
              onSave={() => {
                const itinerary = draftToItinerary(plannerDraft);
                if (itinerary) updateItinerary.mutate(itinerary);
              }}
              onClear={() => updateItinerary.mutate(null)}
              pending={updateItinerary.isPending}
              canClear={Boolean(room.snapshot.itinerary)}
            />
          )}
        </section>
      )}
      {!room.planner &&
        !plannerEditorOpen &&
        room.state !== "completed" &&
        room.state !== "cancelled" && (
          <section className="mt-8 border border-line rounded-2xl bg-paper-2/40 p-5 md:p-7">
            <p className="text-sm leading-relaxed text-ink-2">{T.planOptional}</p>
            <button
              className="btn-secondary mt-5"
              onClick={() => setPlannerEditorOpen(true)}
              type="button"
            >
              {T.multiCity}
            </button>
          </section>
        )}
      {room.planner && (
        <AvailabilityHoldPanel
          T={T}
          manager={Boolean(manager)}
          room={room}
          active={active}
          holdTtlMinutes={holdTtlMinutes}
          setHoldTtlMinutes={setHoldTtlMinutes}
          onCreate={() => createHold.mutate()}
          onConfirm={() => confirmHold.mutate()}
          onRelease={() => releaseHold.mutate()}
          pending={createHold.isPending || confirmHold.isPending || releaseHold.isPending}
        />
      )}
      <div className="mt-8 border border-line rounded-2xl bg-paper-2/40 p-5 md:p-7">
        <div className="flex items-start gap-3">
          <Shield className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
          <p className="text-sm leading-relaxed text-ink-2">{T.intro}</p>
        </div>
        {active ? (
          <CommitmentCard commitment={active} T={T} locale={locale} current />
        ) : (
          <p className="mt-7 text-sm leading-relaxed text-ink-muted">{T.emptyCommitments}</p>
        )}
      </div>
      {/* With nothing confirmed yet the card above already says so: an empty
          ledger under it only repeated the same sentence. */}
      {room.commitments.length > 0 && (
        <section className="mt-8">
          <h2 className="serif text-2xl text-ink">{T.ledger}</h2>
          <div className="mt-4 space-y-3">
            {room.commitments.map((item) => (
              <CommitmentCard
                key={item.version}
                commitment={item}
                T={T}
                locale={locale}
                current={item.status === "active"}
              />
            ))}
          </div>
        </section>
      )}
      <div className="mt-8 flex flex-wrap gap-3">
        {room.state !== "completed" && room.state !== "cancelled" && (
          <button
            className="btn-secondary"
            disabled={cancel.isPending}
            onClick={() => void confirmAction(T.cancelConfirm).then((ok) => ok && cancel.mutate())}
            type="button"
          >
            <X className="h-4 w-4" />
            {T.cancel}
          </button>
        )}
        {manager &&
          targets.map((target) => (
            <button
              className="btn-primary"
              disabled={move.isPending}
              key={target}
              onClick={() => move.mutate(target)}
              type="button"
            >
              {T.transition} {stateLabel(target, T)}
              <ChevronRight className="h-4 w-4" />
            </button>
          ))}
      </div>
      {manager && (
        <>
          <ManagerPanel
            T={T}
            form={commitmentForm}
            setForm={setCommitmentForm}
            onSubmit={() => commit.mutate()}
            pending={commit.isPending}
            plannerNeedsReview={room.planner?.status === "needs_concierge"}
          />
          <ContradictionLedgerPanel caseId={room.id} initData={initData} locale={locale} />
          <MinimalDisclosurePanel caseId={room.id} initData={initData} locale={locale} />
        </>
      )}
      {(cancel.data && !cancel.data.ok) ||
      (move.data && !move.data.ok) ||
      (commit.data && !commit.data.ok) ||
      (updateItinerary.data && !updateItinerary.data.ok) ||
      (createHold.data && !createHold.data.ok) ||
      (confirmHold.data && !confirmHold.data.ok) ||
      (releaseHold.data && !releaseHold.data.ok) ||
      cancel.error ||
      move.error ||
      commit.error ||
      updateItinerary.error ||
      createHold.error ||
      confirmHold.error ||
      releaseHold.error ? (
        <ErrorBox
          text={
            createHold.data && !createHold.data.ok
              ? errorText(createHold.data, T)
              : confirmHold.data && !confirmHold.data.ok
                ? errorText(confirmHold.data, T)
                : releaseHold.data && !releaseHold.data.ok
                  ? errorText(releaseHold.data, T)
                  : updateItinerary.data && !updateItinerary.data.ok
                    ? errorText(updateItinerary.data, T)
                    : commit.data && !commit.data.ok
                      ? errorText(commit.data, T)
                      : move.data && !move.data.ok
                        ? errorText(move.data, T)
                        : T.error
          }
        />
      ) : null}
    </RequestShell>
  );
}

function transitionTargets(state: RequestRoomState, room: RequestRoomView): RequestRoomState[] {
  const map: Record<RequestRoomState, RequestRoomState[]> = {
    received: ["clarification", "matching"],
    clarification: ["matching"],
    matching: ["clarification", "availability"],
    availability: ["matching", "quote"],
    quote: ["availability", "payment"],
    payment: ["quote", "confirmed"],
    confirmed: ["completed"],
    completed: [],
    cancelled: [],
  };
  const plannerBlocked =
    room.planner &&
    (room.planner.status === "conflict" ||
      room.planner.status === "invalid" ||
      (room.planner.status === "needs_concierge" &&
        !room.commitments.some(
          (commitment) => commitment.status === "active" && commitment.plannerAcknowledged,
        )));
  const availabilityHoldBlocked =
    room.planner &&
    (!room.availabilityHold ||
      room.availabilityHold.state !== "confirmed" ||
      new Date(room.availabilityHold.expiresAt).getTime() <= Date.now());
  return map[state].filter(
    (target) =>
      (!plannerBlocked && !availabilityHoldBlocked) ||
      !["quote", "payment", "confirmed"].includes(target),
  );
}

function plannerIssueText(code: MultiCityPlannerResult["issues"][number]["code"], T: Copy): string {
  switch (code) {
    case "empty_itinerary":
      return T.plannerIssueEmpty;
    case "unknown_city":
      return T.plannerIssueUnknownCity;
    case "invalid_timestamp":
      return T.plannerIssueInvalidTimestamp;
    case "invalid_range":
      return T.plannerIssueInvalidRange;
    case "overlap":
      return T.plannerIssueOverlap;
    case "transfer_buffer":
      return T.plannerIssueTransfer;
    case "timezone_mismatch":
      return T.plannerIssueTimezone;
  }
}

function AvailabilityHoldPanel({
  T,
  room,
  active,
  manager,
  holdTtlMinutes,
  setHoldTtlMinutes,
  onCreate,
  onConfirm,
  onRelease,
  pending,
}: {
  T: Copy;
  room: RequestRoomView;
  active: RequestRoomView["commitments"][number] | null;
  manager: boolean;
  holdTtlMinutes: string;
  setHoldTtlMinutes: (value: string) => void;
  onCreate: () => void;
  onConfirm: () => void;
  onRelease: () => void;
  pending: boolean;
}) {
  const hold = room.availabilityHold;
  const status =
    hold?.state === "preparing"
      ? T.holdPreparing
      : hold?.state === "held"
        ? T.holdHeld
        : hold?.state === "confirming"
          ? T.holdConfirming
          : hold?.state === "confirmed"
            ? T.holdConfirmed
            : hold?.state === "expired"
              ? T.holdExpired
              : hold?.state === "released"
                ? T.holdReleased
                : T.holdRequiredBeforeQuote;
  const activeHold = hold && ["preparing", "held", "confirming", "confirmed"].includes(hold.state);
  const recoveringHold = hold?.state === "preparing";
  const canCreate =
    manager &&
    room.state === "availability" &&
    (!activeHold || recoveringHold) &&
    active?.availability === "confirmed" &&
    (room.planner?.status === "ready" || active?.plannerAcknowledged === true);
  return (
    <section className="mt-8 border border-gold-line rounded-2xl bg-gold/5 p-5 md:p-7">
      <div className="flex items-start gap-3">
        <Shield className="mt-0.5 h-5 w-5 shrink-0 text-gold" aria-hidden="true" />
        <div className="min-w-0">
          <h2 className="serif text-2xl text-ink">{T.holdTitle}</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-2">{T.holdHint}</p>
        </div>
      </div>
      <div className="mt-5 border border-line rounded-2xl bg-paper p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm font-medium text-ink">{status}</span>
          {hold && (
            <span className="text-xs text-ink-muted">
              {hold.legCount} {T.legs}
            </span>
          )}
        </div>
        {hold && (hold.state === "held" || hold.state === "confirmed") && (
          <p className="mt-2 text-xs text-ink-muted">
            {T.holdUntil}: {new Date(hold.expiresAt).toLocaleString()}
          </p>
        )}
      </div>
      {manager && room.state === "availability" && (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          {canCreate && (
            <label className="text-sm text-ink-2">
              <span className="mb-2 block">{T.holdTtl}</span>
              <input
                className="input w-36"
                type="number"
                min={1}
                max={1440}
                value={holdTtlMinutes}
                onChange={(event) => setHoldTtlMinutes(event.target.value)}
              />
            </label>
          )}
          {canCreate && (
            <button className="btn-primary" disabled={pending} onClick={onCreate} type="button">
              {pending && <LoaderCircle className="h-4 w-4 animate-spin" />}
              {T.createHold}
            </button>
          )}
          {manager && (hold?.state === "held" || hold?.state === "confirming") && (
            <button className="btn-primary" disabled={pending} onClick={onConfirm} type="button">
              {pending && <LoaderCircle className="h-4 w-4 animate-spin" />}
              {T.confirmHold}
            </button>
          )}
          {manager && (hold?.state === "held" || hold?.state === "confirmed") && (
            <button className="btn-secondary" disabled={pending} onClick={onRelease} type="button">
              {T.releaseHold}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function plannerActionText(
  action: MultiCityPlannerResult["rescue"]["actions"][number]["type"],
  T: Copy,
): string {
  if (action === "move_leg_later") return T.rescueMoveLater;
  if (action === "confirm_transfer") return T.rescueConfirmTransfer;
  return T.rescueChooseOneCity;
}

function PlannerStatus({
  planner,
  T,
  locale,
}: {
  planner: MultiCityPlannerResult;
  T: Copy;
  locale: keyof typeof COPY;
}) {
  const title =
    planner.status === "ready"
      ? T.plannerReady
      : planner.status === "needs_concierge"
        ? T.plannerNeedsConcierge
        : T.plannerConflict;
  const tone =
    planner.status === "ready"
      ? "border-brand/30 bg-brand/5"
      : planner.status === "needs_concierge"
        ? "border-gold-line bg-gold/5"
        : "border-red-300/50 bg-red-50/50";
  return (
    <div className={`rounded-2xl border p-4 ${tone}`}>
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
        <div>
          <h2 className="font-medium text-ink">{title}</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-2">{T.plannerNoAvailability}</p>
        </div>
      </div>
      {planner.legs.length > 0 && (
        <ol className="mt-4 grid gap-2 text-sm text-ink-2 sm:grid-cols-2">
          {planner.legs.map((leg) => (
            <li
              className="border border-line rounded-xl bg-paper p-3"
              key={`${leg.index}-${leg.citySlug}`}
            >
              <span className="font-medium text-ink">{cityName(leg.citySlug, locale)}</span>
              <span className="mt-1 block text-xs text-ink-muted">
                {leg.startAt.replace("T", " ")} → {leg.endAt.replace("T", " ")}
              </span>
            </li>
          ))}
        </ol>
      )}
      {planner.issues.length > 0 && (
        <ul className="mt-4 space-y-2 text-sm text-ink-2">
          {planner.issues.map((item, index) => (
            <li className="flex gap-2" key={`${item.code}-${index}`}>
              <span aria-hidden="true">•</span>
              <span>{plannerIssueText(item.code, T)}</span>
            </li>
          ))}
        </ul>
      )}
      {planner.rescue.available && (
        <div className="mt-4 border-t border-line pt-4">
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-ink-muted">
            {T.rescueTitle}
          </p>
          <ul className="mt-2 space-y-2 text-sm text-ink-2">
            {planner.rescue.actions.map((action, index) => (
              <li key={`${action.type}-${index}`}>{plannerActionText(action.type, T)}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The slug of a city the snapshot stores by its display name (any language). */
function citySlugOf(name: string | null | undefined): string | null {
  const key = name?.trim().toLocaleLowerCase();
  if (!key) return null;
  const city = CITIES.find((c) =>
    [c.slug, c.ru, c.en, c.ar].some((v) => v.toLocaleLowerCase() === key),
  );
  return city?.slug ?? null;
}

function PlannerEditor({
  T,
  locale,
  draft,
  setDraft,
  onSave,
  onClear,
  pending = false,
  canClear = false,
  defaultCity,
}: {
  T: Copy;
  locale: keyof typeof COPY;
  draft: ItineraryDraftLeg[];
  setDraft: (value: ItineraryDraftLeg[]) => void;
  /** City of a first leg: the request's own city. */
  defaultCity?: string | null;
  onSave?: () => void;
  onClear?: () => void;
  pending?: boolean;
  canClear?: boolean;
}) {
  const legCities = useLiveCities(...draft.map((leg) => leg.citySlug));
  return (
    <div className="mt-5 border border-line rounded-2xl bg-paper p-4 md:p-5">
      <p className="text-sm leading-relaxed text-ink-2">{T.planOptional}</p>
      <div className="mt-4 space-y-4">
        {draft.map((leg, index) => (
          <div
            className="border border-line rounded-2xl bg-paper-2/40 p-4"
            key={`${index}-${leg.citySlug}`}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-ink">
                {index + 1}. {T.multiCity}
              </span>
              {draft.length > 1 && (
                <button
                  className="text-xs text-ink-muted underline underline-offset-4"
                  onClick={() => setDraft(draft.filter((_, itemIndex) => itemIndex !== index))}
                  type="button"
                >
                  {T.removeLeg}
                </button>
              )}
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <label className="block text-sm text-ink-2">
                <span className="mb-2 block">{T.city}</span>
                <select
                  className="input w-full"
                  required
                  value={leg.citySlug}
                  onChange={(event) => {
                    const next = [...draft];
                    next[index] = { ...leg, citySlug: event.target.value };
                    setDraft(next);
                  }}
                >
                  {legCities.map((city) => (
                    <option key={city.slug} value={city.slug}>
                      {cityName(city.slug, locale)}
                    </option>
                  ))}
                </select>
              </label>
              <Field
                label={T.legStart}
                type="datetime-local"
                required
                value={leg.startAt}
                onChange={(value) => {
                  const next = [...draft];
                  next[index] = { ...leg, startAt: value };
                  setDraft(next);
                }}
              />
              <Field
                label={T.legEnd}
                type="datetime-local"
                required
                value={leg.endAt}
                onChange={(value) => {
                  const next = [...draft];
                  next[index] = { ...leg, endAt: value };
                  setDraft(next);
                }}
              />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          className="btn-secondary"
          onClick={() =>
            setDraft([
              ...draft,
              {
                citySlug: draft.at(-1)?.citySlug ?? defaultCity ?? legCities[0]?.slug ?? "dubai",
                startAt: "",
                endAt: "",
              },
            ])
          }
          type="button"
        >
          {T.addLeg}
        </button>
        {onSave && (
          <button
            className="btn-primary"
            disabled={pending || !draftToItinerary(draft)}
            onClick={onSave}
            type="button"
          >
            {pending ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <Check className="h-4 w-4" />
            )}
            {T.saveItinerary}
          </button>
        )}
        {onClear && canClear && (
          <button className="btn-secondary" disabled={pending} onClick={onClear} type="button">
            {T.clearItinerary}
          </button>
        )}
      </div>
    </div>
  );
}

function CommitmentCard({
  commitment,
  T,
  locale,
  current,
}: {
  commitment: RequestRoomView["commitments"][number];
  T: Copy;
  locale: keyof typeof COPY;
  current: boolean;
}) {
  return (
    <article
      className={`rounded-2xl border p-4 ${current ? "border-gold-line bg-paper-2/50" : "border-line opacity-70"}`}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-ink">
          {current ? T.current : T.superseded} · v{commitment.version}
        </span>
        <span className="text-xs text-ink-muted">
          {new Date(commitment.createdAt).toLocaleString()}
        </span>
      </div>
      <dl className="mt-4 grid gap-2 text-sm text-ink-2 sm:grid-cols-2">
        <Row label={T.city} value={commitment.city ?? "—"} />
        <Row label={T.date} value={commitment.date ?? "—"} />
        <Row label={T.duration} value={commitment.duration ?? "—"} />
        <Row
          label={T.availabilityState}
          value={
            commitment.availability === "confirmed"
              ? T.available
              : commitment.availability === "unavailable"
                ? T.unavailable
                : T.unconfirmed
          }
        />
        <Row
          label={T.amount}
          value={
            commitment.amountMinor === null
              ? T.noAmount
              : `${commitment.amountMinor} ${commitment.currency ?? ""}`
          }
        />
        <Row
          label={T.validUntil}
          value={commitment.validUntil ? new Date(commitment.validUntil).toLocaleString() : "—"}
        />
        <Row label={T.paymentReference} value={commitment.paymentReference ?? T.noPayment} />
      </dl>
      {commitment.plannerAcknowledged && (
        <p className="mt-4 text-xs text-brand">{T.plannerReview}</p>
      )}
      {commitment.serviceContract.length > 0 && (
        <section className="mt-5 border-t border-line pt-4" aria-label={T.serviceContractTitle}>
          <h3 className="text-sm font-medium text-ink">{T.serviceContractTitle}</h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">{T.serviceContractHint}</p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {commitment.serviceContract.map((service) => (
              <li key={service.slug} className="border border-line rounded-xl bg-paper/50 p-3">
                <p className="text-sm font-medium text-ink">
                  {service.title[locale] || service.title.en}
                </p>
                {service.description[locale] && (
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    {service.description[locale]}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {commitment.notes && (
        <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-ink-2">
          {commitment.notes}
        </p>
      )}
      {Object.keys(commitment.diff).length > 0 && (
        <p className="mt-4 text-xs text-ink-muted">
          {Object.keys(commitment.diff).length} изменённых условий
        </p>
      )}
    </article>
  );
}

function ManagerPanel({
  T,
  form,
  setForm,
  onSubmit,
  pending,
  plannerNeedsReview,
}: {
  T: Copy;
  form: ManagerForm;
  setForm: (value: ManagerForm) => void;
  onSubmit: () => void;
  pending: boolean;
  plannerNeedsReview: boolean;
}) {
  return (
    <section className="mt-10 border border-brand/30 bg-ink p-5 text-paper md:p-7">
      <div className="flex items-center gap-2">
        <Shield className="h-4 w-4 text-gold" />
        <h2 className="serif text-2xl">{T.manager}</h2>
      </div>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <Field
          dark
          label={T.city}
          value={form.city}
          onChange={(v) => setForm({ ...form, city: v })}
        />
        <Field
          dark
          label={T.date}
          type="date"
          value={form.date}
          onChange={(v) => setForm({ ...form, date: v })}
        />
        <Field
          dark
          label={T.duration}
          value={form.duration}
          onChange={(v) => setForm({ ...form, duration: v })}
        />
        <label className="block text-sm text-paper/80">
          <span className="mb-2 block">{T.availabilityState}</span>
          <select
            className="input w-full"
            value={form.availability}
            onChange={(e) =>
              setForm({ ...form, availability: e.target.value as ManagerForm["availability"] })
            }
          >
            <option value="unconfirmed">{T.unconfirmed}</option>
            <option value="confirmed">{T.available}</option>
            <option value="unavailable">{T.unavailable}</option>
          </select>
        </label>
        <Field
          dark
          label={T.amount}
          inputMode="numeric"
          value={form.amount}
          onChange={(v) => setForm({ ...form, amount: v })}
        />
        <Field
          dark
          label={T.currency}
          value={form.currency}
          onChange={(v) => setForm({ ...form, currency: v.toUpperCase() })}
        />
        <Field
          dark
          label={T.paymentReference}
          value={form.paymentReference}
          onChange={(v) => setForm({ ...form, paymentReference: v })}
        />
        <Field
          dark
          label={T.validUntil}
          type="datetime-local"
          value={form.validUntil}
          onChange={(v) => setForm({ ...form, validUntil: v })}
        />
      </div>
      <label className="mt-4 flex items-center gap-2 text-sm text-paper/80">
        <input
          type="checkbox"
          checked={form.paymentVerified}
          onChange={(e) => setForm({ ...form, paymentVerified: e.target.checked })}
        />
        {T.paymentVerified}
      </label>
      {plannerNeedsReview && (
        <label className="mt-4 flex items-start gap-2 text-sm text-paper/80">
          <input
            className="mt-1"
            type="checkbox"
            checked={form.plannerAcknowledged}
            onChange={(e) => setForm({ ...form, plannerAcknowledged: e.target.checked })}
          />
          <span>
            <span className="block">{T.plannerReview}</span>
            <span className="mt-1 block text-xs text-paper/60">{T.plannerReviewHint}</span>
          </span>
        </label>
      )}
      <label className="mt-4 block text-sm text-paper/80">
        <span className="mb-2 block">{T.managerNotes}</span>
        <textarea
          className="input min-h-20 w-full"
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
        />
      </label>
      <button className="btn-primary mt-5" disabled={pending} onClick={onSubmit} type="button">
        {pending ? (
          <LoaderCircle className="h-4 w-4 animate-spin" />
        ) : (
          <Check className="h-4 w-4" />
        )}
        {T.addCommitment}
      </button>
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-1 break-words">{value}</dd>
    </div>
  );
}
function Field({
  label,
  value,
  onChange,
  type = "text",
  required = false,
  dark = false,
  inputMode,
  min,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  min?: string;
  required?: boolean;
  dark?: boolean;
  inputMode?: "numeric" | "text";
}) {
  return (
    <label className={`block text-sm ${dark ? "text-paper/80" : "text-ink-2"}`}>
      <span className="mb-2 block">{label}</span>
      <input
        className="input w-full"
        type={type}
        required={required}
        inputMode={inputMode}
        min={min}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
function Loading() {
  return (
    <div className="mt-10 space-y-3" role="status" aria-busy="true">
      <div className="h-6 w-48 skeleton-luxe" />
      <div className="h-24 w-full skeleton-luxe" />
    </div>
  );
}
function ErrorBox({ text }: { text: string }) {
  return (
    <div className="mt-5 flex items-start gap-3 border border-red-300/40 bg-red-50/50 p-4 text-sm text-red-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      {text}
    </div>
  );
}
function ErrorState({ text, onRetry, T }: { text: string; onRetry: () => void; T: Copy }) {
  return (
    <div className="mt-10 border border-line rounded-2xl bg-paper-2/40 p-6">
      <ErrorBox text={text} />
      <button className="btn-secondary mt-5" onClick={onRetry} type="button">
        <RefreshCw className="h-4 w-4" />
        {T.retry}
      </button>
    </div>
  );
}

/** One-tap answers under a field (or instead of a select): single choice, chips. */
function QuickPick({
  label,
  value,
  options,
  onPick,
}: {
  label?: string;
  value: string;
  options: { value: string; label: string }[];
  onPick: (value: string) => void;
}) {
  if (options.length === 0) return null;
  return (
    <div className={`block text-sm text-ink-2 ${label ? "request-room-entry-city" : ""}`}>
      {label && <span className="mb-2 block">{label}</span>}
      <div
        className={`flex flex-wrap gap-2 ${label ? "" : "mt-2"}`}
        role="group"
        aria-label={label}
      >
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === value}
            onClick={() => {
              haptic.select();
              onPick(o.value);
            }}
            className="chip [--chip-h:2.5rem]"
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
