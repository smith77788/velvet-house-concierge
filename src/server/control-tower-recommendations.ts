import type { ActionableAlert, Insights, InsightsCity, InsightsProfile } from "./insights";

export type ConversionSignal = {
  requests: number;
  answers: number;
  quotes: number;
  payments: number;
  requestRate: number | null;
  answerRate: number | null;
  quoteRate: number | null;
  paymentRate: number | null;
};

export type ProfileRankingRecommendation = {
  profileId: string;
  name: string;
  rank: number;
  score: number;
  confidence: "high" | "directional" | "insufficient";
  signal: ConversionSignal & { views: number };
  explanations: string[];
};

export type CityConversionInsight = {
  city: string;
  signal: ConversionSignal;
  medianResponseMinutes: number | null;
  priority: "high" | "watch" | "stable";
  recommendation: string;
};

export type ExperimentHookContract = {
  key: "profile_ranking_explanations_v1";
  control: "legacy-ranking";
  treatment: "explained-ranking";
  rolloutPercent: 25;
  assignment: "client-side-anonymous-subject";
  piiSafe: true;
};

export type ControlTowerRecommendations = {
  days: number;
  profiles: ProfileRankingRecommendation[];
  cities: CityConversionInsight[];
  alerts: ActionableAlert[];
  experiments: ExperimentHookContract[];
};

function percent(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((part / whole) * 1000) / 10;
}

function signal(row: InsightsProfile): ConversionSignal & { views: number } {
  return {
    views: row.views,
    requests: row.leads,
    answers: row.answered,
    quotes: row.quotes,
    payments: row.payments,
    requestRate: percent(row.leads, row.views),
    answerRate: percent(row.answered, row.leads),
    quoteRate: percent(row.quotes, row.leads),
    paymentRate: percent(row.payments, row.leads),
  };
}

function score(s: ConversionSignal & { views: number }): number {
  // Each component is a percentage. Weights are intentionally visible and
  // stable so an operator can explain a rank without exposing guest data.
  const request = s.requestRate ?? 0;
  const answer = s.answerRate ?? 0;
  const quote = s.quoteRate ?? 0;
  const payment = s.paymentRate ?? 0;
  return Math.round((request * 0.45 + answer * 0.25 + quote * 0.2 + payment * 0.1) * 10) / 10;
}

function confidence(
  s: ConversionSignal & { views: number },
): ProfileRankingRecommendation["confidence"] {
  if (s.views < 10 || s.requests < 3) return "insufficient";
  if (s.views >= 20 && s.requests >= 5) return "high";
  return "directional";
}

function explain(s: ConversionSignal & { views: number }): string[] {
  const out: string[] = [];
  if (s.requestRate != null && s.requests > 0) {
    out.push(`${s.requestRate}% просмотров превращаются в заявки`);
  } else if (s.views >= 20) {
    out.push("много просмотров, но пока нет заявок — проверьте карточку и цену");
  }
  if (s.answerRate != null && s.answers > 0) {
    out.push(`${s.answerRate}% заявок получили ответ`);
  }
  if (s.quoteRate != null && s.quotes > 0) {
    out.push(`${s.quoteRate}% заявок дошли до quote`);
  }
  if (s.paymentRate != null && s.payments > 0) {
    out.push(`${s.paymentRate}% заявок подтвердили оплату`);
  }
  if (out.length === 0) out.push("Недостаточно данных для уверенного вывода");
  return out.slice(0, 3);
}

export function buildProfileRankingRecommendations(
  rows: readonly InsightsProfile[],
): ProfileRankingRecommendation[] {
  return rows
    .map((row) => {
      const signalData = signal(row);
      return {
        profileId: row.profileId,
        name: row.name,
        rank: 0,
        score: score(signalData),
        confidence: confidence(signalData),
        signal: signalData,
        explanations: explain(signalData),
      };
    })
    .sort((a, b) => b.score - a.score || b.signal.views - a.signal.views)
    .slice(0, 8)
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

function cityInsight(row: InsightsCity): CityConversionInsight {
  const s: ConversionSignal = {
    requests: row.leads,
    answers: row.answered,
    quotes: row.quotes,
    payments: row.payments,
    requestRate: null,
    answerRate: percent(row.answered, row.leads),
    quoteRate: percent(row.quotes, row.leads),
    paymentRate: percent(row.payments, row.leads),
  };
  const lowResponse = row.leads >= 5 && (s.answerRate ?? 0) < 50;
  const strongIntent = row.leads >= 5 && row.payments > 0;
  return {
    city: row.city,
    signal: s,
    medianResponseMinutes: row.medianResponseMinutes,
    priority: lowResponse ? "high" : strongIntent ? "watch" : "stable",
    recommendation: lowResponse
      ? "Усилить SLA и покрытие менеджеров"
      : strongIntent
        ? "Сохранить покрытие и проверить масштабирование"
        : "Набрать больше наблюдений перед изменением стратегии",
  };
}

export function buildCityConversionInsights(
  rows: readonly InsightsCity[],
): CityConversionInsight[] {
  return rows.map(cityInsight).sort((a, b) => {
    const priority = { high: 0, watch: 1, stable: 2 } as const;
    return priority[a.priority] - priority[b.priority] || b.signal.requests - a.signal.requests;
  });
}

export function buildControlTowerRecommendations(insights: Insights): ControlTowerRecommendations {
  return {
    days: insights.days,
    profiles: buildProfileRankingRecommendations(insights.profileDrilldown),
    cities: buildCityConversionInsights(insights.cities),
    alerts: insights.alerts,
    experiments: [
      {
        key: "profile_ranking_explanations_v1",
        control: "legacy-ranking",
        treatment: "explained-ranking",
        rolloutPercent: 25,
        assignment: "client-side-anonymous-subject",
        piiSafe: true,
      },
    ],
  };
}
