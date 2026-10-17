import crypto from "node:crypto";

const rules = {
  received: { code: "clarify", owner: "manager", permission: "leads", slaMinutes: 10 },
  availability: {
    code: "verify-availability",
    owner: "manager",
    permission: "leads",
    slaMinutes: 15,
  },
  payment: { code: "verify-payment", owner: "manager", permission: "payments", slaMinutes: 5 },
  confirmed: { code: "show-confirmation", owner: "client", permission: null, slaMinutes: 0 },
};

function token(input) {
  return crypto.createHash("sha256").update(JSON.stringify(input)).digest("hex").slice(0, 16);
}

export function deriveAction(input) {
  const rule = rules[input.state];
  if (!rule) return { status: "blocked", reason: "unknown_state", actions: [] };
  if (input.blockers?.length) return { status: "blocked", reason: input.blockers[0], actions: [] };
  if (rule.permission && !input.permissions?.includes(rule.permission))
    return { status: "blocked", reason: "permission_required", actions: [] };
  const action = {
    code: rule.code,
    owner: rule.owner,
    slaMinutes: rule.slaMinutes,
    permission: rule.permission,
  };
  return {
    status: "ready",
    actions: [
      {
        ...action,
        idempotencyToken: token({ caseId: input.caseId, version: input.version, ...action }),
      },
    ],
  };
}
export function project(action, surface) {
  if (action.status === "blocked") return { surface, status: "blocked", reason: action.reason };
  return {
    surface,
    status: "ready",
    actionCode: action.actions[0].code,
    token: action.actions[0].idempotencyToken,
  };
}

export function staticBaseline(state) {
  return state === "payment"
    ? { status: "ready", actionCode: "confirm" }
    : { status: "ready", actionCode: "review" };
}
