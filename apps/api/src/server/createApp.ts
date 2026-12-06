import fastify from "fastify";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import multipart from "@fastify/multipart";
import type pino from "pino";
import type { ApiConfig } from "../config.js";
import { sanitizeRequestId, requestIdPlugin } from "../http/requestId.js";
import { writeErrorEnvelope } from "../http/errorEnvelope.js";
import { DomainError, isAdminPath } from "@avana/domain";
import { createLogger } from "../observability/logger.js";
import { observabilityPlugin } from "../observability/plugin.js";
import { securityPlugin } from "../http/security.js";
import type { AdminAlertService } from "../observability/admin-alert-service.js";
import {
  CAPTURE_IN_PROGRESS_SYMBOL,
  isCapturedError,
  type ErrorMonitoringService,
} from "../observability/index.js";

export type CreateAppOptions = {
  config: ApiConfig;
  logger?: pino.Logger;
  adminAlertService?: AdminAlertService;
  errorMonitoringService?: ErrorMonitoringService;
};

/**
 * Map a DomainError code to an HTTP status code.
 */
function mapDomainCodeToStatus(code: string): number {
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
    case "too_many_requests":
    case "rate_limit_exceeded":
      return 429;
    case "unprocessable":
      return 422;
    case "timeout":
      return 408;
    case "service_unavailable":
      return 503;
    case "internal_error":
    default:
      return 500;
  }
}

/**
 * Check if an error is a DomainError (works across ESM/CommonJS boundaries).
 */
function isDomainError(err: unknown): err is DomainError {
  if (err instanceof DomainError) return true;
  return (
    typeof err === "object" &&
    err !== null &&
    (err as Record<string, unknown>).name === "DomainError" &&
    typeof (err as DomainError).code === "string"
  );
}

export function createApp({
  config,
  logger: providedLogger,
  adminAlertService,
  errorMonitoringService,
}: CreateAppOptions): FastifyInstance {
  const logger = providedLogger ?? createLogger(config);

  const fastifyLogger =
    config.nodeEnv === "test"
      ? { logger: false as const }
      : { loggerInstance: logger };

  const app = fastify({
    ...fastifyLogger,
    disableRequestLogging: true,
    trustProxy:
      config.nodeEnv === "production"
        ? (process.env.AVANA_TRUST_PROXY
            ? process.env.AVANA_TRUST_PROXY.split(",").map((p) => p.trim())
            : ["127.0.0.1", "::1"])
        : true,
    // fastify v5 expects bodyLimit to be an integer bytes number.
    bodyLimit: Number(config.http.jsonBodyLimit),
  }) as unknown as FastifyInstance;

  // `fastify` v5 has server generic defaults that can differ depending on Node typings.
  // Casting here keeps createApp's public surface stable without affecting runtime.

  // Decorate request context with config and ensure requestId is populated.
  app.addHook("onRequest", async (request) => {
    const reqAny = request as unknown as {
      context?: Partial<{ requestId: string; config: ApiConfig }>;
    };

    reqAny.context = reqAny.context ?? {};
    reqAny.context.config = config;

    if (!reqAny.context.requestId) {
      const raw = request.headers["x-request-id"];
      reqAny.context.requestId = sanitizeRequestId(raw || request.id);
    }
  });

  void app.register(requestIdPlugin);

  // Register observability hooks (logging, metrics) if not test
  if (config.nodeEnv !== "test") {
    void app.register(observabilityPlugin, { logger });
  }

  // Register global security middleware (Helmet, CORS, rate-limit)
  void app.register(securityPlugin, { config });

  // Propagate x-request-id on all responses and attach SEO protection
  app.addHook("onSend", async (request, reply) => {
    const reqAny = request as unknown as {
      context?: { requestId?: string };
    };
    const requestId =
      reqAny.context?.requestId ||
      sanitizeRequestId(request.headers["x-request-id"] || request.id);
    if (!reply.hasHeader("x-request-id")) {
      void reply.header("x-request-id", requestId);
    }

    const rawUrl = request.raw.url || request.url;
    if (isAdminPath(rawUrl)) {
      void reply.header("X-Robots-Tag", "noindex, nofollow");
    }
  });

  // Register multipart parsing for document uploads (max 200 MB for audio; docs capped at 50 MB in service).
  void app.register(multipart, {
    limits: {
      fileSize: 200 * 1024 * 1024,
      files: 1,
    },
  });

  // Apply error handler directly on the root app (not as a child plugin)
  // so it catches errors from ALL child contexts and plugins.
  app.setErrorHandler(
    (err: Error, request: FastifyRequest, reply: FastifyReply) => {
      // Handle rate limit error objects or DomainErrors
      type CustomErrorShape = Error & {
        code?: string;
        error?: { code?: string; message?: string };
      };
      const customErr = err as CustomErrorShape;
      const rawCode =
        typeof err === "object" && err !== null
          ? customErr.code || customErr.error?.code
          : undefined;

      const fastifyStatus = (err as { statusCode?: number }).statusCode;
      const calculatedStatus = isDomainError(err)
        ? mapDomainCodeToStatus(err.code)
        : rawCode === "too_many_requests" || rawCode === "rate_limit_exceeded"
          ? 429
          : fastifyStatus || 500;

      // Non-blocking, isolated error capture via ErrorMonitoringService
      // Request-scoped & error-scoped anti-loop guard using Symbols
      const rawReq = (request.raw || {}) as unknown as Record<symbol, unknown>;
      if (
        errorMonitoringService &&
        !rawReq[CAPTURE_IN_PROGRESS_SYMBOL] &&
        !isCapturedError(err) &&
        errorMonitoringService.shouldCapture(err, calculatedStatus)
      ) {
        rawReq[CAPTURE_IN_PROGRESS_SYMBOL] = true;
        const reqAny = request as unknown as {
          context?: { requestId?: string };
          user?: { userId?: string; organizationId?: string };
        };
        const requestId =
          reqAny.context?.requestId ||
          sanitizeRequestId(request.headers["x-request-id"] || request.id);
        const rawPath = request.raw.url || request.url;
        const sanitizedUrl = rawPath.split("?")[0];
        const isDomain = isDomainError(err);
        const severity = calculatedStatus >= 500 ? "error" : "warning";

        errorMonitoringService.captureError({
          error: err,
          source: "backend",
          severity,
          feature: "api",
          errorCode: isDomain ? err.code : rawCode,
          endpoint: `${request.method} ${request.routeOptions?.url || sanitizedUrl}`,
          httpMethod: request.method,
          httpStatus: calculatedStatus,
          requestId,
          userId: reqAny.user?.userId,
          organizationId: reqAny.user?.organizationId,
          context: {
            url: sanitizedUrl,
            method: request.method,
          },
        });
      }

      if (rawCode === "too_many_requests" || rawCode === "rate_limit_exceeded") {
        const message =
          customErr.message ||
          customErr.error?.message ||
          "تعداد درخواست‌های بیش از حد مجاز. لطفاً یک دقیقه دیگر دوباره تلاش کنید.";
        writeErrorEnvelope(reply, request, rawCode, message, 429);
        return;
      }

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

      if (fastifyStatus && fastifyStatus >= 400 && fastifyStatus < 500) {
        const errCode = fastifyStatus === 429 ? "too_many_requests" : "bad_request";
        writeErrorEnvelope(
          reply,
          request,
          errCode,
          err.message,
          fastifyStatus,
        );
        return;
      }

      // Fallback for unknown errors.
      request.log?.error(err);
      if (config.nodeEnv !== "production") {
        process.stderr.write(`[unhandled-error] ${err?.stack || err?.message || String(err)}\n`);
      }

      // Operational Alert: Non-blocking notification for unhandled 500 errors
      if (adminAlertService) {
        void adminAlertService.notifyCritical(
          "api.unhandled_500",
          "خطای ۵۰۰ غیرمنتظره در سرور API",
          {
            error: err,
            details: {
              url: request.raw.url,
              method: request.raw.method,
              requestId: (request as unknown as { context?: { requestId?: string } })?.context?.requestId,
            },
            cooldownKey: `api.unhandled_500:${request.raw.url}:${(err as Error)?.message || String(err)}`,
          },
        ).catch(() => {});
      }

      writeErrorEnvelope(
        reply,
        request,
        "internal_error",
        "Internal error",
        500,
      );
    },
  );

  // Unknown route -> standard envelope.
  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    writeErrorEnvelope(reply, request, "not_found", "Not found", 404);
  });

  // Lightweight graceful shutdown (no-op for now; tests cover no throw).
  const shutdown = async () => {
    try {
      await app.close();
    } catch {
      // swallow
    }
  };

  process.once("SIGTERM", () => {
    void shutdown();
  });
  process.once("SIGINT", () => {
    void shutdown();
  });

  return app as unknown as FastifyInstance;
}
