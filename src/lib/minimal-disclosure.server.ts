import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  DISCLOSURE_AUDIENCES,
  DISCLOSURE_CLAIM_CODES,
  DISCLOSURE_PURPOSES,
  authorizeDisclosure,
  createProfileAuditDisclosureStore,
  issueDisclosureCapability,
  normalizeTrustedIssuers,
  revokeDisclosure,
  type DisclosureAudience,
  type DisclosureClaimCode,
  type DisclosurePurpose,
} from "@/server/minimal-disclosure";
import { requirePerm } from "@/server/telegram-auth";

/**
 * Manager issuance/revocation and public capability authorization boundary.
 * The issuer allowlist is intentionally empty unless the deployment explicitly
 * configures TRUSTED_DISCLOSURE_ISSUERS, so an incomplete deployment fails closed.
 */

const initData = z.string().max(16_384);
const caseId = z.string().trim().min(1).max(240);
const capabilityId = z.string().trim().min(1).max(200);
const idempotencyKey = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/);
const trustedIssuers = () =>
  normalizeTrustedIssuers((process.env.TRUSTED_DISCLOSURE_ISSUERS ?? "").split(","));
const claimCode = z.enum(DISCLOSURE_CLAIM_CODES);
const audience = z.enum(DISCLOSURE_AUDIENCES);
const purpose = z.enum(DISCLOSURE_PURPOSES);
const expiresAt = z.string().datetime({ offset: true });

export const minimalDisclosureIssue = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z
      .object({
        initData,
        caseId,
        claimCode,
        audience,
        purpose,
        evidenceDigest: z
          .string()
          .trim()
          .regex(/^sha256:[A-Za-z0-9][A-Za-z0-9._:-]{7,191}$/u),
        issuerRef: z.string().trim().min(1).max(240),
        expiresAt,
        idempotencyKey,
      })
      .parse(value),
  )
  .handler(async ({ data }) => {
    requirePerm(data.initData, "moderation");
    return issueDisclosureCapability(
      {
        caseId: data.caseId,
        claimCode: data.claimCode as DisclosureClaimCode,
        audience: data.audience as DisclosureAudience,
        purpose: data.purpose as DisclosurePurpose,
        evidenceDigest: data.evidenceDigest,
        issuerRef: data.issuerRef,
        expiresAt: data.expiresAt,
        idempotencyKey: data.idempotencyKey,
      },
      createProfileAuditDisclosureStore(),
      trustedIssuers(),
    );
  });

export const minimalDisclosureAuthorize = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ capabilityId, audience, purpose }).parse(value))
  .handler(({ data }) =>
    authorizeDisclosure(
      data.capabilityId,
      data.audience as DisclosureAudience,
      data.purpose as DisclosurePurpose,
      createProfileAuditDisclosureStore(),
      trustedIssuers(),
    ),
  );

export const minimalDisclosureInspect = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ initData, capabilityId }).parse(value))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "moderation");
    return createProfileAuditDisclosureStore().inspect(data.capabilityId);
  });

export const minimalDisclosureRevoke = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z
      .object({ initData, capabilityId, reason: z.string().trim().min(3).max(500), idempotencyKey })
      .parse(value),
  )
  .handler(async ({ data }) => {
    const actor = requirePerm(data.initData, "moderation");
    return revokeDisclosure(
      {
        capabilityId: data.capabilityId,
        actor: `telegram:${actor.id}`,
        reason: data.reason,
        idempotencyKey: data.idempotencyKey,
      },
      createProfileAuditDisclosureStore(),
    );
  });
