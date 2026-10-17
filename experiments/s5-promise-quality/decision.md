# S5 decision

**Decision: continue to Gate 3 design, with shadow-only and review constraints.**

The repeat synthetic treatment met the fixed thresholds on an expanded frozen
fixture: holdout violation rate `0` versus baseline `0.45`, confidence-difference
upper bound `-0.2194`, no per-group regression, and mean drift within the 12-minute
limit. This is evidence for a bounded Gate 3 design only. Gate 3 must preserve
shadow-only behavior and define the observational protocol, confidence reporting,
drift monitoring, fairness/safety review and explicit owner approval before any
candidate can affect a live promise.
