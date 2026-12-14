import { installAutoVerify } from "./auto-verify";

// Vitest globalSetup of the "db" project: see installAutoVerify.
export default async function setup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  if (url) await installAutoVerify(url);
}
