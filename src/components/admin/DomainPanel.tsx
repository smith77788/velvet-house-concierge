import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Copy, Globe, RefreshCw } from "lucide-react";
import { adminDomainStatus } from "@/lib/launch.server";
import type { DomainStatus, HostState } from "@/server/domain-status";

/**
 * «Свой домен»: is the bought domain connected, and the exact steps to
 * connect it (Railway → GoDaddy → variables → BotFather) with every value
 * ready to copy. Owner only. Folds to one line once the domain is live.
 */

const STATE: Record<HostState, { text: string; tone: "ok" | "wait" | "bad" }> = {
  ok: { text: "открывает наш сайт по HTTPS", tone: "ok" },
  forwards: { text: "перенаправляет на основной адрес", tone: "ok" },
  dns_wait: { text: "ждёт записи DNS (шаги 1–2)", tone: "wait" },
  ssl_wait: { text: "DNS готов, Railway выпускает сертификат (до часа)", tone: "wait" },
  wrong_site: { text: "открывается чужой сайт: удалите старую запись A «@»", tone: "bad" },
};

const TONE = {
  ok: "text-emerald-300",
  wait: "text-amber-300",
  bad: "text-red-300",
};

function CopyValue({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1.5 rounded-md border border-gold/30 bg-black/30 px-2 py-0.5 font-mono text-[12px] text-ivory break-all text-start"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
      aria-label={`Скопировать ${value}`}
    >
      {value}
      {done ? (
        <Check className="w-3.5 h-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
      ) : (
        <Copy className="w-3.5 h-3.5 shrink-0 text-gold/70" aria-hidden="true" />
      )}
    </button>
  );
}

function Step({
  n,
  done,
  title,
  children,
}: {
  n: number;
  done?: boolean;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex gap-2.5">
      <span
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] ${
          done ? "border-emerald-400/40 text-emerald-300" : "border-gold/40 text-gold"
        }`}
        aria-hidden="true"
      >
        {done ? "✓" : n}
      </span>
      <div className="min-w-0 flex-1">
        <p className={done ? "text-ivory/60" : "text-ivory"}>
          {title}
          {done && <span className="text-emerald-300/80"> · готово</span>}
        </p>
        {!done && <div className="mt-1 space-y-1.5 text-ivory/75 leading-relaxed">{children}</div>}
      </div>
    </li>
  );
}

export function DomainPanel({ initData }: { initData: () => string }) {
  const qc = useQueryClient();
  const [checking, setChecking] = useState(false);
  const { data } = useQuery({
    queryKey: ["admin-domain"],
    queryFn: () => adminDomainStatus({ data: { initData: initData() } }),
    staleTime: 60_000,
  });
  const [open, setOpen] = useState<boolean | null>(null);
  if (!data) return null;
  const s: DomainStatus = data;
  const [main, twin] = s.hosts;
  const allDone = s.connected && s.siteUrlSet && s.webAppOnDomain;
  const expanded = open ?? !allDone;
  const url = `https://${s.main}`;
  const dnsDone = main?.state === "ok" || main?.state === "ssl_wait";
  const twinDone = twin?.state === "ok" || twin?.state === "forwards";

  const recheck = async () => {
    setChecking(true);
    try {
      qc.setQueryData(
        ["admin-domain"],
        await adminDomainStatus({ data: { initData: initData(), force: true } }),
      );
    } finally {
      setChecking(false);
    }
  };

  return (
    <section className="bg-card gold-border p-4 mt-4" aria-labelledby="domain-title">
      <button
        type="button"
        className="w-full flex items-center gap-2 text-start"
        aria-expanded={expanded}
        onClick={() => setOpen(!expanded)}
      >
        <Globe className="w-4 h-4 text-gold shrink-0" aria-hidden="true" />
        <span id="domain-title" className="text-ivory text-[14px] flex-1">
          Свой домен: {s.mainDisplay}
          {s.registered === false ? (
            <span className="text-red-300"> · домен не зарегистрирован</span>
          ) : allDone ? (
            <span className="text-emerald-300"> · подключён</span>
          ) : s.connected ? (
            <span className="text-amber-300"> · открывается, остался шаг 4</span>
          ) : (
            <span className="text-amber-300"> · ещё не подключён</span>
          )}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-ivory/60 transition-transform ${expanded ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <div className="mt-3 space-y-4 text-[13px]">
          {s.registered === false && (
            <div className="rounded-lg border border-red-400/40 bg-red-400/10 p-3 space-y-1.5 text-red-200">
              <p className="font-medium">
                Домен {s.mainDisplay.replace(/^www\./, "")} никому не принадлежит
              </p>
              <p className="text-red-200/80 leading-relaxed">
                Реестр зоны .online отвечает, что домен свободен для регистрации. Записи DNS в
                GoDaddy есть, но сам домен не куплен (или покупка ещё не завершилась), поэтому шаги
                ниже не заработают. Проверьте письмо об оплате или купите домен у любого
                регистратора, затем укажите там серверы имён ns37.domaincontrol.com и
                ns38.domaincontrol.com.
              </p>
            </div>
          )}
          <div className="rounded-lg border border-gold/20 bg-black/20 p-3 space-y-1.5">
            {s.hosts.map((h) => (
              <p key={h.host} className="flex flex-wrap gap-x-2">
                <span className="text-ivory">{h.display}</span>
                <span className={TONE[STATE[h.state].tone]}>— {STATE[h.state].text}</span>
              </p>
            ))}
            <p className="flex flex-wrap items-center gap-2 pt-1 text-ivory/50 text-[12px]">
              Проверено{" "}
              {new Date(s.checkedAt).toLocaleTimeString("ru-RU", {
                hour: "2-digit",
                minute: "2-digit",
              })}
              <button
                type="button"
                onClick={() => void recheck()}
                disabled={checking}
                className="inline-flex items-center gap-1 text-gold underline underline-offset-2 disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                Проверить сейчас
              </button>
            </p>
          </div>

          <ol className="space-y-3">
            <Step n={1} done={dnsDone} title="Railway: добавить домен">
              <p>
                Откройте проект в Railway → наш сервис → <b>Settings</b> → <b>Networking</b> →{" "}
                <b>+ Custom Domain</b>. Впишите:
              </p>
              <CopyValue value={s.main} />
              <p>
                Порт оставьте тот, что Railway предложит сам. Railway покажет две записи:{" "}
                <b>CNAME</b> (вида <span className="font-mono">abc123.up.railway.app</span>) и{" "}
                <b>TXT</b>. Не закрывайте эту страницу, значения нужны в шаге 2.
              </p>
            </Step>

            <Step n={2} done={dnsDone} title="GoDaddy: поменять записи DNS">
              <p>
                GoDaddy → <b>Мои продукты</b> → домен → <b>DNS</b>. Сделайте три действия:
              </p>
              <p>
                а) Запись <b>A</b> с именем <b>@</b> и значением «WebsiteBuilder Site» —{" "}
                <b>удалить</b> (это заглушка конструктора GoDaddy).
              </p>
              <p>
                б) Запись <b>CNAME</b> с именем <b>www</b> — нажать карандаш и в поле «Значение»
                вставить адрес из Railway (вида{" "}
                <span className="font-mono">abc123.up.railway.app</span>
                ). TTL: 1/2 часа.
              </p>
              <p>
                в) <b>Добавить новую запись</b> → тип <b>TXT</b> → имя и значение скопировать из
                Railway как есть. Без неё Railway отвечает ошибкой 404.
              </p>
            </Step>

            <Step
              n={3}
              done={twinDone}
              title={`Адрес без www (${twin?.display ?? ""}) → на основной`}
            >
              <p>
                GoDaddy не умеет направлять адрес без www прямо на Railway, поэтому настраиваем
                переадресацию. В том же разделе домена: <b>Переадресация (Forwarding)</b> →{" "}
                <b>Домен</b> → <b>Добавить</b>. Куда:
              </p>
              <CopyValue value={url} />
              <p>
                Тип: <b>Постоянная (301)</b>, «Только переадресация» (без маскировки). Если GoDaddy
                попросит, разрешите ему заменить записи A — это нормально.
              </p>
            </Step>

            <Step
              n={4}
              done={s.siteUrlSet && s.webAppOnDomain}
              title="Railway: переключить сайт и бота на новый адрес"
            >
              <p className="text-amber-300/90">
                Делайте только когда вверху у {s.mainDisplay} стало «открывает наш сайт по HTTPS»,
                иначе кнопка приложения в боте перестанет открываться.
              </p>
              <p>
                Railway → сервис → <b>Variables</b>. Поставьте обеим переменным одно значение:
              </p>
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-ivory">SITE_URL</span>
                <CopyValue value={url} />
              </p>
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-ivory">WEBAPP_URL</span>
                <CopyValue value={url} />
              </p>
              <p>
                Railway сам перезапустит сервис (1–3 минуты). Кнопка меню бота обновится сама.
                {s.webAppUrl && !s.webAppOnDomain && (
                  <> Сейчас приложение открывается с {s.webAppUrl}.</>
                )}
              </p>
            </Step>

            <Step n={5} title="@BotFather: разрешить вход на сайте через Telegram">
              <p>
                Напишите @BotFather → <b>/setdomain</b> → выберите нашего бота → отправьте:
              </p>
              <CopyValue value={s.main} />
              <p>
                Если в @BotFather создано приложение (/myapps) со ссылкой, поменяйте ссылку там тоже
                на {url}.
              </p>
            </Step>
          </ol>

          <p className="text-ivory/50 text-[12px] leading-relaxed">
            Обычно всё начинает работать за 15–60 минут после шага 2, иногда до суток. Старый адрес
            на railway.app продолжит работать, ничего не ломается.
          </p>
        </div>
      )}
    </section>
  );
}
