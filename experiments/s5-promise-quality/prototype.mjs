function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
}
export function baselineBuffer() {
  return 30;
}

export function trainShadowPolicy(receipts, minSamples = 5) {
  const groups = new Map();
  for (const receipt of receipts) {
    const values = groups.get(receipt.group) ?? [];
    values.push(receipt.delayMinutes);
    groups.set(receipt.group, values);
  }
  return Object.fromEntries(
    [...groups].map(([group, values]) => [
      group,
      values.length < minSamples
        ? { status: "unknown", sampleCount: values.length }
        : {
            status: "candidate",
            sampleCount: values.length,
            bufferMinutes: percentile(values, 0.9),
          },
    ]),
  );
}

export function violationRate(receipts, buffers) {
  if (!receipts.length) return 0;
  return (
    receipts.filter((receipt) => receipt.delayMinutes > buffers[receipt.group]).length /
    receipts.length
  );
}

export function wilsonInterval(successes, total, z = 1.96) {
  if (!total) return { low: 0, high: 0 };
  const rate = successes / total;
  const denominator = 1 + (z * z) / total;
  const center = (rate + (z * z) / (2 * total)) / denominator;
  const margin =
    (z / denominator) * Math.sqrt((rate * (1 - rate)) / total + (z * z) / (4 * total * total));
  return { low: Math.max(0, center - margin), high: Math.min(1, center + margin) };
}

export function groupViolationRates(receipts, buffers) {
  const groups = new Map();
  for (const receipt of receipts) {
    const current = groups.get(receipt.group) ?? { violations: 0, total: 0 };
    current.total += 1;
    if (receipt.delayMinutes > buffers[receipt.group]) current.violations += 1;
    groups.set(receipt.group, current);
  }
  return Object.fromEntries(
    [...groups].map(([group, result]) => [
      group,
      {
        ...result,
        rate: result.violations / result.total,
      },
    ]),
  );
}

export function meanDrift(train, holdout, maxAbsoluteMeanDelta = 12) {
  const groups = new Set([...train, ...holdout].map((receipt) => receipt.group));
  const report = Object.fromEntries(
    [...groups].map((group) => {
      const trainValues = train
        .filter((receipt) => receipt.group === group)
        .map((receipt) => receipt.delayMinutes);
      const holdoutValues = holdout
        .filter((receipt) => receipt.group === group)
        .map((receipt) => receipt.delayMinutes);
      const trainMean = trainValues.reduce((sum, value) => sum + value, 0) / trainValues.length;
      const holdoutMean =
        holdoutValues.reduce((sum, value) => sum + value, 0) / holdoutValues.length;
      const absoluteMeanDelta = Math.abs(holdoutMean - trainMean);
      return [
        group,
        {
          trainCount: trainValues.length,
          holdoutCount: holdoutValues.length,
          trainMean,
          holdoutMean,
          absoluteMeanDelta,
          withinThreshold: absoluteMeanDelta <= maxAbsoluteMeanDelta,
        },
      ];
    }),
  );
  return {
    groups: report,
    maxAbsoluteMeanDelta,
    passed: Object.values(report).every((item) => item.withinThreshold),
  };
}
