export const NL_CITIES = [
  "Амстердам",
  "Роттердам",
  "Гаага",
  "Утрехт",
  "Эйндховен",
  "Гронинген",
  "Маастрихт",
  "Тилбург",
] as const;

export const LANGUAGES = [
  "Русский",
  "Английский",
  "Голландский",
  "Немецкий",
  "Французский",
  "Итальянский",
  "Испанский",
  "Португальский",
] as const;

export const AVAILABILITY_LABELS: Record<string, { label: string; tone: string }> = {
  available: { label: "Свободна", tone: "text-emerald-400 border-emerald-400/40" },
  limited: { label: "Ограниченно", tone: "text-amber-400 border-amber-400/40" },
  unavailable: { label: "Занята", tone: "text-rose-400/80 border-rose-400/40" },
};
