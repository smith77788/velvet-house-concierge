import postgres from "postgres";

/**
 * Test databases only. The 18+/consent gate (ensurePublicationGate in
 * src/server/db.ts) keeps a profile out of the catalogue until a manager has
 * recorded a document check and consent. Most DB tests are about other things
 * and publish profiles directly; this installs, in the given TEST database, an
 * event trigger that gives every newly created `profiles` table an
 * AFTER INSERT trigger recording a valid check and consent for each new row,
 * exactly as a manager would before publishing.
 *
 * A test of the gate itself turns this off for its own database with
 * `ALTER DATABASE <db> SET vhc_test.auto_verify = 'off'` (new connections).
 * Never installed outside the test suite.
 */
export async function installAutoVerify(url: string): Promise<void> {
  const db = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await db.unsafe(`
      CREATE OR REPLACE FUNCTION vhc_test_auto_verify_row() RETURNS trigger
      LANGUAGE plpgsql AS $fn$
      BEGIN
        IF coalesce(current_setting('vhc_test.auto_verify', true), 'on') <> 'off' THEN
          INSERT INTO profile_compliance
            (profile_id, age_checked_at, age_checked_by, age_doc, consent_at, consent_by)
          VALUES (NEW.id, now(), 'test', 'passport', now(), 'test')
          ON CONFLICT (profile_id) DO NOTHING;
        END IF;
        RETURN NULL;
      END
      $fn$`);
    await db.unsafe(`
      CREATE OR REPLACE FUNCTION vhc_test_auto_verify_ddl() RETURNS event_trigger
      LANGUAGE plpgsql AS $fn$
      DECLARE r record;
      BEGIN
        FOR r IN SELECT * FROM pg_event_trigger_ddl_commands()
          WHERE command_tag = 'CREATE TABLE' AND object_type = 'table'
        LOOP
          IF r.object_identity = 'profiles' OR r.object_identity LIKE '%.profiles' THEN
            EXECUTE format(
              'CREATE TRIGGER vhc_test_auto_verify AFTER INSERT ON %s ' ||
              'FOR EACH ROW EXECUTE FUNCTION public.vhc_test_auto_verify_row()',
              r.object_identity);
          END IF;
        END LOOP;
      END
      $fn$`);
    await db.unsafe(`DROP EVENT TRIGGER IF EXISTS vhc_test_auto_verify`);
    await db.unsafe(`
      CREATE EVENT TRIGGER vhc_test_auto_verify ON ddl_command_end
      WHEN TAG IN ('CREATE TABLE')
      EXECUTE FUNCTION vhc_test_auto_verify_ddl()`);
  } finally {
    await db.end();
  }
}
