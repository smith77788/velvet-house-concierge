// Manager-confirmed payment methods for the closed catalogue, shared by the
// server, the bot and the Mini App. "crypto" is the earlier catch-all crypto
// method, kept so orders and settings made with it keep working.
export const MANUAL_PAYMENT_METHODS = ["rub", "usdt", "usdc", "btc", "eth", "crypto"] as const;
export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];

/** Coin names are the same in every language; only roubles and "crypto" are translated. */
export const MANUAL_METHOD_LABEL: Record<ManualPaymentMethod, string> = {
  rub: "Рубли",
  usdt: "USDT",
  usdc: "USDC",
  btc: "Bitcoin",
  eth: "Ethereum",
  crypto: "Криптовалюта",
};
