/**
 * Manager reply templates with the client's details filled in.
 *
 * A template may name {имя}, {анкета}, {город}, {дата}, {цена} and {бренд}.
 * A part in square brackets is kept only when every name inside it is known,
 * so "Здравствуйте[, {имя}]!" reads "Здравствуйте, Илья!" or "Здравствуйте!"
 * and a reply never goes out with an empty «» or a dangling comma.
 */

export type ReplyContext = {
  name?: string | null;
  profile?: string | null;
  city?: string | null;
  date?: string | null;
  price?: string | null;
  brand?: string | null;
};

const KEYS: Record<string, keyof ReplyContext> = {
  имя: "name",
  анкета: "profile",
  город: "city",
  дата: "date",
  цена: "price",
  бренд: "brand",
};

/** The placeholders a manager can use, for the editor's hint. */
export const REPLY_PLACEHOLDERS = Object.keys(KEYS).map((k) => `{${k}}`);

const value = (ctx: ReplyContext, key: string): string | null => {
  const field = KEYS[key.toLowerCase()];
  if (!field) return null;
  const v = ctx[field]?.trim();
  return v ? v : null;
};

const PLACEHOLDER = /\{([^{}\s]{2,12})\}/g;

export function fillTemplate(template: string, ctx: ReplyContext): string {
  // Optional parts first: dropped whole when any of their names is unknown.
  const withOptional = template.replace(/\[([^[\]]*)\]/g, (_m, part: string) => {
    const names = [...part.matchAll(PLACEHOLDER)].map((m) => m[1]);
    if (names.some((n) => KEYS[n.toLowerCase()] && !value(ctx, n))) return "";
    return part;
  });
  // A bare unknown name is dropped too; text that is not a placeholder stays.
  return withOptional
    .replace(PLACEHOLDER, (m, n: string) => (KEYS[n.toLowerCase()] ? (value(ctx, n) ?? "") : m))
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.!?:;])/g, "$1")
    .replace(/«\s*»/g, "")
    .trim();
}

/** Ready replies for the usual moments of a request; the owner edits the list. */
export const DEFAULT_REPLY_TEMPLATES = [
  "Здравствуйте[, {имя}]! Спасибо за обращение, уже занимаюсь вашим запросом[ по анкете «{анкета}»].",
  "Подскажите, пожалуйста, удобную дату, время и сколько часов планируете — сразу проверю, свободна ли[ {анкета}].",
  "[Ориентир по анкете «{анкета}» — {цена}. ]Точную стоимость назову под ваш формат: дату, время и продолжительность.",
  "[{анкета} ]на эту дату, к сожалению, занята. Могу предложить похожих моделей, свободных в этот день, — прислать подборку?",
  "Всё подтверждено[: {анкета}][, {дата}][, {город}]. Если что-то изменится — просто напишите сюда.",
  "Напоминаю о встрече[ {дата}]. Если планы поменялись — напишите, всё перенесём.",
  "Спасибо, что выбрали нас! Будем рады короткому отзыву — он помогает другим гостям.",
  "Вы ещё рассматриваете встречу? Если удобно, подберу варианты на другую дату.",
];
