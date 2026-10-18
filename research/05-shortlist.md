# Gate 1 — shortlist и решение о прототипах

## Selection rule

Оценка 1–5: impact, feasibility и defensibility. `Time-to-value` — ожидаемое
время до первого измеримого результата при сохранении текущего монолита. Это
исследовательская приоритизация, не подтверждённый бизнес-результат.

## Shortlist (до пяти, без фиктивной квоты)

| ID  | Mechanism                                          | Impact | Feasibility | Defensibility | Time-to-value | Решение                                   |
| --- | -------------------------------------------------- | -----: | ----------: | ------------: | ------------- | ----------------------------------------- |
| S1  | Contradiction Resolution Ledger (B03/X11)          |      5 |           4 |             5 | 2–3 weeks     | prototype                                 |
| S2  | Counterfactual Alternatives Frontier (A05/B04/C09) |      5 |           3 |             5 | 3–4 weeks     | prototype                                 |
| S3  | Minimal Disclosure Exchange (A06/C03)              |      5 |           3 |             5 | 3–4 weeks     | prototype                                 |
| S4  | State-Derived Work Kernel (B02/C01)                |      5 |           4 |             4 | 2–3 weeks     | prototype                                 |
| S5  | Closed-Loop Promise Quality (A10/C10)              |      4 |           3 |             5 | 3–5 weeks     | prototype only after measurement contract |

### S1 — Contradiction Resolution Ledger

**Why selected:** Current system has many correct local signals, but no explicit
object for “profile says X, calendar says Y, commitment says Z”. A fail-closed
ledger could become the shared unit between client explanation and manager work.

**Minimal mechanism:** pure contract for contradiction id, claims, provenance,
severity, affected actions, state (`open`, `acknowledged`, `resolved`,
`rejected`), resolution reason, actor and version. It must not change live data in
Gate 2. Synthetic cases compare last-write-wins baseline against explicit ledger.

**Why not merely CRM:** the value is in blocking only dependent actions while
preserving the conflicting evidence and generating the same safe reason in both
projections.

### S2 — Counterfactual Alternatives Frontier

**Why selected:** Existing alternatives and holds answer “can I write this?” but
not “what safe choices exist before I write it?”. A bounded simulator can produce
feasible alternatives with explicit uncertainty and affected commitments.

**Minimal mechanism:** deterministic in-memory planner over synthetic legs/resources
and current commitments; output a Pareto frontier. Simulation cannot reserve,
notify or reveal another client’s details.

**Why not ordinary recommendations:** output is constrained by proof-carrying
availability and conflicts, not a similarity score.

### S3 — Minimal Disclosure Exchange

**Why selected:** Trust and privacy are valuable only when they alter safe workflow
without exposing documents or turning people into scores.

**Minimal mechanism:** two actors exchange purpose-bound derived claims (for
example, “fresh review exists” or “client gate satisfied”), each with issuer,
expiry, audience, purpose and revocation. Synthetic policy tests attempt to replay
or over-disclose claims.

**Why not ordinary verification:** it is a selective disclosure protocol for
workflow transitions, not a new login or a public badge.

### S4 — State-Derived Work Kernel

**Why selected:** Admin panels currently show information, but the system does not
prove one safe next action across admin, bot and Mini App. This is a measurable
operational capability.

**Minimal mechanism:** pure policy input -> deterministic action list with owner,
SLA, blocker, required permission, expiry and idempotency token. The prototype
must check that client projection, manager projection and bot copy derive from the
same decision.

**Why not a task list:** work is derived from case truth and cannot become a
second mutable source of state.

### S5 — Closed-Loop Promise Quality

**Why selected:** Existing analytics can count events, but not whether a specific
promise was accurate. A receipt-linked, shadow-only feedback loop could improve
rules without automatic policy mutation.

**Minimal mechanism:** synthetic receipt outcomes -> aggregate calibration report
-> candidate policy change -> shadow evaluation and rollback decision. No live
customer feedback or production rule changes in Gate 2.

**Why not ordinary analytics:** candidate rules must be evaluated against a frozen
baseline and carry safety guardrails; a dashboard alone does not qualify.

## Alternatives and rejection reasons

| Candidate                           | Decision              | Reason                                                                                       |
| ----------------------------------- | --------------------- | -------------------------------------------------------------------------------------------- |
| A01 Intent Capsule as a new feature | hold                  | pure core already exists; first validate integration gap rather than duplicate it            |
| A02 Evidence Lens                   | hold                  | overlaps Trust Passport; revisit only as a projection of S1/S3                               |
| A03 Confidence matching             | reject for this cycle | current smart search/match is already a neighboring feature; no distinct experiment yet      |
| A04/C04 negotiation                 | hold                  | depends on S1 and S4 version/contradiction semantics                                         |
| A07 receipt                         | defer                 | useful supporting artifact for S2/S4, not standalone mechanism                               |
| A08 multi-city composer             | defer                 | planner/holds are already substantial; test S2 first                                         |
| A09 privacy continuity              | defer                 | requires device-level Telegram QA unavailable in current environment                         |
| B01 evidence graph                  | hold                  | schema and sensitive data boundary need S3 threat model first                                |
| B05 freshness budget                | hold                  | can be a policy input to S1/S4, not independent until measured                               |
| B06 duplicate fence                 | defer                 | pure duplicate core already exists; integration is important but not a new Genesis mechanism |
| B07 consent ledger                  | hold                  | likely dependency of S3; avoid two competing consent sources                                 |
| B08/B09 bulk/recovery               | defer                 | operationally valuable but not enough evidence of new client capability                      |
| B10 observability                   | supporting work       | required for every experiment, not counted as innovation                                     |
| C02 Promise compiler                | merge into S2/S4      | existing commitment/service-contract work makes it a dependency, not a separate fifth idea   |
| C05 Availability-to-UX              | merge into S2         | must be tested as part of simulated conflict outcome                                         |
| C06 Trust-to-routing                | merge into S3/S4      | sensitive routing requires disclosure and policy gates first                                 |
| C08 payment reconciliation          | defer                 | quote lock/Stars states exist; needs provider test environment before claiming novelty       |

## Gate 2 prerequisites (not started)

Before any prototype is approved, the owner must choose which of S1–S5 may enter
Gate 2. Each approved concept then needs its own `experiments/<concept>/` folder,
frozen baseline, synthetic fixtures, negative scenarios, metric thresholds and
decision table. No selected concept has been integrated into production by this
commit.

## Revalidation на `9029f4f`

Эта таблица остаётся Gate 1 shortlist, а не разрешением на production
интеграцию. После неё в `main` появились частичные срезы, которые нельзя
ретроспективно считать прошедшими Gate 2–5:

| Срез | Текущий статус          | Почему не `fully ready`                                                 |
| ---- | ----------------------- | ----------------------------------------------------------------------- |
| S1   | `partial manager pilot` | Нет baseline, outcome-метрик и независимой E2E-приёмки                  |
| S2   | `backend prototype`     | Нет canonical snapshot и клиентского end-to-end flow                    |
| S3   | `partial manager pilot` | Production issuer/configuration и client disclosure evidence неизвестны |
| S4   | `backend prototype`     | Нет доказанного parity source для Mini App, manager и bot               |
| S5   | `shadow contract`       | Нет реальных receipt/outcome данных и rollback decision                 |

Ни один из пяти механизмов не получает статус «полностью готов» только на
основании текущего diff или числа тестов.

## Gate 2 re-run и переход к Gate 3

S1–S4 прошли свои изолированные synthetic thresholds ранее. S5 после повторного
эксперимента на 80 synthetic receipts также прошёл: holdout violation rate `0`
против baseline `0.45`, confidence-difference upper bound `-0.2194`, drift и
per-group regression checks — passed, automatic mutations — `0`, shadow-only —
`true`. Это разрешает только Gate 3 architecture design, но не production
интеграцию. Артефакты Gate 3: `research/06-gate3-adr.md`,
`research/07-gate3-contracts.md`, `research/08-gate3-threat-model.md` и
`research/09-gate3-rollout.md`.
