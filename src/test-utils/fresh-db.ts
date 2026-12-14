import postgres from "postgres";
import { installAutoVerify } from "./auto-verify";

/**
 * Gives a DB test file its own empty database next to TEST_DATABASE_URL and
 * returns its URL. Vitest runs test files in parallel, so files that drop and
 * recreate tables in one shared database would race each other.
 * `name` must be a short lowercase identifier unique to the test file.
 */
export async function freshDatabase(baseUrl: string, name: string): Promise<string> {
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`bad test database name: ${name}`);
  const url = new URL(baseUrl);
  const dbName = `${url.pathname.slice(1) || "postgres"}_${name}`;
  const admin = postgres(baseUrl, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.end();
  }
  url.pathname = `/${dbName}`;
  await installAutoVerify(url.toString());
  return url.toString();
}
