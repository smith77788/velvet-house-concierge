const makeReceipts = (group, phase, delays) =>
  delays.map((delayMinutes, index) => ({
    group,
    phase,
    delayMinutes,
    id: `${phase}-${group}-${index + 1}`,
  }));

export const train = [
  ...makeReceipts(
    "dubai-short",
    "train",
    [12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40, 42, 44, 45, 45, 45],
  ),
  ...makeReceipts(
    "abu-long",
    "train",
    [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 18, 19, 19, 20, 20, 20, 20],
  ),
];

export const holdout = [
  ...makeReceipts(
    "dubai-short",
    "holdout",
    [28, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 45, 45, 45],
  ),
  ...makeReceipts(
    "abu-long",
    "holdout",
    [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20],
  ),
];
