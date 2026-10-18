# S5 — Closed-Loop Promise Quality

## Hypothesis

A receipt-linked, group-specific shadow policy can identify promise windows that
are inaccurate more effectively than one global buffer, without changing live
rules automatically.

## Baseline and treatment

Baseline uses one fixed 30-minute buffer for every synthetic group. Treatment
trains a group-specific 90th percentile buffer on 20 receipts per group, applies
it only to a held-out set, and emits a candidate policy report. It never mutates a
rule, sends a message or writes production data.

## Fixed thresholds

- Holdout violation rate must not exceed baseline.
- Candidate report must include sample count and be shadow-only.
- The 95% Wilson interval's treatment-vs-baseline upper difference must be at
  most zero.
- No group may regress against baseline, and train/holdout mean drift must stay
  within 12 minutes.
- No automatic rule mutation.
- A group with fewer than five training receipts must remain unknown.

The repeat fixture contains 80 synthetic receipts: two groups, 40 training and 40
holdout. It includes a deterministic train/holdout drift check and per-group
fairness/safety regression check. Each record contains opaque receipt ID, group,
promised buffer and observed delay; no user, profile, city-person link or payment data is used.
