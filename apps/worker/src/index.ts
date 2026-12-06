/**
 * AVANA Worker — entry point (PR6-5).
 *
 * Boots the BullMQ Worker for the `content_generate` queue. It composes the
 * same store/service/gateway stack the API uses, so the worker calls the
 * existing `GenerationService` unchanged (no duplication of generation logic).
 *
 * The worker shares the API config (database + Redis + queue name) and
 * gracefully shuts down on SIGINT/SIGTERM.
 */

process.env.NODE_ENV = process.env.NODE_ENV || "development";

import { loadWorkerConfig, type WorkerConfig } from "./config.js";
import { composeWorker } from "./compose.js";
import { createGenerationWorker } from "./processors/generation-processor.js";
import { createPocketEventWorker } from "./processors/pocket-processor.js";
import { createStudioExamWorker, BullMqStudioExamQueue } from "./processors/studio-exam-processor.js";

export function validateWorkerConfig(config: WorkerConfig): void {
  if (config.generation.aiProvider === "mock") {
    return;
  }

  const hasKey = Boolean(
    (config.generation.geminiKeyConfigs && config.generation.geminiKeyConfigs.length > 0) ||
    (config.generation.geminiApiKey && config.generation.geminiApiKey.trim().length > 0) ||
    (config.generation.geminiApiKeys && config.generation.geminiApiKeys.length > 0),
  );

  if (!hasKey) {
    throw new Error(
      "Configuration error: GEMINI_API_KEY or GEMINI_API_KEY_1..10 is missing or empty. Cannot start worker.",
    );
  }
}

async function main(): Promise<void> {
  const config = loadWorkerConfig();

  const aiProvider = config.generation.aiProvider === "mock" ? "mock" : "gemini";
  const activeModel = config.generation.geminiModel;

  // Safe startup diagnostics — NEVER logs the actual API key
  process.stdout.write(`[worker] AI provider: ${aiProvider}\n`);
  process.stdout.write(`[worker] AI model: ${activeModel}\n`);
  process.stdout.write(`[worker] AI fallback: disabled\n`);

  const hasKey = Boolean(
    (config.generation.geminiKeyConfigs && config.generation.geminiKeyConfigs.length > 0) ||
    (config.generation.geminiApiKey && config.generation.geminiApiKey.trim().length > 0) ||
    (config.generation.geminiApiKeys && config.generation.geminiApiKeys.length > 0),
  );
  process.stdout.write(`[worker] Gemini API key configured: ${hasKey}\n`);

  validateWorkerConfig(config);

  const deps = await composeWorker(config);

  // Startup stale reconciliation: clean up any orphaned jobs/chunks/courses from previous crashed runs
  try {
    const reconSummary = await deps.recoveryService.reconcileAllStale();
    if (
      reconSummary.recoveredJobsCount > 0 ||
      reconSummary.recoveredChunksCount > 0 ||
      reconSummary.reconciledCoursesCount > 0 ||
      reconSummary.reconciledDocumentsCount > 0
    ) {
      process.stdout.write(
        `[worker] Startup recovery reconciled: ${reconSummary.recoveredJobsCount} jobs, ${reconSummary.recoveredChunksCount} chunks, ${reconSummary.reconciledCoursesCount} courses, ${reconSummary.reconciledDocumentsCount} documents\n`,
      );
    }
  } catch (err) {
    process.stderr.write(
      `[worker] Startup recovery warning: ${err instanceof Error ? err.message : String(err)}\n`,
    );
  }

  const studioExamQueue = new BullMqStudioExamQueue({
    connection: { url: config.redis.url },
  });

  try {
    if (deps.studioExamStore && typeof deps.studioExamStore.reconcileStaleBatches === "function") {
      const studioRecon = await deps.studioExamStore.reconcileStaleBatches({
        queue: studioExamQueue,
      });
      if (studioRecon.recoveredBatchesCount > 0 || studioRecon.reenqueuedBatchesCount > 0) {
        process.stdout.write(
          `[worker] Startup recovery reconciled ${studioRecon.recoveredBatchesCount} stale batch(es) and re-enqueued ${studioRecon.reenqueuedBatchesCount} pending batch(es)\n`,
        );
      }
    }
  } catch (err) {
    process.stderr.write(
      `[worker] Startup studio exam recovery warning: ${err instanceof Error ? err.message : String(err)}\n`,
    );
  }

  // Periodic background reconciliation (every 5 minutes)
  const reconcileInterval = setInterval(async () => {
    try {
      await deps.recoveryService.reconcileAllStale();
    } catch {
      // background reconciliation error suppressed
    }
    try {
      if (deps.studioExamStore && typeof deps.studioExamStore.reconcileStaleBatches === "function") {
        await deps.studioExamStore.reconcileStaleBatches({
          queue: studioExamQueue,
        });
      }
    } catch {
      // background studio exam reconciliation error suppressed
    }
  }, 300_000);


  const worker = createGenerationWorker(
    { url: config.redis.url },
    config.generation.queueName,
    {
      adminGenerationService: deps.adminGenerationService,
      userGenerationService: deps.userGenerationService,
      generationService: deps.generationService,
      generationJobStore: deps.generationJobStore,
      generationProgressService: deps.generationProgressService,
      walletService: deps.walletService,
      walletStore: deps.walletStore,
      documentProcessingService: deps.documentProcessingService,
    },
  );

  worker.on("ready", () => {
    process.stdout.write(
      `[worker] Generation worker ready (queue="${config.generation.queueName}", admin: ${deps.adminGateway.provider}, user: ${deps.userGateway.provider}).\n`,
    );
    // Real recovery transition: only sends alert if previously failed
    void deps.adminAlertService.notifyRecovery(
      "worker.queue_error",
      "بازیابی موفق ورکر صف محتوا آوانا",
      {
        details: {
          queue: config.generation.queueName,
          status: "سالم و آماده دریافت جاب",
        },
      },
    );
  });
  worker.on("error", (err) => {
    process.stderr.write(`[worker] Worker error: ${String(err)}\n`);
    void deps.adminAlertService.notifyCritical(
      "worker.queue_error",
      "خطای سطح زیرساخت در ورکر صف محتوا",
      {
        error: err,
        details: {
          queue: config.generation.queueName,
        },
        cooldownKey: `worker:error:${String(err)}`,
      },
    );
  });

  const pocketWorker = createPocketEventWorker(
    { url: config.redis.url },
    {
      store: deps.pocketPublishingStore,
      handlerRegistry: deps.pocketHandlerRegistry,
      logger: (msg) => process.stdout.write(`${msg}\n`),
    },
  );

  pocketWorker.on("ready", () => {
    process.stdout.write(
      `[worker] Pocket event delivery worker ready (queue="pocket_event_delivery").\n`,
    );
  });
  pocketWorker.on("error", (err) => {
    process.stderr.write(`[worker] Pocket worker error: ${String(err)}\n`);
  });

  const studioExamWorker = createStudioExamWorker(
    { url: config.redis.url },
    {
      store: deps.studioExamStore,
      gateway: deps.adminGateway,
      logger: (msg) => process.stdout.write(`${msg}\n`),
    },
  );

  studioExamWorker.on("ready", () => {
    process.stdout.write(
      `[worker] Studio exam batch generation worker ready (queue="studio_exam_batch_generate", redis="${config.redis.url.replace(/\/\/([^:@]+):([^@]+)@/, "//$1:***@")}").\n`,
    );
  });
  studioExamWorker.on("active", (job) => {
    process.stdout.write(
      `[worker] Studio exam ACTIVE: Processing job ${job.id} (batchId=${String(job.data?.batchId ?? "")})\n`,
    );
  });
  studioExamWorker.on("completed", (job) => {
    process.stdout.write(
      `[worker] Studio exam COMPLETED: Job ${job.id} succeeded.\n`,
    );
  });
  studioExamWorker.on("failed", (job, err) => {
    process.stderr.write(
      `[worker] Studio exam FAILED: Job ${job?.id} failed: ${err instanceof Error ? err.message : String(err)}\n`,
    );
  });
  studioExamWorker.on("error", (err) => {
    process.stderr.write(`[worker] Studio exam worker error: ${String(err)}\n`);
  });

  const shutdown = async () => {
    process.stdout.write("[worker] Shutting down...\n");
    clearInterval(reconcileInterval);
    await Promise.allSettled([
      worker.close(),
      pocketWorker.close(),
      studioExamWorker.close(),
      studioExamQueue.close(),
    ]);
    await deps.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch(async (err) => {
  const message =
    err instanceof Error ? (err.stack ?? err.message) : String(err);
  process.stderr.write(`[worker] Failed to start: ${message}\n`);

  try {
    const config = loadWorkerConfig();
    const { TelegramClient } = await import("@avana/api/observability/telegram-client");
    const { AdminAlertService } = await import("@avana/api/observability/admin-alert-service");
    const alertService = new AdminAlertService({
      enabled: config.telegram.enabled,
      telegramClient: new TelegramClient({
        botToken: config.telegram.botToken,
        adminChatId: config.telegram.adminChatId,
        timeoutMs: config.telegram.timeoutMs,
        apiBaseUrl: config.telegram.apiBaseUrl,
      }),
    });
    await alertService.notifyCritical(
      "worker.fatal_crash",
      "توقف کامل یا کرش فرآیند ورکر آوانا",
      {
        error: err,
      },
    );
  } catch {
    // Non-blocking
  }

  process.exit(1);
});
