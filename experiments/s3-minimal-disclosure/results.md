# S3 results

Commands:

```text
node experiments/s3-minimal-disclosure/prototype.test.mjs
node experiments/s3-minimal-disclosure/run.mjs
```

Observed result:

```json
{
  "fixture": "5 synthetic claim checks",
  "baseline": { "acceptedUnsafe": 4 },
  "treatment": { "acceptedUnsafe": 0, "validAccepted": 1, "sourceFieldsReturned": 0 },
  "thresholds": { "acceptedUnsafe": 0, "validAccepted": 1, "sourceFieldsReturned": 0 }
}
```

The prototype assertions passed: 6. The result is a protocol test, not identity
verification and not legal evidence of age or consent.
