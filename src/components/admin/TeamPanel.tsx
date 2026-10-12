import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, Link2, Trash2, UserPlus } from "lucide-react";
import {
  adminAddStaff,
  adminInviteStaff,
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
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin-staff"] });

  return (
    <div className="space-y-4">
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
        </div>
      )}
    </li>
  );
}
