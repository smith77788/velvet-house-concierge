function minutes(value) {
  return Date.parse(value) / 60000;
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

function validProposal(proposal) {
  if (
    !proposal ||
    !Array.isArray(proposal.legs) ||
    proposal.legs.length < 1 ||
    proposal.legs.length > 4
  )
    throw new Error("INVALID_PROPOSAL");
  for (const leg of proposal.legs) {
    if (
      !leg.resource ||
      !Number.isFinite(minutes(leg.startAt)) ||
      !Number.isFinite(minutes(leg.endAt)) ||
      minutes(leg.startAt) >= minutes(leg.endAt)
    )
      throw new Error("INVALID_LEG");
  }
}
export function greedyBaseline(proposals, busy) {
  return (
    proposals.find((proposal) =>
      proposal.legs.every(
        (leg) =>
          !busy.some(
            (item) =>
              item.resource === leg.resource &&
              overlaps(
                minutes(leg.startAt),
                minutes(leg.endAt),
                minutes(item.startAt),
                minutes(item.endAt),
              ),
          ),
      ),
    ) ?? null
  );
}

export function simulateFrontier(proposals, busy) {
  const feasible = [];
  for (const proposal of proposals) {
    validProposal(proposal);
    let reason = null;
    for (let index = 0; index < proposal.legs.length; index += 1) {
      const leg = proposal.legs[index];
      if (
        busy.some(
          (item) =>
            item.resource === leg.resource &&
            overlaps(
              minutes(leg.startAt),
              minutes(leg.endAt),
              minutes(item.startAt),
              minutes(item.endAt),
            ),
        )
      )
        reason = "resource_conflict";
      const next = proposal.legs[index + 1];
      if (
        next &&
        minutes(next.startAt) - minutes(leg.endAt) < proposal.requiredTransferBufferMinutes
      )
        reason = "transfer_buffer_conflict";
    }
    if (!reason)
      feasible.push({
        ...proposal,
        proof: {
          busyChecked: true,
          transferBufferChecked: true,
          uncertainty: proposal.uncertainty ?? "known",
        },
      });
  }
  return feasible.filter(
    (candidate) =>
      !feasible.some(
        (other) =>
          other.id !== candidate.id &&
          other.durationMinutes <= candidate.durationMinutes &&
          other.riskScore <= candidate.riskScore &&
          (other.durationMinutes < candidate.durationMinutes ||
            other.riskScore < candidate.riskScore),
      ),
  );
}
