# Import and duplicate decision guide

## What the importer currently does

The implemented flow is:

`Telegram post/album → parser → canonical normalization → validation → source/exact duplicate lookup → preview → publish, draft, update, or cancel`.

The parser recognizes field labels and free-form hints for name, age, city, height, languages, interests, availability, travel, featured, intro, and bio. Arabic-Indic digits are normalized for numeric fields. A field such as `Города: Dubai, Abu Dhabi` or a location line with multiple known cities keeps the first city as primary and the rest as secondary locations; the intake preview shows all of them and a confirmed import persists them in `profile_locations`. Supported city and language aliases are defined in `src/bot/parser.ts` and `src/lib/cities.ts`; an unknown city is retained as `cityRaw` and blocks publication until the admin chooses a known city.

## Operator decision tree

1. **Is this the same Telegram channel post?**
   - Yes: the source chat/message lookup finds the existing profile. Choose `✅ Обновить` if the new post is authoritative, or cancel if it is not.
   - No: continue.
2. **Does the normalized profile exactly match an existing profile?**
   - Yes: the canonical comparison matches name, age, primary city, languages, interests, short intro, bio, and height. The preview identifies the existing profile. Choose update rather than creating another entry.
   - No: continue.
3. **Could it be the same person with changed fields/photos?**
   - Current software has no similarity-based possible-duplicate queue or diff review. Do not create a second profile silently. Stop, compare the candidate with the existing record manually in the admin UI, and either update the existing record or keep the new profile as a draft until the owner decides.
4. **Is the source ambiguous or incomplete?**
   - Keep it in draft, edit the missing fields, and obtain an authoritative source before publishing.

## What is removed or skipped

The public canonical copy removes contacts, links, hashtags, prices, and body parameters. Videos and unsupported media files are skipped; the preview reports how many were skipped. This is intentional data minimization, not a signal that the source was fully imported.

## Safe import procedure

- Forward the whole post or album, not a screenshot of only part of it.
- Read every preview warning and error before taking an action.
- Correct the city with the city button when the parser did not resolve it.
- Check age and non-empty name/bio requirements.
- Confirm whether the profile is public or closed before pressing publish.
- Verify photo count and ordering.
- After publishing, open the resulting profile and confirm the displayed canonical copy.
- If a duplicate was created accidentally, hide it immediately, preserve the source details, and ask the owner before deleting or merging. There is no generic merge/rollback button.

## Roadmap status

Implemented: source-post re-forward update, exact canonical duplicate lookup, preview before save, draft mode, normalized RU/EN/AR parsing, skipped-media reporting, and durable import provenance. A confirmed Telegram import stores the source kind, chat/message identifiers, received timestamp, bounded original caption, operator id, and skipped-media count in `profiles.source_payload`; the append-only `profile_audit_events` row uses the same `telegram:<operator-id>` actor for create/update decisions. Editing an existing catalogue row without a new source keeps its previous provenance intact while still recording the operator action.

Not implemented: fuzzy/similarity matching, a persisted possible-duplicate queue, field/photo/source diff UI, merge/keep decisions, import dry-run, and an operator-facing import history/audit viewer. Exact canonical imports are serialized by fingerprint, so concurrent equivalent confirmations resolve to one profile; this does not auto-merge similar-but-different profiles. The roadmap requirement “nothing silently lost” is only partially met today: warnings are shown for some skipped/invalid data, but there is no durable import report for every source field.
