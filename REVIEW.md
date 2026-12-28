# Review instructions

Failure in this repo means a profile is shown without a recorded 18+ and consent check, a client's contact or a
person's photo reaches someone who shouldn't see it, or `main` deploys something that doesn't start. That's always
Important.

- A claim about behavior needs a file and a line as evidence.
- If a bug is part of a pattern, say so, so every case gets fixed.
- Personal data (contacts, chat history, photos) stays encrypted at rest and leaves only through the paths in
  `docs/data-privacy.md`.
- Admin and manager actions are checked on the server, not only hidden in the UI.
- New strings exist in ru, en and ar; Arabic layout is right-to-left.
- A test deleted, skipped or loosened to get green is Important.
- Skip lockfiles, generated code and anything CI already checks.
- Style and naming are a Nit. Report five of those at most.
- On a new round, review only what changed since your last review.
