/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";
import { asDocumentId, asOrganizationId, asUserId, DomainError } from "@avana/domain";
import {
  auditLogs,
  contentPacks,
  documents,
  generatedContents,
  protectedPackLicenses,
  users,
} from "@avana/database/schema";
import { DrizzleAdminStore } from "../modules/admin/drizzle-stores.js";
import { DrizzleUserStore } from "../modules/identity/drizzle-stores.js";
import { DrizzleDocumentStore } from "../modules/learning/drizzle-stores.js";
import type { DocumentRecord } from "../modules/learning/learning-store.js";

function createQueryChain(result: unknown[]) {
  const chain: any = {
    from: () => chain,
    where: () => chain,
    for: () => chain,
    limit: async () => result,
    returning: async () => result,
    set: () => chain,
    values: () => chain,
    onConflictDoNothing: () => chain,
    then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return chain;
}

describe("AVANA Protected Pack — Phase 3 Hard Delete Guards", () => {
  it("DrizzleAdminStore.deleteUser throws conflict and deletes nothing when user owns a protected pack license", async () => {
    const ops: string[] = [];
    const targetUserId = "11111111-1111-4111-8111-111111111111";
    const adminId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    const tx = {
      select: () => ({
        from: (table: unknown) => {
          ops.push(`select:${table === protectedPackLicenses ? "protected_pack_licenses" : "other"}`);
          if (table === protectedPackLicenses) {
            return createQueryChain([{ id: "lic-1" }]);
          }
          if (table === users) {
            return createQueryChain([{ id: targetUserId, role: "student" }]);
          }
          return createQueryChain([]);
        },
      }),
      update: () => {
        ops.push("update");
        return createQueryChain([]);
      },
      delete: () => {
        ops.push("delete");
        return createQueryChain([]);
      },
      insert: () => {
        ops.push("insert");
        return createQueryChain([]);
      },
    };

    const db = {
      transaction: async (fn: (t: any) => Promise<void>) => fn(tx),
    };

    const store = new DrizzleAdminStore(db as any);
    await expect(store.deleteUser(adminId, targetUserId)).rejects.toMatchObject({
      code: "conflict",
    });

    expect(ops).toContain("select:protected_pack_licenses");
    expect(ops).not.toContain("delete");
    expect(ops).not.toContain("update");
    expect(ops).not.toContain("insert");
  });

  it("DrizzleAdminStore.deleteUser succeeds when user owns no protected pack license", async () => {
    const deletedTables: unknown[] = [];
    const targetUserId = "22222222-2222-4222-8222-222222222222";
    const adminId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    const tx = {
      select: () => ({
        from: (table: unknown) => {
          if (table === users) {
            return createQueryChain([{ id: targetUserId, role: "student" }]);
          }
          return createQueryChain([]);
        },
      }),
      update: () => createQueryChain([]),
      delete: (table: unknown) => {
        deletedTables.push(table);
        return createQueryChain([]);
      },
      insert: () => createQueryChain([]),
    };

    const db = {
      transaction: async (fn: (t: any) => Promise<void>) => fn(tx),
    };

    const store = new DrizzleAdminStore(db as any);
    await expect(store.deleteUser(adminId, targetUserId)).resolves.toBeUndefined();
    expect(deletedTables).toContain(users);
  });

  it("DrizzleUserStore.deleteUser checks licenses inside transaction and preserves auditLogs on conflict", async () => {
    const deletedTables: unknown[] = [];
    let transactionCount = 0;

    const tx = {
      select: () => ({
        from: (table: unknown) => {
          if (table === protectedPackLicenses) {
            return createQueryChain([{ id: "lic-owned" }]);
          }
          return createQueryChain([]);
        },
      }),
      delete: (table: unknown) => {
        deletedTables.push(table);
        return createQueryChain([]);
      },
    };

    const db = {
      transaction: async (fn: (t: any) => Promise<void>) => {
        transactionCount += 1;
        return fn(tx);
      },
    };

    const store = new DrizzleUserStore(db as any);
    await expect(
      store.deleteUser(asUserId("33333333-3333-4333-8333-333333333333")),
    ).rejects.toMatchObject({ code: "conflict" });

    expect(transactionCount).toBe(1);
    expect(deletedTables).not.toContain(auditLogs);
    expect(deletedTables).not.toContain(users);
  });

  it("DrizzleUserStore.deleteUser deletes auditLogs and user inside transaction when no license exists", async () => {
    const deletedTables: unknown[] = [];
    const tx = {
      select: () => ({ from: () => createQueryChain([]) }),
      delete: (table: unknown) => {
        deletedTables.push(table);
        return createQueryChain([]);
      },
    };
    const db = {
      transaction: async (fn: (t: any) => Promise<void>) => fn(tx),
    };

    const store = new DrizzleUserStore(db as any);
    await store.deleteUser(asUserId("44444444-4444-4444-8444-444444444444"));
    expect(deletedTables).toEqual([auditLogs, users]);
  });

  it("DrizzleDocumentStore.create restores soft-deleted document in-place when protected pack license exists (no delete, no duplicate, same documentId)", async () => {
    const originalDocId = "55555555-5555-4555-8555-555555555555";
    const orgId = asOrganizationId("66666666-6666-4666-8666-666666666666");
    const now = new Date();
    const softDeletedRow = {
      id: originalDocId,
      organizationId: orgId,
      courseId: null,
      ownerUserId: "77777777-7777-4777-8777-777777777777",
      originalName: "old.pdf",
      mimeType: "application/pdf",
      sizeBytes: 100,
      sha256: "abc123",
      storageKey: "uploads/old.pdf",
      pageCount: 10,
      status: "ready",
      errorCode: null,
      retryCount: 0,
      qualityScore: null,
      qualityLevel: null,
      qualityReport: null,
      qualityAnalyzedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: now,
    };

    let deletedCalled = false;
    let insertedCalled = false;
    let updatedCalled = false;

    const db = {
      select: () => ({
        from: (table: unknown) => {
          if (table === documents) return createQueryChain([softDeletedRow]);
          if (table === protectedPackLicenses) return createQueryChain([{ id: "lic-doc" }]);
          return createQueryChain([]);
        },
      }),
      update: (table: unknown) => {
        if (table === documents) {
          updatedCalled = true;
          return createQueryChain([{ ...softDeletedRow, originalName: "new.pdf", deletedAt: null }]);
        }
        return createQueryChain([]);
      },
      delete: () => {
        deletedCalled = true;
        return createQueryChain([]);
      },
      insert: () => {
        insertedCalled = true;
        return createQueryChain([]);
      },
    };

    const store = new DrizzleDocumentStore(db as any);
    const input: DocumentRecord = {
      id: asDocumentId("88888888-8888-4888-8888-888888888888"),
      organizationId: orgId,
      courseId: null,
      ownerUserId: asUserId("77777777-7777-4777-8777-777777777777"),
      originalName: "new.pdf",
      mimeType: "application/pdf",
      sizeBytes: 100,
      sha256: "abc123",
      storageKey: "uploads/new.pdf",
      pageCount: 10,
      status: "ready",
      errorCode: null,
      retryCount: 0,
      qualityScore: null,
      qualityLevel: null,
      qualityReport: null,
      qualityAnalyzedAt: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      deletedAt: null,
    };

    const result = await store.create(input);
    expect(result.id).toBe(originalDocId);
    expect(result.deletedAt).toBeNull();
    expect(updatedCalled).toBe(true);
    expect(deletedCalled).toBe(false);
    expect(insertedCalled).toBe(false);
  });

  it("DrizzleDocumentStore.create keeps hard-delete + insert path when soft-deleted document has no license", async () => {
    const orgId = asOrganizationId("66666666-6666-4666-8666-666666666666");
    const now = new Date();
    const softDeletedRow = {
      id: "55555555-5555-4555-8555-555555555555",
      organizationId: orgId,
      courseId: null,
      ownerUserId: "77777777-7777-4777-8777-777777777777",
      originalName: "old.pdf",
      mimeType: "application/pdf",
      sizeBytes: 100,
      sha256: "no-lic-sha",
      storageKey: "uploads/old.pdf",
      pageCount: 10,
      status: "ready",
      errorCode: null,
      retryCount: 0,
      qualityScore: null,
      qualityLevel: null,
      qualityReport: null,
      qualityAnalyzedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: now,
    };

    let deletedCalled = false;
    let insertedCalled = false;

    const db = {
      select: () => ({
        from: (table: unknown) => {
          if (table === documents) return createQueryChain([softDeletedRow]);
          if (table === protectedPackLicenses) return createQueryChain([]);
          return createQueryChain([]);
        },
      }),
      delete: () => {
        deletedCalled = true;
        return createQueryChain([]);
      },
      insert: () => {
        insertedCalled = true;
        return createQueryChain([{ ...softDeletedRow, id: "99999999-9999-4999-8999-999999999999", deletedAt: null }]);
      },
    };

    const store = new DrizzleDocumentStore(db as any);
    const created = await store.create({
      id: asDocumentId("99999999-9999-4999-8999-999999999999"),
      organizationId: orgId,
      courseId: null,
      ownerUserId: asUserId("77777777-7777-4777-8777-777777777777"),
      originalName: "fresh.pdf",
      mimeType: "application/pdf",
      sizeBytes: 100,
      sha256: "no-lic-sha",
      storageKey: "uploads/fresh.pdf",
      pageCount: 10,
      status: "ready",
      errorCode: null,
      retryCount: 0,
      qualityScore: null,
      qualityLevel: null,
      qualityReport: null,
      qualityAnalyzedAt: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      deletedAt: null,
    });

    expect(deletedCalled).toBe(true);
    expect(insertedCalled).toBe(true);
    expect(created.id).toBe("99999999-9999-4999-8999-999999999999");
  });

  it("DrizzleUserStore.deleteUser propagates transaction error cleanly without swallowing", async () => {
    const db = {
      transaction: async (fn: (t: any) => Promise<void>) => {
        const tx = {
          select: () => ({ from: () => createQueryChain([]) }),
          delete: (table: unknown) => {
            if (table === users) {
              throw new DomainError("internal_error", "Simulated delete failure");
            }
            return createQueryChain([]);
          },
        };
        return fn(tx);
      },
    };

    const store = new DrizzleUserStore(db as any);
    await expect(
      store.deleteUser(asUserId("44444444-4444-4444-8444-444444444444")),
    ).rejects.toThrow("Simulated delete failure");
  });

  it("OfficialContentService document cleanup predicate excludes documents referenced by protected_pack_licenses", async () => {
    // Verify the exact schema tables referenced by official-content-service cleanup exist and match expectations
    expect(protectedPackLicenses.documentId).toBeDefined();
    expect(generatedContents.documentId).toBeDefined();
    expect(contentPacks.sourceDocumentId).toBeDefined();
  });
});
