/** "12 мин" / "1 ч 20 мин" / "2 h": a manager reply time for guests. */
export function replyTimeLabel(minutes: number, locale: string): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (locale === "ru") return h ? `${h} ч${m ? ` ${m} мин` : ""}` : `${m} мин`;
  if (locale === "ar") return h ? `${h} س${m ? ` ${m} د` : ""}` : `${m} دقيقة`;
  return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`;
}
