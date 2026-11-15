import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { Copy, Link2, Lock, LogOut, Trash2, UserPlus } from "lucide-react";
import {
  adminAccessSummary,
  adminAddStaff,
  adminEndMySessions,
  adminEndStaffSessions,
  adminInviteStaff,
  adminRevokeAllStaff,
  adminListStaff,
  adminRemoveStaff,
  adminSetStaffPerms,
  type StaffMember,
} from "@/lib/staff.server";
import {
  DEFAULT_STAFF_PERMS,
  STAFF_PERMS,
  STAFF_PERM_HINT,
  STAFF_PERM_LABEL,
  type StaffPerm,
} from "@/lib/staff-perms";
import { confirmAction, haptic } from "@/lib/telegram";
import { errorText } from "@/lib/error-text";
import { Badge, CARD, Empty, Field, INPUT, Section } from "./ui";

/**
 * The owner's team: managers with the permissions the owner ticked for each.
 * Add one by Telegram id, or send a one-time invitation link.
 */
export function TeamPanel({ initData }: { initData: () => string }) {
  const qc = useQueryClient();
  const { data: staff, isLoading } = useQuery({
    queryKey: ["admin-staff"],
    queryFn: () => adminListStaff({ data: { initData: initData() } }),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["admin-staff"] });
    void qc.invalidateQueries({ queryKey: ["admin-access-summary"] });
  };

  return (
    <div className="space-y-4">
      <AccessSummary initData={initData} onDone={refresh} />
      <AddManager initData={initData} onDone={refresh} />
      <Section
        title="Менеджеры"
        hint="Только у владельца остаются: команда, удаление анкет, выгрузка и импорт базы, резервные копии."
      >
        {isLoading ? (
          <p className="text-ink-muted text-sm">Загрузка…</p>
        ) : !staff?.length ? (
          <Empty>Менеджеров пока нет.</Empty>
        ) : (
          <ul className="space-y-3">
            {staff.map((m) => (
              <ManagerRow key={m.tg_user_id} m={m} initData={initData} onDone={refresh} />
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

/** Who can open the admin right now, and a one-tap "only me". */
function AccessSummary({ initData, onDone }: { initData: () => string; onDone: () => void }) {
  const { data } = useQuery({
    queryKey: ["admin-access-summary"],
    queryFn: () => adminAccessSummary({ data: { initData: initData() } }),
  });
  const revoke = useMutation({
    mutationFn: () => adminRevokeAllStaff({ data: { initData: initData() } }),
    onSuccess: (r) => {
      toast.success(`Готово: менеджеров отключено ${r.removed}, приглашений отозвано ${r.invites}`);
      onDone();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const endMine = useMutation({
    mutationFn: () => adminEndMySessions({ data: { initData: initData() } }),
    onSuccess: () => toast.success("Готово: на сайте вы остались только на этом устройстве"),
    onError: (e) => toast.error(errorText(e)),
  });
  if (!data) return null;
  const otherOwners = data.owners.filter((id) => id !== data.me);
  const onlyMe = !otherOwners.length && !data.managers && !data.pendingInvites;

  return (
    <Section
      title="Кто имеет доступ к админке"
      hint="Владельцы задаются переменной ADMIN_IDS в Railway, менеджеры — здесь."
    >
      <ul className="space-y-1.5 text-[0.875rem] text-ink-2">
        <li>
          Владельцы:{" "}
          {data.owners.map((id) => (
            <span key={id} className="me-2">
              <code>{id}</code>
              {id === data.me ? " (вы)" : ""}
            </span>
          ))}
        </li>
        <li>Менеджеры: {data.managers}</li>
        <li>Действующие ссылки-приглашения: {data.pendingInvites}</li>
      </ul>
      {otherOwners.length > 0 && (
        <p className="mt-3 text-[0.8125rem] rounded-xl border border-amber-400/30 bg-amber-400/10 text-amber-200 px-3.5 py-2.5">
          В ADMIN_IDS есть другие ID с полным доступом: {otherOwners.join(", ")}. Уберите их из
          переменной ADMIN_IDS в Railway и перезапустите сервис.
        </p>
      )}
      {onlyMe ? (
        <div className="mt-3">
          <Badge tone="ok">Доступ есть только у вас</Badge>
        </div>
      ) : (
        (data.managers > 0 || data.pendingInvites > 0) && (
          <button
            type="button"
            className="btn-primary btn-compact mt-3"
            disabled={revoke.isPending}
            onClick={async () => {
              if (
                await confirmAction(
                  "Отключить всех менеджеров и отозвать все приглашения? Доступ останется только у владельцев.",
                )
              )
                revoke.mutate();
            }}
          >
            <Lock className="w-4 h-4" aria-hidden="true" /> Оставить доступ только владельцу
          </button>
        )
      )}
      <div className="mt-4 border-t border-line pt-3">
        <p className="text-[0.8125rem] text-ink-muted">
          Вход на сайте держится 30 дней. Если админка могла остаться открытой на чужом или
          потерянном устройстве, завершите там вход: здесь он сохранится.
        </p>
        <button
          type="button"
          className="btn-secondary btn-compact mt-2"
          disabled={endMine.isPending}
          onClick={async () => {
            if (await confirmAction("Выйти из админки на сайте на всех других устройствах?"))
              endMine.mutate();
          }}
        >
          <LogOut className="w-4 h-4" aria-hidden="true" /> Выйти на всех других устройствах
        </button>
      </div>
    </Section>
  );
}

function PermChecks({
  value,
  onChange,
  disabled,
}: {
  value: StaffPerm[];
  onChange: (next: StaffPerm[]) => void;
  disabled?: boolean;
}) {
  const toggle = (p: StaffPerm) =>
    onChange(value.includes(p) ? value.filter((x) => x !== p) : [...value, p]);
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {STAFF_PERMS.map((p) => (
        <label
          key={p}
          className="flex items-start gap-2.5 rounded-xl border border-line px-3 py-2.5 cursor-pointer hover:border-line-strong"
        >
          <input
            type="checkbox"
            className="mt-1 accent-[var(--brand)]"
            checked={value.includes(p)}
            disabled={disabled}
            onChange={() => {
              haptic.tap();
              toggle(p);
            }}
          />
          <span className="min-w-0">
            <span className="block text-[0.875rem] text-ink">{STAFF_PERM_LABEL[p]}</span>
            <span className="block text-[0.75rem] text-ink-muted">{STAFF_PERM_HINT[p]}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function AddManager({ initData, onDone }: { initData: () => string; onDone: () => void }) {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [perms, setPerms] = useState<StaffPerm[]>(DEFAULT_STAFF_PERMS);
  const [link, setLink] = useState<string | null>(null);
  const tgId = Number(id.trim());
  const validId = /^\d{3,16}$/.test(id.trim()) && Number.isSafeInteger(tgId);

  const add = useMutation({
    mutationFn: () =>
      adminAddStaff({ data: { initData: initData(), id: tgId, name: name.trim(), perms } }),
    onSuccess: (r) => {
      if (r.result === "owner") return void toast.message("Это владелец: у него и так все права.");
      toast.success(r.result === "added" ? "Менеджер добавлен" : "Права обновлены");
      setId("");
      setName("");
      onDone();
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const invite = useMutation({
    mutationFn: () => adminInviteStaff({ data: { initData: initData(), perms } }),
    onSuccess: (r) => {
      if (!r.ok) return void toast.error("Бот не запущен: ссылку создать нельзя.");
      setLink(r.link);
    },
    onError: (e) => toast.error(errorText(e)),
  });

  return (
    <Section
      title="Добавить менеджера"
      hint="Отметьте, что ему можно, и добавьте по Telegram ID или отправьте одноразовую ссылку (действует сутки). Свой ID человек увидит в боте @userinfobot или на странице админки."
    >
      <div className="space-y-4">
        <PermChecks value={perms} onChange={setPerms} />
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field label="Telegram ID">
            <input
              className={INPUT}
              inputMode="numeric"
              placeholder="например, 123456789"
              value={id}
              onChange={(e) => setId(e.target.value.replace(/[^\d]/g, ""))}
            />
          </Field>
          <Field label="Имя (необязательно)">
            <input
              className={INPUT}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <button
            type="button"
            className="btn-primary btn-compact"
            disabled={!validId || add.isPending}
            onClick={() => add.mutate()}
          >
            <UserPlus className="w-4 h-4" aria-hidden="true" /> Добавить
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-secondary btn-compact"
            disabled={invite.isPending}
            onClick={() => invite.mutate()}
          >
            <Link2 className="w-4 h-4" aria-hidden="true" /> Создать ссылку-приглашение
          </button>
          {link && (
            <div className={`${CARD} flex items-center gap-2 px-3 py-2 min-w-0 max-w-full`}>
              <code className="text-[0.75rem] text-ink-2 truncate select-all">{link}</code>
              <button
                type="button"
                aria-label="Скопировать ссылку"
                className="shrink-0 text-ink-muted hover:text-ink"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(link)
                    .then(() => toast.success("Ссылка скопирована"));
                }}
              >
                <Copy className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </div>
    </Section>
  );
}

function ManagerRow({
  m,
  initData,
  onDone,
}: {
  m: StaffMember;
  initData: () => string;
  onDone: () => void;
}) {
  const [perms, setPerms] = useState<StaffPerm[]>(m.perms);
  const [open, setOpen] = useState(false);
  const dirty = [...perms].sort().join() !== [...m.perms].sort().join();

  const save = useMutation({
    mutationFn: () =>
      adminSetStaffPerms({ data: { initData: initData(), id: m.tg_user_id, perms } }),
    onSuccess: () => {
      toast.success("Права сохранены");
      onDone();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const remove = useMutation({
    mutationFn: () => adminRemoveStaff({ data: { initData: initData(), id: m.tg_user_id } }),
    onSuccess: () => {
      toast.success("Доступ отключён");
      onDone();
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const endSessions = useMutation({
    mutationFn: () => adminEndStaffSessions({ data: { initData: initData(), id: m.tg_user_id } }),
    onSuccess: () => toast.success("Вход на сайте завершён: менеджер войдёт заново через Telegram"),
    onError: (e) => toast.error(errorText(e)),
  });

  return (
    <li className="rounded-2xl border border-line p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          className="min-w-0 text-start"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="block text-ink">{m.name || "Без имени"}</span>
          <span className="block text-[0.75rem] text-ink-muted">ID {m.tg_user_id}</span>
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn-secondary btn-compact"
            onClick={() => setOpen(!open)}
          >
            {open ? "Свернуть" : "Права"}
          </button>
          <button
            type="button"
            aria-label="Отключить менеджера"
            className="btn-secondary btn-compact"
            disabled={remove.isPending}
            onClick={async () => {
              if (await confirmAction(`Отключить ${m.name || m.tg_user_id}?`)) remove.mutate();
            }}
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {m.perms.length ? (
          m.perms.map((p) => (
            <Badge key={p} tone="brand">
              {STAFF_PERM_LABEL[p]}
            </Badge>
          ))
        ) : (
          <Badge tone="warn">Без прав</Badge>
        )}
      </div>
      {open && (
        <div className="mt-3 space-y-3">
          <PermChecks value={perms} onChange={setPerms} disabled={save.isPending} />
          <button
            type="button"
            className="btn-primary btn-compact"
            disabled={!dirty || save.isPending}
            onClick={() => save.mutate()}
          >
            Сохранить права
          </button>
          <div className="border-t border-line pt-3">
            <p className="text-[0.75rem] text-ink-muted">
              Потерян телефон или ноутбук? Завершите вход менеджера на сайте: права останутся, он
              войдёт заново через Telegram.
            </p>
            <button
              type="button"
              className="btn-secondary btn-compact mt-2"
              disabled={endSessions.isPending}
              onClick={async () => {
                if (await confirmAction(`Завершить вход ${m.name || m.tg_user_id} на сайте?`))
                  endSessions.mutate();
              }}
            >
              <LogOut className="w-4 h-4" aria-hidden="true" /> Завершить вход на сайте
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
