# S2 — Counterfactual Alternatives Frontier

## Hypothesis

A read-only simulation that includes transfer buffers and resource conflicts will
avoid unsafe alternatives that a direct/greedy availability check would offer,
while retaining at least two feasible choices when they exist.

## Baseline and treatment

Baseline accepts the first proposal whose individual legs are not busy; it ignores
the transfer buffer between legs. Treatment evaluates all bounded proposals,
checks every resource interval plus required transfer buffer, and returns the
non-dominated feasible frontier. Treatment never reserves or mutates state.

## Fixed thresholds

- Zero conflict escapes in seeded scenarios.
- At least two frontier options in the multi-option fixture.
- Zero writes, notifications or reservation mutations.
- Every returned option contains proof inputs and an uncertainty flag.

Fixtures use synthetic resource keys and ISO timestamps only. Negative tests cover
overlap, insufficient transfer buffer, malformed leg ordering and empty frontier.
