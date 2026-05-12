export const formatEUR = (n: number) =>
  new Intl.NumberFormat("ru-RU", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(n);

export const calcDeposit = (hours: number) => Math.max(150, hours * 75);
