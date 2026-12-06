/**
 * Worker composition root.
 *
 * Wires the same store/service/gateway stack the API uses, so the worker
 * calls the existing `GenerationService` unchanged (no duplication). The
 * worker uses Drizzle-backed stores (PostgreSQL) and the config-gated mock
 * gateway — matching the API's production composition root.
 *
 * The worker does NOT wire any HTTP routes. It only needs the stores, the
 * gateway, the audit service, and the GenerationService to process jobs.
 */

import { createDbClient } from "@avana/database/client";
import { Redis } from "ioredis";
import { defaultPolicy } from "@avana/domain";
import {
  DrizzleDocumentStore,
  DrizzleDocumentChunkStore,
} from "@avana/api/learning/drizzle-stores";
import {
  DrizzleGeneratedContentStore,
  DrizzleGeneratedContentCitationStore,
  DrizzleGenerationJobStore,
  DrizzleGenerationChunkStore,
  DrizzleGenerationProgressStore,
  GenerationProgressService,
} from "@avana/api/generation/drizzle-stores";
import { DrizzleCourseStore } from "@avana/api/courses/drizzle-stores";
import { GenerationRecoveryService } from "@avana/api/generation/generation-recovery-service";
import {
  createModelGateway,
  type ModelGateway,
} from "@avana/api/generation/gateway";
import { GenerationService } from "@avana/api/generation/generation-service";
import { DrizzleAuditStore } from "@avana/api/observability/drizzle-stores";
import { AuditService } from "@avana/api/observability/audit-service";
import { DrizzleNotificationStore } from "@avana/api/notifications/drizzle-stores";
import { NotificationService } from "@avana/api/notifications/notification-service";
import { DrizzleWalletStore } from "@avana/api/wallet/wallet-store";
import { WalletService } from "@avana/api/wallet/wallet-service";
import { TelegramClient } from "@avana/api/observability/telegram-client";
import { AdminAlertService } from "@avana/api/observability/admin-alert-service";
import { DrizzleAssertionPublishingStore } from "@avana/api/pocket/drizzle-assertion-publishing-store";
import { PocketEventHandlerRegistry } from "@avana/api/pocket/pocket-event-handler";
import { AssertionPublishedHandler } from "@avana/api/pocket/assertion-published-handler";
import { DocumentProcessingService } from "@avana/api/documents/document-processing-service";
import type { AudioTranscriber } from "@avana/api/documents/extraction/audio-extractor";
import { LocalStorageProvider } from "@avana/api/storage";
import type { OrganizationId } from "@avana/domain";
import { DrizzleStudioExamStore } from "./processors/studio-exam-processor.js";
import type { WorkerConfig } from "./config.js";

export interface WorkerDependencies {
  adminGenerationService: GenerationService;
  userGenerationService: GenerationService;
  generationService: GenerationService;
  generationJobStore: DrizzleGenerationJobStore;
  generationChunkStore: DrizzleGenerationChunkStore;
  generationProgressStore?: DrizzleGenerationProgressStore;
  generationProgressService?: GenerationProgressService;
  recoveryService: GenerationRecoveryService;
  walletService: WalletService;
  walletStore: DrizzleWalletStore;
  adminGateway: ModelGateway;
  userGateway: ModelGateway;
  gateway: ModelGateway;
  adminAlertService: AdminAlertService;
  pocketPublishingStore: DrizzleAssertionPublishingStore;
  pocketHandlerRegistry: PocketEventHandlerRegistry;
  studioExamStore: DrizzleStudioExamStore;
  documentProcessingService: DocumentProcessingService;
  close: () => Promise<void>;
}

/**
 * Build the worker's dependency graph.
 */
export async function composeWorker(
  config: WorkerConfig,
  customDb?: { db: ReturnType<typeof createDbClient>["db"]; close: () => Promise<void> },
): Promise<WorkerDependencies> {
  const { db, close } = customDb ?? createDbClient(config.database.url);

  // Stores (Drizzle-backed, matching production API).
  const courseStore = new DrizzleCourseStore(db);
  const documentStore = new DrizzleDocumentStore(db);
  const documentChunkStore = new DrizzleDocumentChunkStore(db);
  const generatedContentStore = new DrizzleGeneratedContentStore(db);
  const generatedContentCitationStore =
    new DrizzleGeneratedContentCitationStore(db);
  const generationJobStore = new DrizzleGenerationJobStore(db);
  const generationChunkStore = new DrizzleGenerationChunkStore(db);
  const walletStore = new DrizzleWalletStore(db);
  const pocketPublishingStore = new DrizzleAssertionPublishingStore(db);
  const studioExamStore = new DrizzleStudioExamStore(db);
  const pocketHandlerRegistry = new PocketEventHandlerRegistry();
  pocketHandlerRegistry.register(
    new AssertionPublishedHandler({
      logger: (msg) => process.stdout.write(`${msg}\n`),
    }),
  );

  // Admin Model gateway: strictly Gemini with multi-key pool, zero fallback to external providers.
  const geminiRedis =
    config.generation.aiProvider !== "mock" && config.redis.url
      ? new Redis(config.redis.url, { maxRetriesPerRequest: null, enableReadyCheck: false })
      : undefined;

  const adminProvider = config.generation.aiProvider === "mock" ? "mock" : "gemini";
  const adminGateway: ModelGateway = createModelGateway({
    provider: adminProvider,
    enableFallback: false,
    geminiApiKey: config.generation.geminiApiKey,
    geminiApiKeys: config.generation.geminiApiKeys,
    geminiKeyConfigs: config.generation.geminiKeyConfigs,
    geminiRedis,
    geminiQuotas: config.generation.geminiQuotas,
    geminiModel: config.generation.geminiModel,
    geminiSocksProxyUrl: config.generation.geminiSocksProxyUrl,
  });

  // Unified central ModelGateway: user content generation
  // uses the centralized Gemini API infrastructure sharing the same key pool and rate limiter.
  const userGateway: ModelGateway = adminGateway;

  // Audit service.
  const auditStore = new DrizzleAuditStore(db);
  const auditService = new AuditService(auditStore);

  // Operational Telegram Alerts
  const telegramClient = new TelegramClient({
    botToken: config.telegram?.botToken,
    adminChatId: config.telegram?.adminChatId,
    timeoutMs: config.telegram?.timeoutMs ?? 5000,
    apiBaseUrl: config.telegram?.apiBaseUrl,
  });
  const adminAlertService = new AdminAlertService({
    enabled: config.telegram?.enabled ?? false,
    telegramClient,
  });

  // Tap AuditService for worker-originated generation failures
  auditService.addListener((events) => {
    for (const event of events) {
      if (event.action === "generation.failed") {
        void adminAlertService.notifyCritical(
          "generation.failed",
          "شکست نهایی فرآیند تولید محتوا در ورکر",
          {
            details: {
              documentId: event.entityId,
              errorCode: String(event.details?.errorCode ?? "unknown"),
              retryCount: Number(event.details?.retryCount ?? 0),
            },
            cooldownKey: `worker:generation.failed:${event.entityId}:${event.details?.errorCode}`,
          },
        );
      }
    }
  });

  // Wallet service for user balance mutations and generation debit refunds.
  const walletService = new WalletService(walletStore, auditService);

  // Recovery service for automatic startup and background stale reconciliation.
  const recoveryService = new GenerationRecoveryService(
    db,
    courseStore,
    documentStore,
    generatedContentStore,
    documentChunkStore,
    generationJobStore,
    generationChunkStore,
    auditService,
    undefined,
    undefined,
    walletService,
    walletStore,
  );

  const notificationStore = new DrizzleNotificationStore(db);
  const notificationService = new NotificationService(notificationStore);

  const generationProgressStore = new DrizzleGenerationProgressStore(db);
  const generationProgressService = new GenerationProgressService(generationProgressStore);

  // Admin GenerationService (strictly Gemini)
  const adminGenerationService = new GenerationService(
    generatedContentStore,
    generatedContentCitationStore,
    adminGateway,
    documentStore,
    documentChunkStore,
    defaultPolicy,
    auditService,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    generationChunkStore,
    generationJobStore,
    generationProgressService,
  );
  adminGenerationService.setNotificationService(notificationService);

  // User GenerationService (strictly OpenRouter / DeepSeek)
  const userGenerationService = new GenerationService(
    generatedContentStore,
    generatedContentCitationStore,
    userGateway,
    documentStore,
    documentChunkStore,
    defaultPolicy,
    auditService,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    generationChunkStore,
    generationJobStore,
    generationProgressService,
  );
  userGenerationService.setNotificationService(notificationService);

  const storageProvider = new LocalStorageProvider(config.storage.local.directory);
  const audioTranscriber =
    "transcribeAudio" in adminGateway && typeof adminGateway.transcribeAudio === "function"
      ? (adminGateway as AudioTranscriber)
      : undefined;

  const documentProcessingService = new DocumentProcessingService(
    documentStore,
    documentChunkStore,
    storageProvider,
    defaultPolicy,
    auditService,
    undefined,
    generationProgressService,
    generationChunkStore,
    generatedContentStore,
    config.systemOrganizationId as OrganizationId | undefined,
    audioTranscriber,
  );

  const workerClose = async () => {
    if ("destroy" in adminGateway && typeof adminGateway.destroy === "function") {
      adminGateway.destroy();
    }
    if (geminiRedis) {
      await geminiRedis.quit().catch(() => {});
    }
    await close();
  };

  return {
    adminGenerationService,
    userGenerationService,
    generationService: userGenerationService,
    generationJobStore,
    generationChunkStore,
    generationProgressStore,
    generationProgressService,
    recoveryService,
    walletService,
    walletStore,
    adminGateway,
    userGateway,
    gateway: userGateway,
    adminAlertService,
    pocketPublishingStore,
    pocketHandlerRegistry,
    studioExamStore,
    documentProcessingService,
    close: workerClose,
  };
}
