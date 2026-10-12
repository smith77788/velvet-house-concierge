import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parseProfileCaption } from "@/bot/parser";
import { normalizeProfile, type ProfileFields } from "@/lib/profile-format";

type Fixture = {
  name: string;
  input: string;
  expect: Partial<ProfileFields>;
};

const fixtures = JSON.parse(
  readFileSync(new URL("../test-fixtures/parser/cases.json", import.meta.url), "utf8"),
) as Fixture[];

describe("parser external fixtures", () => {
  test.each(fixtures.map((fixture) => [fixture.name, fixture] as const))("%s", (_name, fixture) => {
    const result = normalizeProfile(parseProfileCaption(fixture.input));
    expect(result.errors, "fixture must remain publishable").toEqual([]);
    expect(result.profile).toMatchObject(fixture.expect);
  });
});
