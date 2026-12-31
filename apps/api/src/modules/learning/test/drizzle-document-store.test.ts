import { describe, expect, it } from "vitest";
import {
  DomainError,
  type CourseId,
  type DocumentId,
  type OrganizationId,
  type UserId,
} from "@avana/domain";
import type { DbClient } from "@avana/database/client";
import type { DocumentRecord } from "../learning-store.js";
import { DrizzleDocumentStore } from "../drizzle-stores.js";

interface DocumentDbRow {
  id: string;
  organizationId: string;
  courseId: string | null;
  ownerUserId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  pageCount: number | null;
  status: string;
  errorCode: string | null;
  retryCount: number;
  qualityScore: number | null;
  qualityLevel: string | null;
  qualityReport: unknown | null;
  qualityAnalyzedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

const ORG_ID = "eb470221-de70-48b8-96e2-e91d0985480f" as OrganizationId;
const COURSE_A_ID = "00ea2843-fefc-42e1-8cde-3f23cf84cc58" as CourseId;
const COURSE_B_ID = "11ea2843-fefc-42e1-8cde-3f23cf84cc59" as CourseId;
const USER_ID = "22ea2843-fefc-42e1-8cde-3f23cf84cc60" as UserId;
const DOC_A_ID = "33ea2843-fefc-42e1-8cde-3f23cf84cc61" as DocumentId;
const DOC_B_ID = "44ea2843-fefc-42e1-8cde-3f23cf84cc62" as DocumentId;
const SHARED_SHA = "a".repeat(64);

function makeDocument(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  const now = "2026-12-31T17:51:24.372Z";
  return {
    id: DOC_A_ID,
    organizationId: ORG_ID,
    courseId: COURSE_A_ID,
    ownerUserId: USER_ID,
    originalName: "lecture.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024,
    sha256: SHARED_SHA,
    storageKey: `uploads/${DOC_A_ID}.pdf`,
    pageCount: null,
    status: "uploaded",
    errorCode: null,
    retryCount: 0,
    qualityScore: null,
    qualityLevel: null,
    qualityReport: null,
    qualityAnalyzedAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function toDbRow(doc: DocumentRecord): DocumentDbRow {
  return {
    id: doc.id,
    organizationId: doc.organizationId,
    courseId: doc.courseId,
    ownerUserId: doc.ownerUserId,
    originalName: doc.originalName,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    sha256: doc.sha256,
    storageKey: doc.storageKey,
    pageCount: doc.pageCount,
    status: doc.status,
    errorCode: doc.errorCode,
    retryCount: doc.retryCount,
    qualityScore: doc.qualityScore,
    qualityLevel: doc.qualityLevel,
    qualityReport: doc.qualityReport,
    qualityAnalyzedAt: doc.qualityAnalyzedAt ? new Date(doc.qualityAnalyzedAt) : null,
    createdAt: new Date(doc.createdAt),
    updatedAt: new Date(doc.updatedAt),
    deletedAt: doc.deletedAt ? new Date(doc.deletedAt) : null,
  };
}

interface FakeDbOptions {
  selectQueue: DocumentDbRow[][];
  insertReturning: DocumentDbRow[];
  updateReturning?: DocumentDbRow[];
}

function createFakeDb(options: FakeDbOptions): DbClient {
  let selectIdx = 0;

  const fake = {
    select() {
      const rows = options.selectQueue[selectIdx] ?? [];
      selectIdx += 1;
      const chain = {
        from() {
          return chain;
        },
        where() {
          return chain;
        },
        limit() {
          return Promise.resolve(rows);
        },
      };
      return chain;
    },
    insert() {
      const chain = {
        values() {
          return chain;
        },
        onConflictDoNothing() {
          return chain;
        },
        returning() {
          return Promise.resolve(options.insertReturning);
        },
      };
      return chain;
    },
    update() {
      const chain = {
        set() {
          return chain;
        },
        where() {
          return chain;
        },
        returning() {
          return Promise.resolve(options.updateReturning ?? []);
        },
      };
      return chain;
    },
    delete() {
      const chain = {
        where() {
          return Promise.resolve([]);
        },
      };
      return chain;
    },
  };

  return fake as unknown as DbClient;
}

describe("DrizzleDocumentStore regression guards", () => {
  it("allows creating a document with the same sha256 in a different course within the same org", async () => {
    const docB = makeDocument({
      id: DOC_B_ID,
      courseId: COURSE_B_ID,
      storageKey: `uploads/${DOC_B_ID}.pdf`,
    });
    const db = createFakeDb({
      selectQueue: [[]],
      insertReturning: [toDbRow(docB)],
    });
    const store = new DrizzleDocumentStore(db);

    const created = await store.create(docB);

    expect(created.id).toBe(DOC_B_ID);
    expect(created.courseId).toBe(COURSE_B_ID);
    expect(created.sha256).toBe(SHARED_SHA);
  });

  it("returns the existing active document on duplicate create in the same course", async () => {
    const existing = makeDocument({ id: DOC_A_ID, courseId: COURSE_A_ID });
    const incoming = makeDocument({ id: DOC_B_ID, courseId: COURSE_A_ID });
    const db = createFakeDb({
      selectQueue: [[toDbRow(existing)]],
      insertReturning: [],
    });
    const store = new DrizzleDocumentStore(db);

    const result = await store.create(incoming);

    expect(result.id).toBe(DOC_A_ID);
    expect(result.courseId).toBe(COURSE_A_ID);
  });

  it("returns existing active record when onConflictDoNothing suppresses a concurrent insert race", async () => {
    const winner = makeDocument({ id: DOC_A_ID, courseId: COURSE_A_ID });
    const loser = makeDocument({ id: DOC_B_ID, courseId: COURSE_A_ID });
    const db = createFakeDb({
      // Pre-check sees nothing; fallback lookup after conflict sees the winner.
      selectQueue: [[], [toDbRow(winner)]],
      insertReturning: [],
    });
    const store = new DrizzleDocumentStore(db);

    const [first, second] = await Promise.all([
      store.create(loser),
      Promise.resolve(winner),
    ]);

    expect(first.id).toBe(DOC_A_ID);
    expect(second.id).toBe(DOC_A_ID);
  });

  it("throws DomainError('conflict') instead of TypeError when conflict has no matching active fallback", async () => {
    const doc = makeDocument({ id: DOC_B_ID, courseId: COURSE_B_ID });
    const db = createFakeDb({
      // Both pre-check and post-conflict fallback return no matching active row
      // (e.g., legacy idx_documents_org_hash conflict or concurrent soft-delete).
      selectQueue: [[], []],
      insertReturning: [],
    });
    const store = new DrizzleDocumentStore(db);

    await expect(store.create(doc)).rejects.toMatchObject({
      name: "DomainError",
      code: "conflict",
    });
    await expect(
      new DrizzleDocumentStore(
        createFakeDb({ selectQueue: [[], []], insertReturning: [] }),
      ).create(doc),
    ).rejects.toBeInstanceOf(DomainError);
  });

  it("throws DomainError('not_found') instead of TypeError when updating a nonexistent document", async () => {
    const missing = makeDocument({ id: DOC_B_ID });
    const db = createFakeDb({
      selectQueue: [],
      insertReturning: [],
      updateReturning: [],
    });
    const store = new DrizzleDocumentStore(db);

    await expect(store.update(missing)).rejects.toMatchObject({
      name: "DomainError",
      code: "not_found",
    });
  });
});
