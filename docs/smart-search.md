# Multilingual smart search MVP

`src/server/smart-search.ts` is a deterministic, network-free concierge parser. It accepts a short natural-language request in Russian, English or Arabic and returns a typed `SmartSearchResult`:

- `filters.citySlugs` contains only cities known by the existing `CITIES` registry;
- `filters.age` is an inclusive range and is read only from explicit age markers (`лет`, `years`, `y`, `yo`, `y/o`, `سنة` and range forms);
- `filters.languages` uses the existing Russian profile language values (`Русский`, `Английский`, etc.);
- `filters.period` contains inclusive ISO date bounds for relative periods, weekdays and explicit dates;
- `filters.requestType` distinguishes profile search, availability, pricing and booking;
- `needsClarification`, `confidence` and `unresolved` allow the UI or bot to ask a precise follow-up;
- `reply` is a localised safe fallback. It never claims that an inventory item, price or booking exists.

The server entry point is `src/lib/smart-search.server.ts` (`smartSearch`). It validates the request and returns the same contract. It intentionally does not query the catalogue: the next integration layer must apply the returned filters through the existing access-controlled catalogue/search path, including paid-catalogue rules and calendar availability. This prevents a parser request from bypassing visibility checks and prevents fabricated results when the database is empty.

Relative periods accept a caller-supplied `referenceDate`; production callers should omit it, while replay/tests can provide an ISO timestamp. The parser truncates input to 500 characters and treats unknown cities and bare numbers as unresolved rather than guessing.

## Integration checklist

1. Pass the user message to `smartSearch` from the existing bot or Mini App entry point.
2. If `needsClarification` is true, show `reply` and collect one missing constraint.
3. Map `citySlugs`, `age`, `languages` and `period` into the existing catalogue/calendar filters.
4. Return only profiles received from the existing access-controlled catalogue; an empty result must remain an honest empty state.
5. Keep `reply` for pricing/booking as a hand-off prompt until a manager confirms the current amount and availability.
