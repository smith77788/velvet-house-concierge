import { sql } from "../db";
import { ensureAnalyticsSchema } from "../analytics";
import { ensureCrmSchema } from "../crm";
import { BUILTIN_SOURCES, sourceCodeForClient } from "./sources";
import { hideSmall } from "./reports";

// Where requests get lost, per source the guest came from: how many people
// arrived, how many sent a request, how many got an answer, how many still
// wait, how many paid, fell through or took place. Works with the module off:
// the source comes from the card (start link, card source) unless the module
// has recorded a first touch. Counts only; no names, contacts or request text.

/** A request still "new" after this long is waiting too long for an answer. */
export const WAITING_MINUTES = 60;

export type FunnelRow = {
  source: string;
  note: string;
  people: number | null;
  requests: number | null;
  answered: number | null;
  waiting: number;
  paid: number | null;
  lost: number | null;
  done: number | null;
  /** Share of requests that took place, %. */
  doneRate: number | null;
  medianAnswerMinutes: number | null;
};

export type FunnelLead = {
  source: string;
  answered: boolean;
  waiting: boolean;
  paid: boolean;
  lost: boolean;
  done: boolean;
  answerMinutes: number | null;
};

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
}

/** Fold leads and new people into rows; biggest leak (waiting, then lost) first. */
export function foldFunnel(
  leads: FunnelLead[],
  people: Map<string, number>,
  exact: boolean,
  notes: Record<string, string> = {},
): FunnelRow[] {
  const by = new Map<string, FunnelLead[]>();
  for (const l of leads) by.set(l.source, [...(by.get(l.source) ?? []), l]);
  const codes = new Set([...by.keys(), ...people.keys()]);
  const rows: FunnelRow[] = [];
  for (const code of codes) {
    const ls = by.get(code) ?? [];
    const n = (f: (l: FunnelLead) => boolean) => ls.filter(f).length;
    const done = n((l) => l.done);
    rows.push({
      source: code,
      note: notes[code] ?? BUILTIN_SOURCES[code]?.note ?? "",
      people: hideSmall(people.get(code) ?? 0, exact),
      requests: hideSmall(ls.length, exact),
      answered: hideSmall(
        n((l) => l.answered),
        exact,
      ),
      // A request nobody answered is a loss the team can still fix: always exact.
      waiting: n((l) => l.waiting),
      paid: hideSmall(
        n((l) => l.paid),
        exact,
      ),
      lost: hideSmall(
        n((l) => l.lost),
        exact,
      ),
      done: hideSmall(done, exact),
      doneRate:
        ls.length && (exact || ls.length >= 5) ? Math.round((done / ls.length) * 100) : null,
      medianAnswerMinutes: median(
        ls.map((l) => l.answerMinutes).filter((m): m is number => m != null),
      ),
    });
  }
  const raw = (code: string) => by.get(code) ?? [];
  return rows.sort(
    (a, b) =>
      b.waiting - a.waiting ||
      raw(b.source).filter((l) => l.lost).length - raw(a.source).filter((l) => l.lost).length ||
      raw(b.source).length - raw(a.source).length ||
      a.source.localeCompare(b.source),
  );
}

export async function sourceFunnel(opts: { days: number; exact: boolean }): Promise<FunnelRow[]> {
  await ensureCrmSchema();
  await ensureAnalyticsSchema();
  const s = sql();
  const [t] = await s<{ rooms: string | null; touches: string | null; srcs: string | null }[]>`
    SELECT to_regclass('request_rooms')::text AS rooms,
      to_regclass('mkt_source_touches')::text AS touches,
      to_regclass('mkt_sources')::text AS srcs`;
  const since = s`now() - make_interval(days => ${opts.days})`;
  const firstTouch = t.touches
    ? s`(SELECT src.code FROM mkt_source_touches mt JOIN mkt_sources src ON src.id = mt.source_id
         WHERE mt.client_id = c.id ORDER BY mt.touched_at, mt.id LIMIT 1)`
    : s`NULL::text`;
  const rows = await s<
    {
      client_id: string | null;
      start_param: string | null;
      card_source: string | null;
      touch: string | null;
      status: string;
      outcome: string | null;
      answered: boolean;
      paid: boolean;
      cancelled: boolean;
      completed: boolean;
      waiting: boolean;
      answer_minutes: number | null;
    }[]
  >`
    SELECT l.client_id, c.start_param, c.source AS card_source, ${firstTouch} AS touch,
      l.status, l.outcome,
      (l.status <> 'new' OR EXISTS (SELECT 1 FROM lead_status_log g
        WHERE g.lead_id = l.id AND g.status <> 'new')) AS answered,
      ${
        t.rooms
          ? s`EXISTS (SELECT 1 FROM request_rooms r WHERE r.lead_id = l.id
              AND r.state IN ('confirmed', 'completed'))`
          : s`false`
      } AS paid,
      ${
        t.rooms
          ? s`EXISTS (SELECT 1 FROM request_rooms r WHERE r.lead_id = l.id AND r.state = 'cancelled')`
          : s`false`
      } AS cancelled,
      ${
        t.rooms
          ? s`EXISTS (SELECT 1 FROM request_rooms r WHERE r.lead_id = l.id AND r.state = 'completed')`
          : s`false`
      } AS completed,
      (l.status = 'new' AND l.created_at < now() - make_interval(mins => ${WAITING_MINUTES})
        AND NOT EXISTS (SELECT 1 FROM lead_status_log g
          WHERE g.lead_id = l.id AND g.status <> 'new')) AS waiting,
      (SELECT EXTRACT(EPOCH FROM (min(g.created_at) - l.created_at)) / 60 FROM lead_status_log g
        WHERE g.lead_id = l.id AND g.status <> 'new')::float AS answer_minutes
    FROM leads l LEFT JOIN clients c ON c.id = l.client_id
    WHERE l.created_at >= ${since}`;
  const people = await s<
    { start_param: string | null; card_source: string | null; touch: string | null }[]
  >`
    SELECT c.start_param, c.source AS card_source, ${firstTouch} AS touch
    FROM clients c WHERE COALESCE(c.bot_started_at, c.first_seen_at) >= ${since}`;
  const codeOf = (r: {
    start_param: string | null;
    card_source: string | null;
    touch: string | null;
  }) => r.touch ?? sourceCodeForClient(r.start_param, r.card_source);
  const notes: Record<string, string> = {};
  if (t.srcs) {
    for (const r of await s<{ code: string; note: string }[]>`SELECT code, note FROM mkt_sources`)
      if (r.note) notes[r.code] = r.note;
  }
  const leads: FunnelLead[] = rows.map((r) => {
    const done = r.completed || (r.status === "closed" && r.outcome === "done");
    return {
      source: r.client_id ? codeOf(r) : "no_card",
      answered: r.answered,
      waiting: r.waiting,
      paid: r.paid || done,
      lost: !done && (r.cancelled || (r.status === "closed" && r.outcome === "lost")),
      done,
      answerMinutes:
        r.answer_minutes != null && r.answer_minutes >= 0 ? Math.round(r.answer_minutes) : null,
    };
  });
  const byPeople = new Map<string, number>();
  for (const p of people) byPeople.set(codeOf(p), (byPeople.get(codeOf(p)) ?? 0) + 1);
  return foldFunnel(leads, byPeople, opts.exact, {
    no_card: "Заявка без карточки клиента",
    ...notes,
  });
}
