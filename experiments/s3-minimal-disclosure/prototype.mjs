export function issueClaim(input) {
  if (!input || !input.id || !input.audience || !input.purpose || !input.code)
    throw new Error("INVALID_CLAIM");
  if (input.expiresAt <= input.issuedAt) throw new Error("INVALID_EXPIRY");
  return {
    id: input.id,
    audience: input.audience,
    purpose: input.purpose,
    code: input.code,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
    revokedAt: null,
  };
}

export function authorize(claim, request, now, revokedIds = new Set()) {
  if (!claim || revokedIds.has(claim.id) || claim.revokedAt)
    return { ok: false, reason: "revoked" };
  if (now >= claim.expiresAt) return { ok: false, reason: "expired" };
  if (claim.audience !== request.audience) return { ok: false, reason: "wrong_audience" };
  if (claim.purpose !== request.purpose) return { ok: false, reason: "wrong_purpose" };
  return { ok: true, derivedCode: claim.code };
}

export function booleanBaseline(flag, _request) {
  return flag === true;
}
