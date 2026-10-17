function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
}
export function baselineBuffer() { return 30; }

export function trainShadowPolicy(receipts, minSamples = 5) {
  const groups = new Map();
  for (const receipt of receipts) {
    const values = groups.get(receipt.group) ?? [];
    values.push(receipt.delayMinutes);
    groups.set(receipt.group, values);
  }
  return Object.fromEntries([...groups].map(([group, values]) => [group, values.length < minSamples ? { status: "unknown", sampleCount: values.length } : { status: "candidate", sampleCount: values.length, bufferMinutes: percentile(values, 0.9) }]));
}

export function violationRate(receipts, buffers) {
  if (!receipts.length) return 0;
  return receipts.filter((receipt) => receipt.delayMinutes > buffers[receipt.group]).length / receipts.length;
}
