import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Send, X } from "lucide-react";
import { shareCatalog } from "@/lib/share.server";
import { getInitData, haptic, tg } from "@/lib/telegram";
import { sendToChat } from "@/lib/share";
import { useAppBack } from "@/lib/use-app-back";
import { BRAND } from "@/lib/site";
import type { ShareItem, ShareSection } from "@/bot/inline";

/**
 * The share catalogue. Opened by the button above inline results
 * (@bot in any chat), it shows over that same chat: sections → posts →
 * a preview. «Отправить в чат» puts exactly that post into the chat's inline
 * field (switchInlineQuery), where one tap sends it. Nothing is sent from here.
 */
export const Route = createFileRoute("/share")({
  validateSearch: (search: Record<string, unknown>) => ({
    from: search.from === "inline" ? ("inline" as const) : undefined,
  }),
  head: () => ({
    meta: [
      { title: `Каталог постов — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: SharePage,
});

function SharePage() {
  const search = Route.useSearch();
  const fromInline = search.from === "inline";
  useAppBack(() => tg()?.close());
  const [initData, setInitData] = useState("");
  useEffect(() => setInitData(getInitData()), []);
  const query = useQuery({
    queryKey: ["share-catalog", initData],
    queryFn: () => shareCatalog({ data: { initData } }),
    enabled: !!initData,
    retry: 1,
    staleTime: 60_000,
  });
  const [tab, setTab] = useState<ShareSection["key"] | null>(null);
  const [open, setOpen] = useState<ShareItem | null>(null);
  const [error, setError] = useState("");

  const data = query.data;
  const sections = data?.ok ? data.sections.filter((s) => s.items.length) : [];
  const current = sections.find((s) => s.key === tab) ?? null;

  if (!initData || (query.isFetched && !data?.ok) || query.isError)
    return (
      <div className="container-page py-16">
        <h1 className="display-md text-ink">Каталог постов</h1>
        <p className="mt-3 max-w-xl text-ink-muted">
          {initData
            ? "Каталог сейчас недоступен. Попробуйте ещё раз через минуту."
            : "Откройте каталог из Telegram: введите имя бота в любом чате и нажмите «📂 Открыть каталог постов»."}
        </p>
      </div>
    );
  if (query.isPending)
    return (
      <div className="container-page py-16 text-ink-muted" role="status">
        Загружаем посты…
      </div>
    );

  return (
    <div className="container-page pb-28 pt-4" data-share-catalog="">
      <p className="meta text-brand">{current ? "Шаг 2 из 2" : "Шаг 1 из 2"}</p>
      <h1 className="mt-2 display-md text-ink">
        {current ? current.title : "Что отправить в чат?"}
      </h1>
      <p className="mt-2 text-ink-muted">
        {current
          ? "Выберите пост — откроется предпросмотр. В чат он уйдёт, только когда вы нажмёте «Отправить»."
          : "Выберите раздел. Пока вы не выберете конкретный пост, в чат ничего не уйдёт."}
      </p>

      {/* Sections as tabs once one is chosen, as big tiles before that. */}
      {current ? (
        <div role="tablist" className="mt-4 flex gap-2 overflow-x-auto pb-1">
          {sections.map((s) => (
            <button
              key={s.key}
              role="tab"
              aria-selected={s.key === current.key}
              className={`chip shrink-0 rounded-full border px-3 py-1.5 text-sm ${
                s.key === current.key
                  ? "border-brand bg-brand text-paper"
                  : "border-line text-ink-2"
              }`}
              onClick={() => {
                haptic.select();
                setTab(s.key);
              }}
            >
              {s.title}
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-6 grid gap-3">
          {sections.map((s) => (
            <button
              key={s.key}
              className="flex items-center justify-between rounded-2xl border border-line-strong bg-paper-3 px-5 py-5 text-left"
              onClick={() => {
                haptic.tap();
                setTab(s.key);
              }}
            >
              <span className="text-lg text-ink">{s.title}</span>
              <span className="text-sm text-ink-muted">{s.items.length}</span>
            </button>
          ))}
        </div>
      )}

      {current ? (
        <ul className="mt-4 grid grid-cols-2 gap-3">
          {current.items.map((it) => (
            <li key={it.id}>
              <button
                className="block w-full overflow-hidden rounded-2xl border border-line bg-paper-3 text-left"
                onClick={() => {
                  haptic.tap();
                  setError("");
                  setOpen(it);
                }}
              >
                {it.thumb ? (
                  <img
                    src={it.thumb}
                    alt=""
                    loading="lazy"
                    className="aspect-[4/5] w-full object-cover"
                  />
                ) : (
                  <div className="flex aspect-[4/5] w-full items-center justify-center p-3 text-center text-3xl">
                    {it.title.split(" ")[0]}
                  </div>
                )}
                <div className="p-2.5">
                  <p className="line-clamp-2 text-sm text-ink">{it.title}</p>
                  {it.description ? (
                    <p className="mt-0.5 line-clamp-2 text-xs text-ink-muted">{it.description}</p>
                  ) : null}
                </div>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={open.title}
          className="fixed inset-0 z-50 flex items-end bg-black/60"
          onClick={() => setOpen(null)}
        >
          <div
            className="max-h-[92vh] w-full overflow-y-auto rounded-t-3xl bg-paper-3 p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <p className="meta text-brand">Так пост будет выглядеть в чате</p>
              <button
                aria-label="Закрыть"
                className="p-2 text-ink-muted"
                onClick={() => setOpen(null)}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            {open.photo ? (
              <img src={open.photo} alt="" className="mt-2 w-full rounded-2xl object-cover" />
            ) : null}
            <p className="mt-3 whitespace-pre-line text-ink">{open.text || open.title}</p>
            {open.buttons.length ? (
              <div className="mt-3 grid gap-1.5">
                {open.buttons.map((b, i) => (
                  <span
                    key={i}
                    className="rounded-lg border border-line px-3 py-2 text-center text-sm text-ink-2"
                  >
                    {b}
                  </span>
                ))}
              </div>
            ) : null}
            {error ? <p className="mt-3 text-sm text-brand">{error}</p> : null}
            <button
              className="btn-primary mt-4 flex w-full items-center justify-center gap-2"
              onClick={() => {
                if (sendToChat(open.id, fromInline)) haptic.success();
                else {
                  haptic.error();
                  setError("Обновите Telegram: эта версия не умеет вставлять пост в чат.");
                }
              }}
            >
              <Send size={18} aria-hidden="true" /> Отправить в чат
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
