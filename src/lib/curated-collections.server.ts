import { getCookie } from "@tanstack/react-start/server";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readSession, SESSION_COOKIE } from "@/server/client-session";
import { isAdminUser, requireOwner, verifyInitData, type TgUser } from "@/server/telegram-auth";
import {
  createCuratedCollection,
  getCuratedCollection,
  grantCuratedCollection,
  listCuratedCollections,
  revokeCuratedCollection,
} from "@/server/curated-collections";

const initData = z.string().max(20_000).default("");
const currentUser = (value: string): TgUser | null =>
  verifyInitData(value) ?? readSession(getCookie(SESSION_COOKIE));

export const curatedCollectionGet = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z.object({ token: z.string().min(20).max(80), initData }).parse(value),
  )
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    return getCuratedCollection({
      token: data.token,
      userId: user?.id ?? null,
      admin: user ? isAdminUser(user) : false,
    });
  });

export const adminCreateCuratedCollection = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z
      .object({
        initData: z.string().max(20_000),
        title: z.string().trim().min(1).max(120),
        description: z.string().max(500).optional(),
        scope: z.string().trim().min(1).max(80),
        expiresAt: z.string().datetime({ offset: true }),
        profileIds: z.array(z.string().uuid()).min(1).max(100),
      })
      .parse(value),
  )
  .handler(async ({ data }) => {
    const owner = requireOwner(data.initData);
    return createCuratedCollection({ ...data, createdBy: owner.id });
  });

export const adminGrantCuratedCollection = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z
      .object({
        initData: z.string().max(20_000),
        collectionId: z.string().uuid(),
        userId: z.number().int().positive(),
        expiresAt: z.string().datetime({ offset: true }),
      })
      .parse(value),
  )
  .handler(async ({ data }) => {
    requireOwner(data.initData);
    await grantCuratedCollection(data);
    return { ok: true as const };
  });

export const adminListCuratedCollections = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ initData: z.string().max(20_000) }).parse(value))
  .handler(async ({ data }) => {
    requireOwner(data.initData);
    return { collections: await listCuratedCollections() };
  });

export const adminRevokeCuratedCollection = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z.object({ initData: z.string().max(20_000), collectionId: z.string().uuid() }).parse(value),
  )
  .handler(async ({ data }) => {
    requireOwner(data.initData);
    await revokeCuratedCollection(data.collectionId);
    return { ok: true as const };
  });
