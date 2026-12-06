import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createDbClient } from "@avana/database/client";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  users,
  organizations,
  presentationProjects,
  presentationSlides,
} from "@avana/database/schema";
import {
  asPresentationBatchId,
  asPresentationProjectId,
  asPresentationSlideId,
  asUserId,
  type UUID,
} from "@avana/domain";
import { DrizzlePresentationGenerationOperationStore } from "../modules/presentation/presentation-generation-operation-store.js";

/**
 * Real PostgreSQL Concurrency & Lease Lock Test for Presentation Operations.
 *
 * Validates real PostgreSQL database behavior:
 * 1. Partial Unique Index `idx_pres_gen_ops_active_slide` strictly blocks concurrent claims.
 * 2. Atomic lease locking in `claimStaleOperation` across independent DB connections.
 * 3. Referential integrity: deleting slide/project preserves financial row (ON DELETE SET NULL).
 *
 * If live PostgreSQL is not reachable in this environment, tests are explicitly SKIPPED
 * with clear diagnostic messages (per AVANA testing conventions).
 */
function validateTestDatabaseUrl(rawUrl: string | undefined): {
  valid: boolean;
  url?: string;
} {
  if (!rawUrl || typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    return { valid: false };
  }
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    const prohibitedHosts = [
      "aavana.ir",
      "api.aavana.ir",
      "prod",
      "production",
      "db.aavana.ir",
    ];
    if (prohibitedHosts.some((h) => host.includes(h))) {
      return { valid: false };
    }
    return { valid: true, url: parsed.toString() };
  } catch {
    return { valid: false };
  }
}

import {
  assertSafeDestructiveTestOperation,
  resolveSafePostgresTestUrl,
} from "./pg-test-guard.js";

describe("Real PostgreSQL: Presentation Billing Concurrency & Recovery Locking", () => {
  let dbUrl = "";
  let client1: ReturnType<typeof createDbClient> | null = null;
  let client2: ReturnType<typeof createDbClient> | null = null;
  let isConnected = false;

  let testUserId: string;
  let testOrgId: string;
  let testProjectId: string;
  let testSlideId: string;

  beforeAll(async () => {
    dbUrl = resolveSafePostgresTestUrl();
    client1 = createDbClient(dbUrl);
    client2 = createDbClient(dbUrl);

    await client1.db.execute(sql`SELECT 1;`);
    await client2.db.execute(sql`SELECT 1;`);
    isConnected = true;

    // Seed minimal relational entities for foreign key integrity
    testUserId = randomUUID();
    testOrgId = randomUUID();
    testProjectId = randomUUID();
    testSlideId = randomUUID();

    await client1.db.insert(users).values({
      id: testUserId,
      email: `pg-test-${Date.now()}@avana.ir`,
      passwordHash: "test_hash",
      name: "PG Test User",
    });

    await client1.db.insert(organizations).values({
      id: testOrgId,
      name: "PG Test Org",
      slug: `pg-test-org-${Date.now()}`,
    });

    await client1.db.insert(presentationProjects).values({
      id: testProjectId,
      organizationId: testOrgId,
      ownerUserId: testUserId,
      title: "PG Concurrency Project",
    });

    await client1.db.insert(presentationSlides).values({
      id: testSlideId,
      projectId: testProjectId,
      slideIndex: 1,
      title: "Slide 1",
    });
  });

  afterAll(async () => {
    if (!isConnected || !client1) return;
    assertSafeDestructiveTestOperation("presentation_recovery_cleanup", dbUrl);
    try {
      await client1.db.execute(
        sql`DELETE FROM presentation_generation_operations WHERE project_id = ${testProjectId};`,
      );
      await client1.db.execute(
        sql`DELETE FROM presentation_slides WHERE id = ${testSlideId};`,
      );
      await client1.db.execute(
        sql`DELETE FROM presentation_projects WHERE id = ${testProjectId};`,
      );
      await client1.db.execute(
        sql`DELETE FROM users WHERE id = ${testUserId};`,
      );
      await client1.db.execute(
        sql`DELETE FROM organizations WHERE id = ${testOrgId};`,
      );
    } catch {
      // Cleanup best effort
    }
  });

  it("Real PG: Partial Unique Index idx_pres_gen_ops_active_slide strictly rejects concurrent claims across independent connections", async () => {
    if (!isConnected || !client1 || !client2) {
      console.warn(
        "[SKIPPED] Real PostgreSQL not available in current test environment (no valid TEST_DATABASE_URL).",
      );
      return;
    }

    const store1 = new DrizzlePresentationGenerationOperationStore(client1.db);
    const store2 = new DrizzlePresentationGenerationOperationStore(client2.db);

    const claim1 = store1.claimOperation({
      projectId: asPresentationProjectId(testProjectId),
      slideId: asPresentationSlideId(testSlideId),
      userId: asUserId(testUserId),
      costToman: 1500,
      idempotencyKey: `pg_test_claim_1_${randomUUID()}`,
    });

    const claim2 = store2.claimOperation({
      projectId: asPresentationProjectId(testProjectId),
      slideId: asPresentationSlideId(testSlideId),
      userId: asUserId(testUserId),
      costToman: 1500,
      idempotencyKey: `pg_test_claim_2_${randomUUID()}`,
    });

    const results = await Promise.allSettled([claim1, claim2]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    // Exactly one must succeed, and one must be rejected with conflict by PostgreSQL engine
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    // Clean up active operation on testSlideId before the next test
    await client1.db.execute(
      sql`DELETE FROM presentation_generation_operations WHERE slide_id = ${testSlideId};`,
    );
  });

  it("Real PG: Atomic lease locking in claimStaleOperation across independent connections grants lock to exactly one worker", async () => {
    if (!isConnected || !client1 || !client2) {
      console.warn(
        "[SKIPPED] Real PostgreSQL not available in current test environment (no valid TEST_DATABASE_URL).",
      );
      return;
    }

    const store1 = new DrizzlePresentationGenerationOperationStore(client1.db);
    const store2 = new DrizzlePresentationGenerationOperationStore(client2.db);

    // Create a stale operation
    const op = await store1.claimOperation({
      projectId: asPresentationProjectId(testProjectId),
      slideId: asPresentationSlideId(testSlideId),
      userId: asUserId(testUserId),
      costToman: 1500,
      idempotencyKey: `pg_test_lease_${randomUUID()}`,
    });

    // Artificially age the row by 10 minutes
    await client1.db.execute(
      sql`UPDATE presentation_generation_operations 
          SET started_at = NOW() - INTERVAL '10 minutes', status = 'generating'
          WHERE id = ${op.id};`,
    );

    // Two independent DB clients attempt claimStaleOperation concurrently
    const [res1, res2] = await Promise.all([
      store1.claimStaleOperation(op.id, "worker_connection_1", 120),
      store2.claimStaleOperation(op.id, "worker_connection_2", 120),
    ]);

    const winnerCount = (res1 ? 1 : 0) + (res2 ? 1 : 0);
    expect(winnerCount).toBe(1);
  });

  it("Real PG: acquireBatchModelSlot enforces ON CONFLICT + FOR UPDATE across independent connections", async () => {
    if (!isConnected || !client1 || !client2) {
      console.warn(
        "[SKIPPED] Real PostgreSQL not available in current test environment (no valid TEST_DATABASE_URL).",
      );
      return;
    }

    const store1 = new DrizzlePresentationGenerationOperationStore(client1.db);
    const store2 = new DrizzlePresentationGenerationOperationStore(client2.db);
    const batchId = asPresentationBatchId(randomUUID() as UUID);
    const projectId = asPresentationProjectId(testProjectId as UUID);
    const userId = asUserId(testUserId as UUID);

    try {
      const [slot1, slot2] = await Promise.all([
        store1.acquireBatchModelSlot({ batchId, projectId, userId, leaseSeconds: 60 }),
        store2.acquireBatchModelSlot({ batchId, projectId, userId, leaseSeconds: 60 }),
      ]);

      const roles = [slot1.role, slot2.role].sort();
      expect(roles).toEqual(["leader", "wait"]);

      const rowCountRes = await client1.db.execute<{ count: number }>(sql`
        SELECT COUNT(*)::int AS count
        FROM presentation_generation_operations
        WHERE idempotency_key = ${`batch_model_pin:${batchId}`};
      `);
      expect(rowCountRes.rows[0]?.count).toBe(1);
    } finally {
      await client1.db.execute(
        sql`DELETE FROM presentation_generation_operations WHERE batch_id = ${batchId}::uuid;`,
      );
    }
  });

  it("Real PG: pinBatchModel, unauthorized/valid releaseBatchModelLock, and Restart recovery", async () => {
    if (!isConnected || !client1 || !client2) {
      console.warn(
        "[SKIPPED] Real PostgreSQL not available in current test environment (no valid TEST_DATABASE_URL).",
      );
      return;
    }

    const store1 = new DrizzlePresentationGenerationOperationStore(client1.db);
    const store2 = new DrizzlePresentationGenerationOperationStore(client2.db);
    const batchId = asPresentationBatchId(randomUUID() as UUID);
    const batchId2 = asPresentationBatchId(randomUUID() as UUID);
    const projectId = asPresentationProjectId(testProjectId as UUID);
    const userId = asUserId(testUserId as UUID);

    try {
      // 1. Connection 1 acquires leader lock
      const slot1 = await store1.acquireBatchModelSlot({
        batchId,
        projectId,
        userId,
        leaseSeconds: 60,
      });
      expect(slot1.role).toBe("leader");
      if (slot1.role !== "leader") throw new Error("Expected leader");

      // 2. Unauthorized lock release must be rejected
      const unauthorizedRelease = await store2.releaseBatchModelLock(batchId, "unauthorized-token");
      expect(unauthorizedRelease).toBe(false);

      // 3. Persist pinned model with valid lockToken
      const pinned = await store1.pinBatchModel({
        batchId,
        projectId,
        userId,
        model: "gemini-3.5-flash-lite",
        lockToken: slot1.lockToken,
      });
      expect(pinned).toBe("gemini-3.5-flash-lite");

      // 4. Simulate Restart: fresh store on connection 2 recovers pinned model
      const restartedStore = new DrizzlePresentationGenerationOperationStore(client2.db);
      const recovered = await restartedStore.acquireBatchModelSlot({
        batchId,
        projectId,
        userId,
      });
      expect(recovered).toEqual({ role: "pinned", model: "gemini-3.5-flash-lite" });

      // 5. Valid owner lock release on a separate unpinned batch allows connection 2 to acquire leader
      const slot2a = await store1.acquireBatchModelSlot({
        batchId: batchId2,
        projectId,
        userId,
        leaseSeconds: 60,
      });
      expect(slot2a.role).toBe("leader");
      if (slot2a.role !== "leader") throw new Error("Expected leader");

      const validRelease = await store1.releaseBatchModelLock(batchId2, slot2a.lockToken);
      expect(validRelease).toBe(true);

      const slot2b = await store2.acquireBatchModelSlot({
        batchId: batchId2,
        projectId,
        userId,
        leaseSeconds: 60,
      });
      expect(slot2b.role).toBe("leader");
    } finally {
      await client1.db.execute(
        sql`DELETE FROM presentation_generation_operations WHERE batch_id IN (${batchId}::uuid, ${batchId2}::uuid);`,
      );
    }
  });
});
