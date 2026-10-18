export const CONTROLLED_EXPERIMENTS = {
  profile_ranking_explanations_v1: {
    control: "legacy-ranking",
    treatment: "explained-ranking",
    rolloutPercent: 25,
  },
} as const;

export type ControlledExperimentKey = keyof typeof CONTROLLED_EXPERIMENTS;
export type ControlledVariant<K extends ControlledExperimentKey> =
  (typeof CONTROLLED_EXPERIMENTS)[K]["control"] | (typeof CONTROLLED_EXPERIMENTS)[K]["treatment"];

const SAFE_ANONYMOUS_SUBJECT = /^[a-z0-9]{8,32}$/;

function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

/**
 * Deterministic client-side assignment for anonymous session subjects only.
 * Invalid values deliberately fall back to control, so a Telegram ID, email,
 * contact or free-form text can never become an experiment key by accident.
 */
export function assignControlledExperiment<K extends ControlledExperimentKey>(
  key: K,
  anonymousSubject: string,
): ControlledVariant<K> {
  const experiment = CONTROLLED_EXPERIMENTS[key];
  if (!SAFE_ANONYMOUS_SUBJECT.test(anonymousSubject))
    return experiment.control as ControlledVariant<K>;
  const bucket = hash(`${key}:${anonymousSubject}`) % 100;
  return (
    bucket < experiment.rolloutPercent ? experiment.treatment : experiment.control
  ) as ControlledVariant<K>;
}

export function isSafeExperimentSubject(value: string): boolean {
  return SAFE_ANONYMOUS_SUBJECT.test(value);
}
