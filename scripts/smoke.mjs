import { assertHealthPayload, assertReadyPayload, assertResponseHeaders } from "./smoke-checks.mjs";

const base = (process.argv[2] ?? "http://localhost:4173").replace(/\/$/, "");
const REQUEST_TIMEOUT_MS = 10_000;

const checks = [
  ["/healthz", 200, "application/json"],
  ["/", 200, "text/html"],
  ["/contact", 200, "text/html"],
  ["/profiles", 200, "text/html"],
  ["/premium", 200, "text/html"],
  ["/services", 200, "text/html"],
  ["/sitemap.xml", 200, "application/xml"],
  ["/robots.txt", 200, "text/plain"],
  ["/definitely-not-a-page", 404, ""],
];

async function fetchChecked(path, expectedStatus, expectedType) {
  const response = await fetch(`${base}${path}`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const type = response.headers.get("content-type") ?? "";
  const body = await response.text();
  console.log(`${path} -> ${response.status} ${type}`);
  if (response.status !== expectedStatus) {
    throw new Error(`${path}: expected status ${expectedStatus}, got ${response.status}`);
  }
  if (expectedType && !type.includes(expectedType)) {
    throw new Error(`${path}: expected content type containing ${expectedType}, got ${type}`);
  }
  assertResponseHeaders(path, response.headers);
  return body;
}

for (const [path, status, type] of checks) {
  await fetchChecked(path, status, type);
}

const health = JSON.parse(await fetchChecked("/healthz", 200, "application/json"));
assertHealthPayload(health);

// Railway probes /readyz, not /healthz. CI has a scratch Postgres, so exercise
// the exact deployment contract there without making preview smoke depend on a
// database that preview intentionally does not provision.
if (process.env.SMOKE_CHECK_READYZ === "1") {
  const ready = JSON.parse(await fetchChecked("/readyz", 200, "application/json"));
  assertReadyPayload(ready);
}

const sitemap = await fetchChecked("/sitemap.xml", 200, "application/xml");
if (!sitemap.includes("<urlset") || !sitemap.includes("/profiles?lang=en")) {
  throw new Error("/sitemap.xml: missing the public urlset or English profiles route");
}
if (/\/(admin|book\/|me)\b/.test(sitemap)) {
  throw new Error("/sitemap.xml: contains a private route");
}

const robots = await fetchChecked("/robots.txt", 200, "text/plain");
if (!/^Sitemap: .+\/sitemap\.xml$/m.test(robots)) {
  throw new Error("/robots.txt: missing the sitemap declaration");
}
if (!/^Disallow: \/admin/m.test(robots)) {
  throw new Error("/robots.txt: missing the admin disallow rule");
}

console.log(`Smoke checks passed for ${base}`);
