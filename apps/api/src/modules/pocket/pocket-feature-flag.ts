/**
 * Centralized fail-closed feature gate for AVANA Pocket routes.
 *
 * - Default: disabled (returns 404 before authentication, authorization, or DB access).
 * - Enabled strictly when `opts.avanaPocketEnabled === true`, or (if omitted)
 *   when `process.env.FEATURE_AVANA_POCKET === "true"`.
 */

import type { FastifyInstance } from "fastify";
import { DomainError } from "@avana/domain";

export function isAvanaPocketEnabled(explicitOverride?: boolean): boolean {
  return explicitOverride ?? process.env.FEATURE_AVANA_POCKET === "true";
}

export function registerPocketFeatureGate(
  app: FastifyInstance,
  explicitOverride?: boolean,
): void {
  app.addHook("onRequest", async () => {
    if (!isAvanaPocketEnabled(explicitOverride)) {
      throw new DomainError(
        "not_found",
        "قابلیت AVANA Pocket در حال حاضر غیرفعال است.",
      );
    }
  });
}
