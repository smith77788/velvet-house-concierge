import { z } from "zod";

// Kept apart from admin.server.ts: the public site imports this (through
// geography.server.ts), and importing admin.server.ts pulled every admin
// server function, its schemas and zod into the first page load.
export const ADMIN_INIT_DATA_MAX_LENGTH = 16_384;

export const adminAuthInput = z.object({
  initData: z.string().max(ADMIN_INIT_DATA_MAX_LENGTH),
});
