import { createServerFn } from "@tanstack/react-start";
import { LISTING_PRODUCTS, listingPrices } from "@/server/listings";
import { getBotStatus } from "@/bot/status";

export type PlacementOffer = {
  bot: string | null;
  products: {
    id: string;
    kind: "place" | "top";
    days: number;
    stars: number;
    /** Placement in the closed (paid) catalogue. */
    private: boolean;
  }[];
};

/** Public: current placement prices for the partners page. */
export const fetchPlacementOffer = createServerFn({ method: "GET" }).handler(
  async (): Promise<PlacementOffer> => {
    const prices = await listingPrices();
    return {
      bot: getBotStatus().username,
      products: LISTING_PRODUCTS.map((p) => ({
        id: p.id,
        kind: p.kind,
        days: p.days,
        stars: prices[p.id],
        private: !!p.private,
      })),
    };
  },
);
