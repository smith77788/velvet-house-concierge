-- Executed only in the CI job's disposable PostgreSQL service, after readiness.
-- Return the actual default UUID so the screenshot suite checks real SSR data.
INSERT INTO profiles (name, age, city_slug, status, private, short_intro)
VALUES ('Visual smoke fixture', 28, 'moscow', 'published',FALSE, 'Synthetic CI profile')
RETURNING id;
