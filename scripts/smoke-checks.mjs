const SECRET_MARKERS = ["BOT_TOKEN", "DATABASE_URL", "BACKUP_PASSWORD"];

export function assertHealthPayload(payload) {
  if (!payload || payload.ok !== true || payload.web !== true) {
    throw new Error("/healthz: expected { ok: true, web: true }");
  }
  const serialized = JSON.stringify(payload);
  const leaked = SECRET_MARKERS.find((marker) => serialized.includes(marker));
  if (leaked) {
    throw new Error(`/healthz: response contains secret marker ${leaked}`);
  }
}

export function assertResponseHeaders(path, headers) {
  if (path === "/healthz" && headers.get("cache-control") !== "no-store") {
    throw new Error("/healthz: must be no-store");
  }
  if (headers.get("x-content-type-options") !== "nosniff") {
    throw new Error(`${path}: missing x-content-type-options: nosniff`);
  }
}
