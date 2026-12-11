import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("public reviews respect profile visibility and freshness", () => {
  let db: typeof import("./db");
  let reviews: typeof import("./reviews");
  let live = "";
  let stale = "";
  let privateProfile = "";

  const profile = (name: string, over: Partial<import("./db").NewProfile> = {}) =>
    db.insertProfile({
      name,
      age: 24,
      city_slug: "moscow",
      languages: [],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available",
      travel_available: false,
      featured: false,
      status: "published",
      ...over,
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "reviews");
    db = await import("./db");
    reviews = await import("./reviews");
    await db.ensureSchema();
    await reviews.ensureReviewSchema();
    live = await profile("Открытая");
    stale = await profile("Устаревшая");
    privateProfile = await profile("Закрытая", { private: true });
    await db.sql()`UPDATE profiles SET updated_at = now() - interval '31 days' WHERE id = ${stale}`;
    await db.sql()`
      INSERT INTO reviews (profile_id, profile_name, rating, text, status)
      VALUES
        (${live}, 'Открытая', 5, 'Живой отзыв профиля!', 'approved'),
        (${stale}, 'Устаревшая', 1, 'Старый отзыв профиля!', 'approved'),
        (${privateProfile}, 'Закрытая', 1, 'Закрытый отзыв профиля!', 'approved'),
        (NULL, NULL, 3, 'Общий отзыв сервиса!', 'approved')`;
  });

  afterAll(async () => {
    await db?.closeDb();
  });

  // Qualifying quotes must have at least 20 characters. Even the hidden rows meet that rule.
  it("hides stale and private profile reviews from both public paths", async () => {
    const own = await reviews.listApproved(live);
    expect(own).toHaveLength(1);
    expect(own[0]?.profileName).toBe("Открытая");

    const all = await reviews.listApproved();
    expect(all).toHaveLength(2);
    expect(all.map((review) => review.profileName)).toEqual(
      expect.arrayContaining(["Открытая", null]),
    );

    const summary = await reviews.reviewSummary();
    expect(summary).toMatchObject({ count: 2, average: 4 });
    expect(summary.quotes.map((review) => review.text)).toEqual(
      expect.arrayContaining(["Общий отзыв сервиса!", "Живой отзыв профиля!"]),
    );
  });
  it("counts short approved ratings without quoting them", async () => {
    const shortText = "Короткий отзыв";
    await db.sql()`
      INSERT INTO reviews (rating, text, status)
      VALUES (4, ${shortText}, 'approved')`;
    try {
      expect((await reviews.listApproved()).map((review) => review.text)).toContain(shortText);
      const summary = await reviews.reviewSummary();
      expect(summary).toMatchObject({ count: 3, average: 4 });
      expect(summary.quotes.map((review) => review.text).sort()).toEqual(
        ["Общий отзыв сервиса!", "Живой отзыв профиля!"].sort(),
      );
    } finally {
      await db.sql()`DELETE FROM reviews WHERE text = ${shortText}`;
    }
  });
});
