# Feature flags and staged rollout

`src/server/feature-rollout.ts` is a pure, in-memory contract for a future
staged-rollout layer. It is deliberately separate from the existing
`src/server/feature-flags.ts` implementation: this slice has no database,
operator mutation API, environment-variable lookup, or production-flow import.
The definitions in this file are not active product flags.

## Contract

Every definition must provide all of these fields:

```ts
const rollout = {
  key: "concierge.summary.v1",
  owner: "concierge-platform",
  default: false,
  audience: { kind: "percentage", percent: 25 },
  expiresAt: "2026-12-01T00:00:00.000Z",
  metricsKey: "concierge_summary_exposure",
  killSwitch: false,
} as const;
```

- `key` is a lowercase, stable identifier.
- `owner` identifies the team or accountable operator.
- `default` is the intended on/off value once the audience matches. Use
  `false` for a staged rollout until an explicit release decision enables it.
- `audience` is `all`, an allowlist of `users`, an allowlist of `roles`, or a
  deterministic `percentage` from 0 through 100.
- `expiresAt` is an ISO timestamp. Evaluation is off at the expiry instant.
- `metricsKey` is the privacy-safe key a future metrics layer may use.
- `killSwitch: true` is an explicit emergency override and always evaluates
  off, including when the flag is otherwise eligible.

## Evaluation rules

Callers pass `now` explicitly in `FeatureRolloutContext`. This keeps evaluation
pure and makes expiry behavior reproducible in tests.

Evaluation fails closed in this order:

1. A malformed definition returns `invalid_definition`.
2. An invalid clock returns `invalid_context`.
3. An explicit kill switch returns `killed`.
4. An expired definition returns `expired`.
5. A missing subject or non-matching audience returns
   `audience_mismatch`; percentage audiences require a non-empty subject ID.
6. A matching audience with `default: false` returns `default_off`.
7. Only then does evaluation return `enabled: true`.

Percentage assignment uses a stable FNV-1a bucket of `key:subjectId`, so the
same key and subject always receive the same result. The registry returns
`unknown_flag` and disabled for keys that are not registered.

## Registry boundaries

`FeatureRolloutRegistry` validates definitions at registration, rejects
duplicate keys, and returns defensive copies. It has no persistence or
side-effecting controls. `evaluateFeatureRollout` also validates directly and
returns a disabled result for malformed runtime input.

This slice intentionally does not import or modify `feature-flags.ts`, add a
flag to an application route, gate trust/payment/consent/publication logic, or
turn on a production rollout. A later integration slice must make those
changes explicitly and should preserve the fail-closed behavior.
