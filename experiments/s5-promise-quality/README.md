# S5 — Closed-Loop Promise Quality

## Hypothesis

A receipt-linked, group-specific shadow policy can identify promise windows that
are inaccurate more effectively than one global buffer, without changing live
rules automatically.

## Baseline and treatment

Baseline uses one fixed 30-minute buffer for every synthetic group. Treatment
trains a group-specific 90th percentile buffer on the first six receipts, applies
it only to a held-out set, and emits a candidate policy report. It never mutates a
rule, sends a message or writes production data.

## Fixed thresholds

- Holdout violation rate must not exceed baseline.
- Candidate report must include sample count and be shadow-only.
- No automatic rule mutation.
- A group with fewer than five training receipts must remain unknown.

Fixtures contain 24 synthetic receipts: two groups, 12 training and 12 holdout.
Each record contains opaque receipt ID, group, promised buffer and observed delay;
no user, profile, city-person link or payment data is used.
