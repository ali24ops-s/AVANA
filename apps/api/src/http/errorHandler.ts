import type { FastifyPluginAsync } from "fastify";
import fp from "fastify-plugin";
import { DomainError } from "@avana/domain";
import { writeErrorEnvelope } from "./errorEnvelope.js";

function mapDomainCodeToStatus(code: DomainError["code"]): number {
  switch (code) {
    case "bad_request":
      return 400;
    case "unauthorized":
    case "UNAUTHORIZED":
    case "SESSION_REVOKED":
      return 401;
    case "INSUFFICIENT_FUNDS":
    case "insufficient_balance":
      return 402;
    case "forbidden":
    case "DEVICE_LIMIT_REACHED":
    case "SUBSCRIPTION_REQUIRED":
    case "SUBSCRIPTION_NOT_ACTIVE":
      return 403;
    case "not_found":
      return 404;
    case "conflict":
      return 409;
    case "timeout":
      return 408;
    case "rate_limit_exceeded":
    case "too_many_requests":
      return 429;
    case "unprocessable":
      return 422;
    case "service_unavailable":
    case "AI_SERVICE_TEMPORARILY_UNAVAILABLE":
      return 503;
    case "internal_error":
    default:
      return 500;
  }
}

/**
 * Check if an error is a DomainError, handling cross-package
 * instanceof discrepancies (e.g. Vitest ESM transforms).
 */
function isDomainError(err: unknown): err is DomainError {
  if (err instanceof DomainError) return true;
  // Fallback: check the error's name property (works across package boundaries)
  return (
    typeof err === "object" &&
    err !== null &&
    (err as Record<string, unknown>).name === "DomainError" &&
    typeof (err as DomainError).code === "string"
  );
}

export const errorHandlerPlugin: FastifyPluginAsync = fp(async (app) => {
  app.setErrorHandler((err, request, reply) => {
    if (isDomainError(err)) {
      const statusCode = mapDomainCodeToStatus(err.code);
      writeErrorEnvelope(
        reply,
        request,
        err.code,
        err.message,
        statusCode,
        err.details,
      );
      return;
    }

    const anyErr = err as Record<string, unknown>;
    // Fastify request validation errors (Ajv / Schema)
    if (anyErr?.validation || anyErr?.statusCode === 400) {
      const msg = typeof anyErr?.message === "string" ? anyErr.message : "Bad Request";
      writeErrorEnvelope(reply, request, "bad_request", msg, 400);
      return;
    }

    // Fallback for unknown errors (e.g. unexpected DB/driver exceptions).
    request.log.error(
      {
        err,
        requestId: request.id,
        method: request.method,
        url: request.url,
      },
      "Unhandled server error in request pipeline",
    );
    writeErrorEnvelope(reply, request, "internal_error", "Internal error", 500);
  });

  // Unknown route -> standard envelope.
  app.setNotFoundHandler((request, reply) => {
    writeErrorEnvelope(reply, request, "not_found", "Not found", 404);
  });
});
