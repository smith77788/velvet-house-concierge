// Deal funnel stages, shared by the server and the admin screens.

export const STAGES = ["interest", "contact", "offer", "talks", "won", "lost"] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABEL: Record<Stage, string> = {
  interest: "Интерес",
  contact: "На связи",
  offer: "Подбор отправлен",
  talks: "Обсуждаем",
  won: "Сделка",
  lost: "Не сложилось",
};

export const CURRENCIES = ["USD", "EUR", "UAH", "AED", "RUB"] as const;
export type Currency = (typeof CURRENCIES)[number];
