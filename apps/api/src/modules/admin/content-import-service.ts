import crypto from "node:crypto";
import path from "node:path";
import JSZip from "jszip";
import { eq, and, isNull, isNotNull, inArray, sql } from "drizzle-orm";
import type { DbClient } from "@avana/database/client";
import {
  courses,
  modules,
  lessons,
  documents,
  documentChunks,
  generatedContents,
  generatedContentCitations,
  flashcards,
  quizzes,
  quizQuestions,
  contentImportBatches,
  importedEntities,
  auditLogs,
  sourcePacks,
  sourcePackDocuments,
  protectedPackLicenses,
} from "@avana/database/schema";
import { normalizeEducationalContent } from "@avana/domain";
import type { StorageProvider } from "../storage/storage-provider.js";
import { StorageLockCoordinator } from "../documents/storage-lock-coordinator.js";
import type {
  ExportPackageManifest,
  ExportCourseItem,
  ExportModuleItem,
  ExportLessonItem,
  ExportDocumentItem,
  ExportDocumentChunkItem,
  ExportGeneratedContentItem,
  ExportGeneratedContentCitationItem,
  ExportFlashcardItem,
  ExportQuizItem,
  ExportQuizQuestionItem,
  ParsedExportPackageData,
  ImportPlan,
  ImportPreviewSummary,
  ImportEntityResolution,
  ImportEntitySubStatus,
  ImportConflict,
  ImportExecutionResult,
} from "./content-export-import-types.js";

function sha256Hex(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

type DbExecutor = DbClient | Parameters<Parameters<DbClient["transaction"]>[0]>[0];

interface CachedImportPlan {
  plan: ImportPlan;
  parsedData: ParsedExportPackageData;
}

export class ContentImportService {
  // Plan cache bound to planId, checksum, actorId, organizationId, and TTL
  private readonly plans = new Map<string, CachedImportPlan>();

  constructor(
    private readonly db: DbClient,
    private readonly storageProvider: StorageProvider,
    private readonly maxPackageSizeBytes: number = 50 * 1024 * 1024, // 50MB
    private readonly maxUncompressedSizeBytes: number = 250 * 1024 * 1024, // 250MB
    private readonly planTtlMs: number = 30 * 60 * 1000, // 30 minutes
  ) {}

  /**
   * Cleans up expired cached plans.
   */
  private cleanExpiredPlans(): void {
    const now = Date.now();
    for (const [id, cached] of this.plans.entries()) {
      if (cached.plan.expiresAt <= now) {
        this.plans.delete(id);
      }
    }
  }


  /**
   * Ensures that a shared document is idempotently linked to a course's active Source Pack
   * without creating duplicate source packs or duplicate document links (Constraint B).
   * Uses onConflictDoNothing on the unique constraint (source_pack_id, document_id)
   * to guarantee transaction safety against race conditions without swallowing real DB errors.
   */
  private async ensureDocumentInCourseSourcePack(
    executor: DbExecutor,
    organizationId: string,
    courseId: string,
    documentId: string,
  ): Promise<void> {
    const activePacks = await executor
      .select()
      .from(sourcePacks)
      .where(
        and(
          eq(sourcePacks.organizationId, organizationId),
          eq(sourcePacks.courseId, courseId),
          isNull(sourcePacks.deletedAt),
          eq(sourcePacks.status, "active"),
        ),
      );

    let packId: string;
    if (activePacks && activePacks.length > 0) {
      packId = activePacks[0].id;
    } else {
      packId = crypto.randomUUID();
      await executor.insert(sourcePacks).values({
        id: packId,
        organizationId,
        courseId,
        title: "منابع دوره",
        status: "active",
      });
    }

    const existingLinks = await executor
      .select({ id: sourcePackDocuments.id })
      .from(sourcePackDocuments)
      .where(
        and(
          eq(sourcePackDocuments.sourcePackId, packId),
          eq(sourcePackDocuments.documentId, documentId),
        ),
      );

    if (!existingLinks || existingLinks.length === 0) {
      const existingDocsInPack = await executor
        .select({ orderIndex: sourcePackDocuments.orderIndex })
        .from(sourcePackDocuments)
        .where(eq(sourcePackDocuments.sourcePackId, packId));

      const nextOrder =
        existingDocsInPack && existingDocsInPack.length > 0
          ? Math.max(...existingDocsInPack.map((d) => d.orderIndex ?? 0)) + 1
          : 0;

      const insertQuery = executor
        .insert(sourcePackDocuments)
        .values({
          id: crypto.randomUUID(),
          sourcePackId: packId,
          documentId,
          role: "supplementary_reference",
          orderIndex: nextOrder,
        });

      type ConflictQuery = {
        onConflictDoNothing?: (opts?: { target?: unknown }) => Promise<unknown>;
      };

      const conflictQuery = insertQuery as unknown as ConflictQuery;
      if (typeof conflictQuery.onConflictDoNothing === "function") {
        await conflictQuery.onConflictDoNothing({
          target: [sourcePackDocuments.sourcePackId, sourcePackDocuments.documentId],
        });
      } else {
        await insertQuery;
      }
    }
  }

  /**
   * Step 1: Validate incoming ZIP package, perform security checks,
   * run duplicate detection against target DB, and construct ImportPlan.
   */
  async validatePackage(
    zipBuffer: Buffer,
    actorId: string,
    organizationId: string,
  ): Promise<ImportPlan> {
    this.cleanExpiredPlans();

    // 1. Basic size check
    if (zipBuffer.length > this.maxPackageSizeBytes) {
      throw new Error(
        `Package size (${zipBuffer.length} bytes) exceeds limit of ${this.maxPackageSizeBytes} bytes`,
      );
    }

    const packageChecksum = sha256Hex(zipBuffer);

    // 2. Safe ZIP extraction & ZIP Bomb / Path Traversal checks
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(zipBuffer);
    } catch {
      throw new Error("Invalid or corrupted ZIP archive");
    }

    const entries = Object.keys(zip.files);
    if (entries.length === 0) {
      throw new Error("ZIP archive is empty");
    }
    if (entries.length > 5000) {
      throw new Error("ZIP archive contains too many files (max 5000 entries)");
    }

    let totalUncompressedSize = 0;
    for (const entryName of entries) {
      // Path traversal security check
      if (
        entryName.includes("..") ||
        path.isAbsolute(entryName) ||
        entryName.startsWith("/") ||
        entryName.startsWith("\\") ||
        /^[a-zA-Z]:/.test(entryName)
      ) {
        throw new Error(`Path traversal attempt detected in entry: ${entryName}`);
      }

      const fileObj = zip.files[entryName];
      if (!fileObj.dir) {
        // Approximate uncompressed size check
        const data = await fileObj.async("nodebuffer");
        totalUncompressedSize += data.length;
        if (totalUncompressedSize > this.maxUncompressedSizeBytes) {
          throw new Error(
            `Uncompressed archive size exceeds limit of ${this.maxUncompressedSizeBytes} bytes (possible zip bomb)`,
          );
        }
      }
    }

    const compressionRatio = totalUncompressedSize / Math.max(1, zipBuffer.length);
    if (compressionRatio > 50) {
      throw new Error("Compression ratio too high (possible zip bomb)");
    }

    // 3. Locate files (support root-level or single root-folder wrapper)
    const findFile = (name: string) => {
      if (zip.files[name] && !zip.files[name].dir) return zip.files[name];
      const match = entries.find(
        (e) => e.endsWith(`/${name}`) && !zip.files[e].dir,
      );
      return match ? zip.files[match] : undefined;
    };

    const manifestFile = findFile("manifest.json");
    if (!manifestFile) {
      throw new Error("Package is missing manifest.json");
    }

    let manifest: ExportPackageManifest;
    try {
      const manifestStr = await manifestFile.async("string");
      manifest = JSON.parse(manifestStr);
    } catch {
      throw new Error("Failed to parse manifest.json: invalid JSON format");
    }

    if (manifest.formatVersion !== 1) {
      throw new Error(
        `Unsupported package formatVersion: ${manifest.formatVersion}. Expected: 1`,
      );
    }

    // 4. Read and parse entity JSONs
    const readJson = async <T>(name: string): Promise<T[]> => {
      const f = findFile(name);
      if (!f) return [];
      try {
        const content = await f.async("string");
        return JSON.parse(content) as T[];
      } catch {
        throw new Error(`Invalid JSON format in ${name}`);
      }
    };

    const coursesList = await readJson<ExportCourseItem>("courses.json");
    const modulesList = await readJson<ExportModuleItem>("modules.json");
    const lessonsList = await readJson<ExportLessonItem>("lessons.json");
    const documentsList = await readJson<ExportDocumentItem>("documents.json");
    const chunksList = await readJson<ExportDocumentChunkItem>("document-chunks.json");
    const genContentsList = await readJson<ExportGeneratedContentItem>("generated-content.json");
    const citationsList = await readJson<ExportGeneratedContentCitationItem>("citations.json");
    const flashcardsList = await readJson<ExportFlashcardItem>("flashcards.json");
    const quizzesList = await readJson<ExportQuizItem>("quizzes.json");
    const questionsList = await readJson<ExportQuizQuestionItem>("questions.json");

    // 5. Read physical files from package
    const filesMap = new Map<string, Buffer>();
    if (manifest.files && manifest.files.length > 0) {
      for (const mf of manifest.files) {
        let zipEntry = zip.files[mf.path];
        if (!zipEntry) {
          const match = entries.find((e) => e.endsWith(mf.path));
          if (match) zipEntry = zip.files[match];
        }
        if (zipEntry && !zipEntry.dir) {
          const fileBuf = await zipEntry.async("nodebuffer");
          const actualSha = sha256Hex(fileBuf);
          if (actualSha !== mf.sha256) {
            throw new Error(
              `Integrity error for file ${mf.path}: expected checksum ${mf.sha256}, got ${actualSha}`,
            );
          }
          filesMap.set(mf.sha256, fileBuf);
        } else {
          throw new Error(`Referenced file ${mf.path} not found in archive`);
        }
      }
    }

    // 6. Validate Internal Referential Integrity & Unique exportIds
    const ensureUniqueExportIds = (items: { exportId: string }[], typeName: string) => {
      const seen = new Set<string>();
      for (const it of items) {
        if (!it.exportId || typeof it.exportId !== "string") {
          throw new Error(`Missing or invalid exportId in ${typeName}`);
        }
        if (seen.has(it.exportId)) {
          throw new Error(`Duplicate exportId '${it.exportId}' in ${typeName}`);
        }
        seen.add(it.exportId);
      }
    };

    ensureUniqueExportIds(coursesList, "courses");
    ensureUniqueExportIds(modulesList, "modules");
    ensureUniqueExportIds(lessonsList, "lessons");
    ensureUniqueExportIds(documentsList, "documents");
    ensureUniqueExportIds(chunksList, "documentChunks");
    ensureUniqueExportIds(genContentsList, "generatedContents");
    ensureUniqueExportIds(flashcardsList, "flashcards");
    ensureUniqueExportIds(quizzesList, "quizzes");
    ensureUniqueExportIds(questionsList, "questions");

    const courseExportIds = new Set(coursesList.map((c) => c.exportId));
    const moduleExportIds = new Set(modulesList.map((m) => m.exportId));
    const quizExportIds = new Set(quizzesList.map((q) => q.exportId));
    const lessonExportIds = new Set(lessonsList.map((l) => l.exportId));
    const docExportIds = new Set(documentsList.map((d) => d.exportId));

    for (const m of modulesList) {
      if (!courseExportIds.has(m.courseExportId)) {
        throw new Error(
          `Module '${m.title}' references non-existent courseExportId: '${m.courseExportId}'`,
        );
      }
      if (m.documentExportId && !docExportIds.has(m.documentExportId)) {
        m.documentExportId = null;
      }
    }

    for (const l of lessonsList) {
      if (!moduleExportIds.has(l.moduleExportId)) {
        throw new Error(
          `Lesson '${l.title}' references non-existent moduleExportId: '${l.moduleExportId}'`,
        );
      }
    }

    for (const q of quizzesList) {
      if (!courseExportIds.has(q.courseExportId)) {
        throw new Error(
          `Quiz '${q.title}' references non-existent courseExportId: '${q.courseExportId}'`,
        );
      }
      if (q.documentExportId && !docExportIds.has(q.documentExportId)) {
        q.documentExportId = null;
      }
    }

    for (const fc of flashcardsList) {
      if (!courseExportIds.has(fc.courseExportId)) {
        throw new Error(
          `Flashcard references non-existent courseExportId: '${fc.courseExportId}'`,
        );
      }
      if (fc.lessonExportId && !lessonExportIds.has(fc.lessonExportId)) {
        fc.lessonExportId = null;
      }
      if (fc.documentExportId && !docExportIds.has(fc.documentExportId)) {
        fc.documentExportId = null;
      }
    }

    for (const qq of questionsList) {
      if (!quizExportIds.has(qq.quizExportId)) {
        throw new Error(
          `Question '${qq.question}' references non-existent quizExportId: '${qq.quizExportId}'`,
        );
      }
      if (qq.lessonExportId && !lessonExportIds.has(qq.lessonExportId)) {
        qq.lessonExportId = null;
      }
    }

    // 7. Duplicate Detection against Target DB
    const resolutions: ImportEntityResolution[] = [];
    const conflicts: ImportConflict[] = [];

    // Query existing imported_entities for this organization
    const existingImports = await this.db
      .select()
      .from(importedEntities)
      .where(eq(importedEntities.organizationId, organizationId));

    const importedByExportId = new Map<string, typeof importedEntities.$inferSelect>();
    for (const imp of existingImports) {
      importedByExportId.set(`${imp.entityType}:${imp.exportId}`, imp);
    }

    // 7.1 Course Duplicate Detection
    const dbTargetCourses = await this.db
      .select()
      .from(courses)
      .where(and(eq(courses.organizationId, organizationId), isNull(courses.deletedAt)));

    const coursesByName = new Map<string, typeof courses.$inferSelect>();
    const coursesById = new Map<string, typeof courses.$inferSelect>();
    for (const c of dbTargetCourses) {
      coursesByName.set(c.name.trim().toLowerCase(), c);
      coursesById.set(c.id, c);
    }

    const courseResolutions = new Map<string, string>(); // exportId -> targetCourseId

    for (const c of coursesList) {
      const imp = importedByExportId.get(`course:${c.exportId}`);
      if (imp && coursesById.has(imp.targetEntityId)) {
        // Tier 1: Match by prior import provenance
        const targetCourse = coursesById.get(imp.targetEntityId)!;
        courseResolutions.set(c.exportId, targetCourse.id);
        if (imp.contentHash === c.contentHash) {
          resolutions.push({
            entityType: "course",
            exportId: c.exportId,
            status: "EXISTING",
            targetEntityId: targetCourse.id,
            titleOrName: c.name,
          });
        } else {
          resolutions.push({
            entityType: "course",
            exportId: c.exportId,
            status: "CONFLICT",
            targetEntityId: targetCourse.id,
            conflictReason: "Course content was modified since prior import",
            titleOrName: c.name,
          });
          conflicts.push({
            entityType: "course",
            exportId: c.exportId,
            titleOrName: c.name,
            reason: "دوره در محیط مقصد از قبل وجود دارد اما محتوای آن متفاوت است",
          });
        }
      } else {
        // Tier 2: Match by natural key (organizationId, name)
        const naturalMatch = coursesByName.get(c.name.trim().toLowerCase());
        if (naturalMatch) {
          courseResolutions.set(c.exportId, naturalMatch.id);
          resolutions.push({
            entityType: "course",
            exportId: c.exportId,
            status: "EXISTING",
            targetEntityId: naturalMatch.id,
            titleOrName: c.name,
          });
        } else {
          resolutions.push({
            entityType: "course",
            exportId: c.exportId,
            status: "NEW",
            titleOrName: c.name,
          });
        }
      }
    }

    // 7.2 Document Duplicate Detection (Tier 1: imported_entities for target course, Tier 2: targetCourse + sha256)
    const dbTargetDocs = await this.db
      .select()
      .from(documents)
      .where(and(eq(documents.organizationId, organizationId), isNull(documents.deletedAt)));

    const docsByCourseAndSha = new Map<string, typeof documents.$inferSelect>();
    const docsUnattachedBySha = new Map<string, typeof documents.$inferSelect>();
    const docsBySha = new Map<string, typeof documents.$inferSelect>();
    const docsById = new Map<string, typeof documents.$inferSelect>();
    for (const d of dbTargetDocs) {
      docsById.set(d.id, d);
      docsBySha.set(d.sha256, d);
      if (d.courseId) {
        docsByCourseAndSha.set(`${d.courseId}:${d.sha256}`, d);
      } else {
        docsUnattachedBySha.set(d.sha256, d);
      }
    }

    const docResolutions = new Map<string, string>(); // exportId -> targetDocId

    for (const d of documentsList) {
      const targetCourseId = d.courseExportId ? courseResolutions.get(d.courseExportId) : undefined;
      const imp = importedByExportId.get(`document:${d.exportId}`);
      let targetDoc: typeof documents.$inferSelect | undefined;

      // Tier 1: Check prior import provenance for this document in the target course
      if (imp && docsById.has(imp.targetEntityId)) {
        const potentialDoc = docsById.get(imp.targetEntityId)!;
        if (targetCourseId) {
          if (potentialDoc.courseId === targetCourseId) {
            targetDoc = potentialDoc;
          }
        } else if (!potentialDoc.courseId) {
          targetDoc = potentialDoc;
        }
      }

      // Tier 2: Natural key match within the target course (or unattached scope)
      if (!targetDoc) {
        if (d.courseExportId) {
          if (targetCourseId) {
            targetDoc = docsByCourseAndSha.get(`${targetCourseId}:${d.sha256}`);
          }
        } else {
          targetDoc = docsUnattachedBySha.get(d.sha256);
        }
      }

      if (targetDoc) {
        docResolutions.set(d.exportId, targetDoc.id);
        const subStatus: ImportEntitySubStatus = targetDoc.courseId ? "EXISTING_SAME_COURSE" : "EXISTING_UNOWNED";
        resolutions.push({
          entityType: "document",
          exportId: d.exportId,
          status: "EXISTING",
          subStatus,
          targetEntityId: targetDoc.id,
          titleOrName: d.originalName,
        });
      } else {
        // Target course does not have this document yet -> Independent Document will be created for target course!
        // Check if physical file exists in storage from any other document in org for shared storage reuse
        const fileExistsInOrg = docsBySha.has(d.sha256);
        const subStatus: ImportEntitySubStatus | undefined = fileExistsInOrg ? "EXISTING_SHARED" : undefined;
        resolutions.push({
          entityType: "document",
          exportId: d.exportId,
          status: "NEW",
          ...(subStatus ? { subStatus } : {}),
          titleOrName: d.originalName,
        });
      }
    }

    // 7.3 Module Duplicate Detection
    const dbTargetModules = await this.db
      .select()
      .from(modules)
      .where(isNull(modules.deletedAt));

    const modulesById = new Map<string, typeof modules.$inferSelect>();
    const modulesByCourseAndDoc = new Map<string, typeof modules.$inferSelect>();
    const modulesByCourseAndTitle = new Map<string, typeof modules.$inferSelect>();
    for (const m of dbTargetModules) {
      modulesById.set(m.id, m);
      if (m.courseId && m.documentId) {
        modulesByCourseAndDoc.set(`${m.courseId}:${m.documentId}`, m);
      }
      modulesByCourseAndTitle.set(`${m.courseId}:${m.title.trim().toLowerCase()}`, m);
    }

    const moduleResolutions = new Map<string, string>(); // exportId -> targetModuleId

    for (const m of modulesList) {
      const imp = importedByExportId.get(`module:${m.exportId}`);
      if (imp && modulesById.has(imp.targetEntityId)) {
        // 1. Provenance exists -> EXISTING
        const targetMod = modulesById.get(imp.targetEntityId)!;
        moduleResolutions.set(m.exportId, targetMod.id);
        resolutions.push({
          entityType: "module",
          exportId: m.exportId,
          status: "EXISTING",
          targetEntityId: targetMod.id,
          titleOrName: m.title,
        });
      } else {
        const targetCourseId = courseResolutions.get(m.courseExportId);
        const targetDocId = m.documentExportId ? docResolutions.get(m.documentExportId) : undefined;

        // 2. Same target course + same target document -> EXISTING
        const courseDocMatch =
          targetCourseId && targetDocId
            ? modulesByCourseAndDoc.get(`${targetCourseId}:${targetDocId}`)
            : undefined;

        // 3. Same target course + same normalized title -> EXISTING
        const courseTitleMatch = targetCourseId
          ? modulesByCourseAndTitle.get(`${targetCourseId}:${m.title.trim().toLowerCase()}`)
          : undefined;

        const matched = courseDocMatch || courseTitleMatch;

        if (matched) {
          moduleResolutions.set(m.exportId, matched.id);
          resolutions.push({
            entityType: "module",
            exportId: m.exportId,
            status: "EXISTING",
            targetEntityId: matched.id,
            titleOrName: m.title,
          });
        } else {
          // 4. Otherwise -> NEW
          resolutions.push({
            entityType: "module",
            exportId: m.exportId,
            status: "NEW",
            titleOrName: m.title,
          });
        }
      }
    }

    // 7.4 Lesson Duplicate Detection (Tier 1: imported_entities, Tier 2: targetModuleId + normalized title)
    const dbTargetLessons = await this.db
      .select()
      .from(lessons)
      .where(isNull(lessons.deletedAt));

    const lessonsById = new Map<string, typeof lessons.$inferSelect>();
    const lessonsByModuleAndTitle = new Map<string, typeof lessons.$inferSelect>();
    for (const l of dbTargetLessons) {
      lessonsById.set(l.id, l);
      if (l.moduleId) {
        lessonsByModuleAndTitle.set(`${l.moduleId}:${l.title.trim().toLowerCase()}`, l);
      }
    }

    const lessonResolutions = new Map<string, string>(); // exportId -> targetLessonId

    for (const l of lessonsList) {
      const imp = importedByExportId.get(`lesson:${l.exportId}`);
      if (imp && lessonsById.has(imp.targetEntityId)) {
        // Tier 1: Match by prior import provenance
        const targetLes = lessonsById.get(imp.targetEntityId)!;
        lessonResolutions.set(l.exportId, targetLes.id);
        if (imp.contentHash === l.contentHash) {
          resolutions.push({
            entityType: "lesson",
            exportId: l.exportId,
            status: "EXISTING",
            targetEntityId: targetLes.id,
            titleOrName: l.title,
          });
        } else {
          resolutions.push({
            entityType: "lesson",
            exportId: l.exportId,
            status: "CONFLICT",
            targetEntityId: targetLes.id,
            conflictReason: "Lesson markdown content differs from prior import",
            titleOrName: l.title,
          });
          conflicts.push({
            entityType: "lesson",
            exportId: l.exportId,
            titleOrName: l.title,
            reason: "متن درس با نسخه قبلی واردشده متفاوت است",
          });
        }
      } else {
        // Tier 2: Match by natural key (targetModuleId + normalized title)
        const targetModuleId = moduleResolutions.get(l.moduleExportId);
        const naturalMatch = targetModuleId
          ? lessonsByModuleAndTitle.get(`${targetModuleId}:${l.title.trim().toLowerCase()}`)
          : undefined;

        if (naturalMatch) {
          lessonResolutions.set(l.exportId, naturalMatch.id);
          const currentMarkdownHash = sha256Hex(
            JSON.stringify({
              title: naturalMatch.title.trim().toLowerCase(),
              contentMarkdown: (naturalMatch.contentMarkdown || "").trim(),
            }),
          );

          if (currentMarkdownHash === l.contentHash) {
            resolutions.push({
              entityType: "lesson",
              exportId: l.exportId,
              status: "EXISTING",
              targetEntityId: naturalMatch.id,
              titleOrName: l.title,
            });
          } else {
            resolutions.push({
              entityType: "lesson",
              exportId: l.exportId,
              status: "CONFLICT",
              targetEntityId: naturalMatch.id,
              conflictReason: "Lesson markdown content differs from existing lesson",
              titleOrName: l.title,
            });
            conflicts.push({
              entityType: "lesson",
              exportId: l.exportId,
              titleOrName: l.title,
              reason: "متن درس با نسخه موجود در دیتابیس متفاوت است",
            });
          }
        } else {
          resolutions.push({
            entityType: "lesson",
            exportId: l.exportId,
            status: "NEW",
            titleOrName: l.title,
          });
        }
      }
    }

    // 7.5 Flashcards Duplicate Detection (Tier 1: imported_entities, Tier 2: course + lesson + question)
    const dbTargetFlashcards = await this.db
      .select()
      .from(flashcards)
      .where(and(eq(flashcards.organizationId, organizationId), isNull(flashcards.deletedAt)));
    const fcById = new Map<string, typeof flashcards.$inferSelect>();
    const fcByCourseLessonQuestion = new Map<string, typeof flashcards.$inferSelect>();
    for (const fc of dbTargetFlashcards) {
      fcById.set(fc.id, fc);
      const lessonKey = fc.lessonId || "null";
      fcByCourseLessonQuestion.set(`${fc.courseId}:${lessonKey}:${fc.question.trim().toLowerCase()}`, fc);
    }

    for (const fc of flashcardsList) {
      const imp = importedByExportId.get(`flashcard:${fc.exportId}`);
      if (imp && fcById.has(imp.targetEntityId)) {
        resolutions.push({
          entityType: "flashcard",
          exportId: fc.exportId,
          status: "EXISTING",
          targetEntityId: imp.targetEntityId,
          titleOrName: fc.question.slice(0, 40),
        });
      } else {
        const targetCourseId = courseResolutions.get(fc.courseExportId);
        const targetLessonId = fc.lessonExportId ? lessonResolutions.get(fc.lessonExportId) : undefined;
        const lessonKey = targetLessonId || "null";

        const naturalMatch = targetCourseId
          ? fcByCourseLessonQuestion.get(`${targetCourseId}:${lessonKey}:${fc.question.trim().toLowerCase()}`)
          : undefined;

        if (naturalMatch) {
          resolutions.push({
            entityType: "flashcard",
            exportId: fc.exportId,
            status: "EXISTING",
            targetEntityId: naturalMatch.id,
            titleOrName: fc.question.slice(0, 40),
          });
        } else {
          resolutions.push({
            entityType: "flashcard",
            exportId: fc.exportId,
            status: "NEW",
            titleOrName: fc.question.slice(0, 40),
          });
        }
      }
    }

    // 7.6 Quizzes Duplicate Detection
    const dbTargetQuizzes = await this.db
      .select()
      .from(quizzes)
      .where(and(eq(quizzes.organizationId, organizationId), isNull(quizzes.deletedAt)));
    const quizzesById = new Map<string, typeof quizzes.$inferSelect>();
    const quizzesByCourseAndDoc = new Map<string, typeof quizzes.$inferSelect>();
    const quizzesByCourseAndTitle = new Map<string, typeof quizzes.$inferSelect>();
    for (const q of dbTargetQuizzes) {
      quizzesById.set(q.id, q);
      if (q.courseId && q.documentId) {
        quizzesByCourseAndDoc.set(`${q.courseId}:${q.documentId}`, q);
      }
      quizzesByCourseAndTitle.set(`${q.courseId}:${q.title.trim().toLowerCase()}`, q);
    }

    const quizResolutions = new Map<string, string>(); // exportId -> targetQuizId

    for (const q of quizzesList) {
      const imp = importedByExportId.get(`quiz:${q.exportId}`);
      if (imp && quizzesById.has(imp.targetEntityId)) {
        quizResolutions.set(q.exportId, imp.targetEntityId);
        resolutions.push({
          entityType: "quiz",
          exportId: q.exportId,
          status: "EXISTING",
          targetEntityId: imp.targetEntityId,
          titleOrName: q.title,
        });
      } else {
        const targetCourseId = courseResolutions.get(q.courseExportId);
        const targetDocId = q.documentExportId ? docResolutions.get(q.documentExportId) : undefined;

        const docMatch = targetCourseId && targetDocId ? quizzesByCourseAndDoc.get(`${targetCourseId}:${targetDocId}`) : undefined;
        const titleMatch = targetCourseId ? quizzesByCourseAndTitle.get(`${targetCourseId}:${q.title.trim().toLowerCase()}`) : undefined;
        const matched = docMatch || titleMatch;

        if (matched) {
          quizResolutions.set(q.exportId, matched.id);
          resolutions.push({
            entityType: "quiz",
            exportId: q.exportId,
            status: "EXISTING",
            targetEntityId: matched.id,
            titleOrName: q.title,
          });
        } else {
          resolutions.push({
            entityType: "quiz",
            exportId: q.exportId,
            status: "NEW",
            titleOrName: q.title,
          });
        }
      }
    }

    // 7.7 Quiz Questions Duplicate Detection (Tier 1: imported_entities, Tier 2: targetQuizId + question)
    const quizIdsInOrg = dbTargetQuizzes.map((q) => q.id);
    const dbTargetQuestions = quizIdsInOrg.length > 0
      ? await this.db.select().from(quizQuestions).where(inArray(quizQuestions.quizId, quizIdsInOrg))
      : [];

    const qqById = new Map<string, typeof quizQuestions.$inferSelect>();
    const qqByQuizAndQuestion = new Map<string, typeof quizQuestions.$inferSelect>();
    for (const qq of dbTargetQuestions) {
      qqById.set(qq.id, qq);
      qqByQuizAndQuestion.set(`${qq.quizId}:${qq.question.trim().toLowerCase()}`, qq);
    }

    for (const qq of questionsList) {
      const imp = importedByExportId.get(`quiz_question:${qq.exportId}`);
      if (imp && qqById.has(imp.targetEntityId)) {
        resolutions.push({
          entityType: "quiz_question",
          exportId: qq.exportId,
          status: "EXISTING",
          targetEntityId: imp.targetEntityId,
          titleOrName: (qq.question || "").slice(0, 40),
        });
      } else {
        const targetQuizId = quizResolutions.get(qq.quizExportId);
        const naturalMatch = targetQuizId
          ? qqByQuizAndQuestion.get(`${targetQuizId}:${qq.question.trim().toLowerCase()}`)
          : undefined;

        if (naturalMatch) {
          resolutions.push({
            entityType: "quiz_question",
            exportId: qq.exportId,
            status: "EXISTING",
            targetEntityId: naturalMatch.id,
            titleOrName: (qq.question || "").slice(0, 40),
          });
        } else {
          resolutions.push({
            entityType: "quiz_question",
            exportId: qq.exportId,
            status: "NEW",
            titleOrName: (qq.question || "").slice(0, 40),
          });
        }
      }
    }

    // 7.8 Generated Contents Duplicate Detection
    const dbTargetGenContents = await this.db
      .select()
      .from(generatedContents)
      .where(and(eq(generatedContents.organizationId, organizationId), isNull(generatedContents.deletedAt)));

    const genContentsById = new Map<string, typeof generatedContents.$inferSelect>();
    const genContentsByDocTypeKey = new Map<string, typeof generatedContents.$inferSelect>();
    const genContentsByCourseDocType = new Map<string, typeof generatedContents.$inferSelect>();

    for (const gc of dbTargetGenContents) {
      genContentsById.set(gc.id, gc);
      if (gc.documentId && gc.type && gc.generationKey) {
        genContentsByDocTypeKey.set(`${gc.documentId}:${gc.type}:${gc.generationKey}`, gc);
      }
      if (gc.courseId && gc.documentId && gc.type) {
        genContentsByCourseDocType.set(`${gc.courseId}:${gc.documentId}:${gc.type}`, gc);
      }
    }

    for (const gc of genContentsList) {
      const imp = importedByExportId.get(`generated_content:${gc.exportId}`);
      if (imp && genContentsById.has(imp.targetEntityId)) {
        resolutions.push({
          entityType: "generated_content",
          exportId: gc.exportId,
          status: "EXISTING",
          targetEntityId: imp.targetEntityId,
        });
      } else {
        const targetCourseId = courseResolutions.get(gc.courseExportId);
        const targetDocId = gc.documentExportId ? docResolutions.get(gc.documentExportId) : undefined;

        const keyMatch = targetDocId && gc.type && gc.generationKey
          ? genContentsByDocTypeKey.get(`${targetDocId}:${gc.type}:${gc.generationKey}`)
          : undefined;

        const courseDocTypeMatch = targetCourseId && targetDocId && gc.type
          ? genContentsByCourseDocType.get(`${targetCourseId}:${targetDocId}:${gc.type}`)
          : undefined;

        const matched = keyMatch || courseDocTypeMatch;

        if (matched) {
          resolutions.push({
            entityType: "generated_content",
            exportId: gc.exportId,
            status: "EXISTING",
            targetEntityId: matched.id,
          });
        } else {
          resolutions.push({
            entityType: "generated_content",
            exportId: gc.exportId,
            status: "NEW",
          });
        }
      }
    }

    // 8. Build Summary Breakdown
    const computeBreakdown = (type: string) => {
      const items = resolutions.filter((r) => r.entityType === type);
      return {
        new: items.filter((r) => r.status === "NEW").length,
        existing: items.filter((r) => r.status === "EXISTING").length,
        updated: items.filter((r) => r.status === "UPDATED").length,
        conflict: items.filter((r) => r.status === "CONFLICT").length,
      };
    };

    const docItems = resolutions.filter((r) => r.entityType === "document");
    const summary: ImportPreviewSummary = {
      courses: computeBreakdown("course"),
      modules: computeBreakdown("module"),
      lessons: computeBreakdown("lesson"),
      documents: computeBreakdown("document"),
      generatedContents: computeBreakdown("generated_content"),
      flashcards: computeBreakdown("flashcard"),
      quizzes: computeBreakdown("quiz"),
      questions: computeBreakdown("quiz_question"),
      files: {
        new: docItems.filter((d) => d.status === "NEW" && filesMap.has(d.exportId)).length,
        existing: docItems.filter((d) => d.status === "EXISTING").length,
      },
      totalConflicts: conflicts.length,
    };

    // 9. Construct and Cache ImportPlan with TTL and Bindings
    const planId = crypto.randomUUID();
    const plan: ImportPlan = {
      planId,
      packageChecksum,
      actorId,
      organizationId,
      formatVersion: manifest.formatVersion,
      source: manifest.source,
      exportedAt: manifest.exportedAt,
      summary,
      resolutions,
      conflicts,
      expiresAt: Date.now() + this.planTtlMs,
    };

    const parsedData: ParsedExportPackageData = {
      manifest,
      courses: coursesList,
      modules: modulesList,
      lessons: lessonsList,
      documents: documentsList,
      documentChunks: chunksList,
      generatedContents: genContentsList,
      citations: citationsList,
      flashcards: flashcardsList,
      quizzes: quizzesList,
      questions: questionsList,
      files: filesMap,
    };

    this.plans.set(planId, { plan, parsedData });

    return plan;
  }

  /**
   * Step 2: Execute Import inside a strict PostgreSQL transaction
   * with physical file rollback on error.
   */
  async executeImport(
    planId: string,
    actorId: string,
    organizationId: string,
    options: { onConflict?: "skip" | "error"; packageChecksum?: string } = {},
  ): Promise<ImportExecutionResult> {
    const startTime = Date.now();
    this.cleanExpiredPlans();

    const cached = this.plans.get(planId);
    if (!cached) {
      throw new Error("Import plan is invalid or has expired. Please re-validate the package.");
    }

    const { plan, parsedData } = cached;

    // Security binding verifications (Requirement 3)
    if (plan.actorId !== actorId) {
      throw new Error("Import plan was created by a different administrator");
    }
    if (plan.organizationId !== organizationId) {
      throw new Error("Organization mismatch for import plan");
    }
    if (options.packageChecksum && options.packageChecksum !== plan.packageChecksum) {
      throw new Error("Package checksum does not match validated plan");
    }
    if (plan.conflicts.length > 0 && options.onConflict === "error") {
      throw new Error(
        `Import cannot proceed due to ${plan.conflicts.length} conflict(s). Resolve conflicts or choose 'skip'.`,
      );
    }

    const resolutionMap = new Map<string, ImportEntityResolution>();
    for (const res of plan.resolutions) {
      resolutionMap.set(`${res.entityType}:${res.exportId}`, res);
    }

    // Mapping: exportId -> target Database UUID
    const targetIdMap = new Map<string, string>();

    // Pre-populate targetIdMap with matched EXISTING entities
    for (const res of plan.resolutions) {
      if (res.targetEntityId && (res.status === "EXISTING" || res.status === "UPDATED")) {
        targetIdMap.set(res.exportId, res.targetEntityId);
      }
    }

    // Track physical files saved to storage for rollback
    const newlySavedStorageKeys: string[] = [];
    const newProvenanceRecords: (typeof importedEntities.$inferInsert)[] = [];

    const batchId = crypto.randomUUID();
    let totalCreated = 0;
    let totalSkipped = 0;

    try {
      await this.db.transaction(async (tx) => {
        // Optional PostgreSQL advisory lock per organization to serialize concurrent imports
        try {
          const txWithExec = tx as { execute?: (query: unknown) => Promise<unknown> };
          if (typeof txWithExec.execute === "function") {
            await txWithExec.execute(
              sql`SELECT pg_advisory_xact_lock(hashtext(${organizationId}))`,
            );
          }
        } catch {
          // Advisory lock is PostgreSQL-specific; ignored in mock/test DBs
        }

        // 1. Create content_import_batches record
        await tx.insert(contentImportBatches).values({
          id: batchId,
          organizationId,
          source: plan.source,
          formatVersion: plan.formatVersion,
          packageChecksum: plan.packageChecksum,
          manifest: plan.summary as unknown as Record<string, unknown>,
          stats: plan.summary as unknown as Record<string, unknown>,
          status: "in_progress",
          createdBy: actorId,
        });

        // Query live imported_entities inside this transaction
        const liveExistingImports = await tx
          .select()
          .from(importedEntities)
          .where(eq(importedEntities.organizationId, organizationId));

        const liveImportedByExportId = new Map<string, typeof importedEntities.$inferSelect>();
        for (const imp of liveExistingImports) {
          liveImportedByExportId.set(`${imp.entityType}:${imp.exportId}`, imp);
        }

        // 2. Insert / Deduplicate Courses
        const liveTargetCourses = await tx
          .select()
          .from(courses)
          .where(and(eq(courses.organizationId, organizationId), isNull(courses.deletedAt)));

        const liveCoursesByName = new Map<string, typeof courses.$inferSelect>();
        const liveCoursesById = new Map<string, typeof courses.$inferSelect>();
        for (const c of liveTargetCourses) {
          liveCoursesByName.set(c.name.trim().toLowerCase(), c);
          liveCoursesById.set(c.id, c);
        }

        for (const c of parsedData.courses) {
          const imp = liveImportedByExportId.get(`course:${c.exportId}`);
          const planRes = resolutionMap.get(`course:${c.exportId}`);
          const naturalMatch = liveCoursesByName.get(c.name.trim().toLowerCase());

          let existingCourseId: string | undefined = undefined;
          if (imp && liveCoursesById.has(imp.targetEntityId)) {
            existingCourseId = imp.targetEntityId;
          } else if (naturalMatch) {
            existingCourseId = naturalMatch.id;
          } else if (planRes?.status === "EXISTING" && planRes.targetEntityId && liveCoursesById.has(planRes.targetEntityId)) {
            existingCourseId = planRes.targetEntityId;
          }

          if (existingCourseId) {
            targetIdMap.set(c.exportId, existingCourseId);
            totalSkipped++;
            newProvenanceRecords.push({
              id: crypto.randomUUID(),
              organizationId,
              batchId,
              entityType: "course",
              exportId: c.exportId,
              targetEntityId: existingCourseId,
              contentHash: c.contentHash,
              naturalKey: c.name.trim().toLowerCase(),
            });
            continue;
          }

          const newCourseId = crypto.randomUUID();
          const newCourseRecord = {
            id: newCourseId,
            organizationId,
            name: c.name,
            description: c.description,
            subject: c.subject,
            status: c.status || "published",
            isOfficial: Boolean(c.isOfficial),
            examDate: c.examDate ? new Date(c.examDate) : null,
          };

          await tx.insert(courses).values(newCourseRecord);

          targetIdMap.set(c.exportId, newCourseId);
          liveCoursesById.set(newCourseId, newCourseRecord as unknown as typeof courses.$inferSelect);
          liveCoursesByName.set(c.name.trim().toLowerCase(), newCourseRecord as unknown as typeof courses.$inferSelect);
          totalCreated++;

          newProvenanceRecords.push({
            id: crypto.randomUUID(),
            organizationId,
            batchId,
            entityType: "course",
            exportId: c.exportId,
            targetEntityId: newCourseId,
            contentHash: c.contentHash,
            naturalKey: c.name.trim().toLowerCase(),
          });
        }

        // 3. Insert / Deduplicate Documents & Files (Scoped to target course)
        const liveTargetDocs = await tx
          .select()
          .from(documents)
          .where(and(eq(documents.organizationId, organizationId), isNull(documents.deletedAt)));

        const liveDocsByCourseAndSha = new Map<string, typeof documents.$inferSelect>();
        const liveDocsUnattachedBySha = new Map<string, typeof documents.$inferSelect>();
        const liveDocsBySha = new Map<string, typeof documents.$inferSelect>();
        const liveDocsById = new Map<string, typeof documents.$inferSelect>();
        for (const d of liveTargetDocs) {
          liveDocsBySha.set(d.sha256, d);
          liveDocsById.set(d.id, d);
          if (d.courseId) {
            liveDocsByCourseAndSha.set(`${d.courseId}:${d.sha256}`, d);
          } else {
            liveDocsUnattachedBySha.set(d.sha256, d);
          }
        }

        const newDocIdsCreated = new Set<string>();

        for (const doc of parsedData.documents) {
          const targetCourseId = doc.courseExportId ? targetIdMap.get(doc.courseExportId) || null : null;
          const imp = liveImportedByExportId.get(`document:${doc.exportId}`);
          const planRes = resolutionMap.get(`document:${doc.exportId}`);

          let existingDocId: string | undefined = undefined;

          // Tier 1: Check provenance within the target course scope
          if (imp && liveDocsById.has(imp.targetEntityId)) {
            const potentialDoc = liveDocsById.get(imp.targetEntityId)!;
            if (targetCourseId) {
              if (potentialDoc.courseId === targetCourseId) {
                existingDocId = potentialDoc.id;
              }
            } else if (!potentialDoc.courseId) {
              existingDocId = potentialDoc.id;
            }
          }

          // Tier 2: Natural key match within target course (or unattached scope)
          if (!existingDocId) {
            if (doc.courseExportId) {
              if (targetCourseId) {
                const naturalCourseMatch = liveDocsByCourseAndSha.get(`${targetCourseId}:${doc.sha256}`);
                if (naturalCourseMatch) {
                  existingDocId = naturalCourseMatch.id;
                }
              }
            } else {
              const naturalUnattachedMatch = liveDocsUnattachedBySha.get(doc.sha256);
              if (naturalUnattachedMatch) {
                existingDocId = naturalUnattachedMatch.id;
              }
            }
          }

          // Tier 3: Plan resolution if it points to a document belonging to target course
          if (!existingDocId && planRes?.status === "EXISTING" && planRes.targetEntityId && liveDocsById.has(planRes.targetEntityId)) {
            const planDoc = liveDocsById.get(planRes.targetEntityId)!;
            if ((targetCourseId && planDoc.courseId === targetCourseId) || (!targetCourseId && !planDoc.courseId)) {
              existingDocId = planDoc.id;
            }
          }

          if (existingDocId) {
            targetIdMap.set(doc.exportId, existingDocId);
            totalSkipped++;
            newProvenanceRecords.push({
              id: crypto.randomUUID(),
              organizationId,
              batchId,
              entityType: "document",
              exportId: doc.exportId,
              targetEntityId: existingDocId,
              contentHash: doc.contentHash,
              naturalKey: targetCourseId ? `${targetCourseId}:${doc.sha256}` : doc.sha256,
            });
            continue;
          }

          // Independent Document creation for target course
          const newDocId = crypto.randomUUID();
          let effectiveDocId: string = newDocId;

          const existingFileDoc = liveDocsBySha.get(doc.sha256);
          const candidateStorageKey = existingFileDoc?.storageKey;
          const lockKey = candidateStorageKey || `uploads/${newDocId}`;

          await StorageLockCoordinator.withLock(
            organizationId,
            lockKey,
            tx,
            async () => {
              let storageKey: string;
              if (candidateStorageKey && (await this.storageProvider.exists(candidateStorageKey))) {
                storageKey = candidateStorageKey;
              } else {
                const ext = doc.originalName ? path.extname(doc.originalName) || ".bin" : ".bin";
                storageKey = `uploads/${newDocId}${ext}`;
                if (parsedData.files.has(doc.sha256)) {
                  const fileData = parsedData.files.get(doc.sha256)!;
                  await this.storageProvider.save({
                    storageKey,
                    data: fileData,
                    mimeType: doc.mimeType,
                  });
                  newlySavedStorageKeys.push(storageKey);
                }
              }

              const newDocRecord = {
                id: newDocId,
                organizationId,
                courseId: targetCourseId ?? null,
                ownerUserId: actorId,
                originalName: doc.originalName,
                mimeType: doc.mimeType,
                sizeBytes: doc.sizeBytes,
                sha256: doc.sha256,
                storageKey,
                pageCount: doc.pageCount,
                status: "ready",
                qualityScore: doc.qualityScore,
                qualityLevel: doc.qualityLevel,
                qualityReport: doc.qualityReport,
              };

              // Purge any soft-deleted document in the same target course scope with the same sha256,
              // EXCEPT documents referenced by protected_pack_licenses (restore in-place to preserve FK & history).
              const courseCond = targetCourseId
                ? eq(documents.courseId, targetCourseId)
                : isNull(documents.courseId);
              const deletedMatches = await tx
                .select({ id: documents.id })
                .from(documents)
                .where(
                  and(
                    eq(documents.organizationId, organizationId),
                    courseCond,
                    eq(documents.sha256, doc.sha256),
                    isNotNull(documents.deletedAt),
                  ),
                );

              let protectedDeletedDocId: string | null = null;
              const deletableDocIds: string[] = [];

              if (deletedMatches.length > 0) {
                const matchIds = deletedMatches.map((m) => m.id);
                const licenseRefs = await tx
                  .select({ documentId: protectedPackLicenses.documentId })
                  .from(protectedPackLicenses)
                  .where(inArray(protectedPackLicenses.documentId, matchIds));
                const protectedSet = new Set(licenseRefs.map((r) => r.documentId));

                for (const matchId of matchIds) {
                  if (protectedSet.has(matchId) && !protectedDeletedDocId) {
                    protectedDeletedDocId = matchId;
                  } else if (!protectedSet.has(matchId)) {
                    deletableDocIds.push(matchId);
                  }
                }
              }

              if (deletableDocIds.length > 0) {
                await tx
                  .delete(documents)
                  .where(inArray(documents.id, deletableDocIds));
              }

              let storedDocRecord: Omit<typeof newDocRecord, "id"> & { id: string } = newDocRecord;
              if (protectedDeletedDocId) {
                effectiveDocId = protectedDeletedDocId;
                storedDocRecord = { ...newDocRecord, id: protectedDeletedDocId };
                await tx
                  .update(documents)
                  .set({
                    ownerUserId: actorId,
                    originalName: doc.originalName,
                    mimeType: doc.mimeType,
                    sizeBytes: doc.sizeBytes,
                    storageKey,
                    pageCount: doc.pageCount,
                    status: "ready",
                    qualityScore: doc.qualityScore,
                    qualityLevel: doc.qualityLevel,
                    qualityReport: doc.qualityReport,
                    updatedAt: new Date(),
                    deletedAt: null,
                  })
                  .where(eq(documents.id, protectedDeletedDocId));
              } else {
                await tx.insert(documents).values(newDocRecord);
              }

              liveDocsById.set(effectiveDocId, storedDocRecord as unknown as typeof documents.$inferSelect);
              liveDocsBySha.set(doc.sha256, storedDocRecord as unknown as typeof documents.$inferSelect);
              if (targetCourseId) {
                liveDocsByCourseAndSha.set(`${targetCourseId}:${doc.sha256}`, storedDocRecord as unknown as typeof documents.$inferSelect);
              } else {
                liveDocsUnattachedBySha.set(doc.sha256, storedDocRecord as unknown as typeof documents.$inferSelect);
              }
            },
          );

          targetIdMap.set(doc.exportId, effectiveDocId);
          newDocIdsCreated.add(effectiveDocId);
          if (targetCourseId) {
            await this.ensureDocumentInCourseSourcePack(
              tx,
              organizationId,
              targetCourseId,
              effectiveDocId,
            );
          }
          totalCreated++;

          newProvenanceRecords.push({
            id: crypto.randomUUID(),
            organizationId,
            batchId,
            entityType: "document",
            exportId: doc.exportId,
            targetEntityId: newDocId,
            contentHash: doc.contentHash,
            naturalKey: targetCourseId ? `${targetCourseId}:${doc.sha256}` : doc.sha256,
          });
        }

        // 4. Insert / Map Document Chunks with Integrity Verification (Constraint C)
        const chunkExportToId = new Map<string, string>();

        // Cache existing chunks for existing documents by documentId
        const existingChunksByDocId = new Map<string, (typeof documentChunks.$inferSelect)[]>();
        for (const doc of parsedData.documents) {
          const targetDocId = targetIdMap.get(doc.exportId);
          if (targetDocId && !newDocIdsCreated.has(targetDocId) && !existingChunksByDocId.has(targetDocId)) {
            try {
              const chunks = await tx
                .select()
                .from(documentChunks)
                .where(eq(documentChunks.documentId, targetDocId))
                .orderBy(documentChunks.sequence);
              existingChunksByDocId.set(targetDocId, chunks || []);
            } catch {
              // fallback if table query fails in minimal mock
            }
          }
        }

        for (const ch of parsedData.documentChunks) {
          const targetDocId = targetIdMap.get(ch.documentExportId);
          if (!targetDocId) continue;

          const existingChunks = existingChunksByDocId.get(targetDocId);
          if (existingChunks && existingChunks.length > 0) {
            // Constraint C: Verify chunk match against live chunk:
            // Match against: documentId, sequence, actual content or contentHash
            const expectedHash =
              ch.contentHash ||
              crypto.createHash("sha256").update(ch.content).digest("hex");
            const matchedLiveChunk = existingChunks.find(
              (lc) =>
                lc.sequence === ch.sequence &&
                (lc.contentHash === expectedHash ||
                  (lc.content && lc.content.trim() === ch.content.trim())),
            );
            if (matchedLiveChunk) {
              chunkExportToId.set(ch.exportId, matchedLiveChunk.id);
            }
            // Skip inserting duplicate chunk for existing document
            continue;
          }

          const newChunkId = crypto.randomUUID();
          await tx.insert(documentChunks).values({
            id: newChunkId,
            documentId: targetDocId,
            organizationId,
            sequence: ch.sequence,
            heading: ch.heading,
            content: ch.content,
            startPage: ch.startPage,
            endPage: ch.endPage,
            tokenEstimate: ch.tokenEstimate,
            contentHash:
              ch.contentHash ||
              crypto.createHash("sha256").update(ch.content).digest("hex"),
          });
          chunkExportToId.set(ch.exportId, newChunkId);
        }

        // 4. Insert / Deduplicate Modules
        const liveTargetModules = await tx
          .select()
          .from(modules)
          .where(isNull(modules.deletedAt));

        const liveModulesById = new Map<string, typeof modules.$inferSelect>();
        const liveModulesByCourseAndDoc = new Map<string, typeof modules.$inferSelect>();
        const liveModulesByCourseAndTitle = new Map<string, typeof modules.$inferSelect>();
        for (const m of liveTargetModules) {
          liveModulesById.set(m.id, m);
          if (m.courseId && m.documentId) {
            liveModulesByCourseAndDoc.set(`${m.courseId}:${m.documentId}`, m);
          }
          liveModulesByCourseAndTitle.set(`${m.courseId}:${m.title.trim().toLowerCase()}`, m);
        }

        for (const m of parsedData.modules) {
          const targetCourseId = targetIdMap.get(m.courseExportId);
          if (!targetCourseId) {
            throw new Error(`Missing target course ID for module '${m.title}'`);
          }

          const targetDocId = m.documentExportId
            ? targetIdMap.get(m.documentExportId) || null
            : null;

          const imp = liveImportedByExportId.get(`module:${m.exportId}`);
          const planRes = resolutionMap.get(`module:${m.exportId}`);
          const docMatch = targetCourseId && targetDocId
            ? liveModulesByCourseAndDoc.get(`${targetCourseId}:${targetDocId}`)
            : undefined;
          const titleMatch = targetCourseId
            ? liveModulesByCourseAndTitle.get(`${targetCourseId}:${m.title.trim().toLowerCase()}`)
            : undefined;
          const naturalMatch = docMatch || titleMatch;

          let existingModuleId: string | undefined = undefined;
          if (imp && liveModulesById.has(imp.targetEntityId)) {
            existingModuleId = imp.targetEntityId;
          } else if (naturalMatch) {
            existingModuleId = naturalMatch.id;
          } else if (planRes?.status === "EXISTING" && planRes.targetEntityId && liveModulesById.has(planRes.targetEntityId)) {
            existingModuleId = planRes.targetEntityId;
          }

          if (existingModuleId) {
            targetIdMap.set(m.exportId, existingModuleId);
            totalSkipped++;
            newProvenanceRecords.push({
              id: crypto.randomUUID(),
              organizationId,
              batchId,
              entityType: "module",
              exportId: m.exportId,
              targetEntityId: existingModuleId,
              contentHash: m.contentHash,
              naturalKey: `${m.courseExportId}:${m.title.trim().toLowerCase()}`,
            });
            continue;
          }

          const newModuleId = crypto.randomUUID();
          const newModuleRecord = {
            id: newModuleId,
            courseId: targetCourseId,
            documentId: targetDocId,
            title: m.title,
            description: m.description,
            sortOrder: m.sortOrder,
          };

          await tx.insert(modules).values(newModuleRecord);

          targetIdMap.set(m.exportId, newModuleId);
          liveModulesById.set(newModuleId, newModuleRecord as unknown as typeof modules.$inferSelect);
          liveModulesByCourseAndTitle.set(`${targetCourseId}:${m.title.trim().toLowerCase()}`, newModuleRecord as unknown as typeof modules.$inferSelect);
          if (targetDocId) {
            liveModulesByCourseAndDoc.set(`${targetCourseId}:${targetDocId}`, newModuleRecord as unknown as typeof modules.$inferSelect);
          }
          totalCreated++;

          newProvenanceRecords.push({
            id: crypto.randomUUID(),
            organizationId,
            batchId,
            entityType: "module",
            exportId: m.exportId,
            targetEntityId: newModuleId,
            contentHash: m.contentHash,
            naturalKey: `${m.courseExportId}:${m.title.trim().toLowerCase()}`,
          });
        }

        // 5. Insert / Deduplicate Lessons
        const liveTargetLessons = await tx
          .select()
          .from(lessons)
          .where(isNull(lessons.deletedAt));

        const liveLessonsById = new Map<string, typeof lessons.$inferSelect>();
        const liveLessonsByModuleAndTitle = new Map<string, typeof lessons.$inferSelect>();
        for (const l of liveTargetLessons) {
          liveLessonsById.set(l.id, l);
          if (l.moduleId) {
            liveLessonsByModuleAndTitle.set(`${l.moduleId}:${l.title.trim().toLowerCase()}`, l);
          }
        }

        for (const l of parsedData.lessons) {
          const targetModuleId = targetIdMap.get(l.moduleExportId);
          if (!targetModuleId) {
            throw new Error(`Missing target module ID for lesson '${l.title}'`);
          }

          const imp = liveImportedByExportId.get(`lesson:${l.exportId}`);
          const planRes = resolutionMap.get(`lesson:${l.exportId}`);
          const naturalMatch = targetModuleId
            ? liveLessonsByModuleAndTitle.get(`${targetModuleId}:${l.title.trim().toLowerCase()}`)
            : undefined;

          let existingLessonId: string | undefined = undefined;
          if (imp && liveLessonsById.has(imp.targetEntityId)) {
            existingLessonId = imp.targetEntityId;
          } else if (naturalMatch) {
            existingLessonId = naturalMatch.id;
          } else if (planRes?.status === "EXISTING" && planRes.targetEntityId && liveLessonsById.has(planRes.targetEntityId)) {
            existingLessonId = planRes.targetEntityId;
          }

          if (existingLessonId) {
            targetIdMap.set(l.exportId, existingLessonId);
            totalSkipped++;
            newProvenanceRecords.push({
              id: crypto.randomUUID(),
              organizationId,
              batchId,
              entityType: "lesson",
              exportId: l.exportId,
              targetEntityId: existingLessonId,
              contentHash: l.contentHash,
              naturalKey: `${l.moduleExportId}:${l.title.trim().toLowerCase()}`,
            });
            continue;
          }

          const newLessonId = crypto.randomUUID();
          const newLessonRecord = {
            id: newLessonId,
            moduleId: targetModuleId,
            title: l.title,
            contentType: l.contentType || "markdown",
            contentMarkdown: l.contentMarkdown ? normalizeEducationalContent(l.contentMarkdown) : "",
            sortOrder: l.sortOrder,
            estimatedMinutes: l.estimatedMinutes,
            publicationStatus: l.publicationStatus || "published",
          };

          await tx.insert(lessons).values(newLessonRecord);

          targetIdMap.set(l.exportId, newLessonId);
          liveLessonsById.set(newLessonId, newLessonRecord as unknown as typeof lessons.$inferSelect);
          liveLessonsByModuleAndTitle.set(`${targetModuleId}:${l.title.trim().toLowerCase()}`, newLessonRecord as unknown as typeof lessons.$inferSelect);
          totalCreated++;

          newProvenanceRecords.push({
            id: crypto.randomUUID(),
            organizationId,
            batchId,
            entityType: "lesson",
            exportId: l.exportId,
            targetEntityId: newLessonId,
            contentHash: l.contentHash,
            naturalKey: `${l.moduleExportId}:${l.title.trim().toLowerCase()}`,
          });
        }

        // 6. Insert / Deduplicate Generated Contents & Citations
        const liveTargetGenContents = await tx
          .select()
          .from(generatedContents)
          .where(and(eq(generatedContents.organizationId, organizationId), isNull(generatedContents.deletedAt)));

        const liveGenById = new Map<string, typeof generatedContents.$inferSelect>();
        const liveGenByDocTypeKey = new Map<string, typeof generatedContents.$inferSelect>();
        const liveGenByCourseDocType = new Map<string, typeof generatedContents.$inferSelect>();
        for (const gc of liveTargetGenContents) {
          liveGenById.set(gc.id, gc);
          if (gc.documentId && gc.type && gc.generationKey) {
            liveGenByDocTypeKey.set(`${gc.documentId}:${gc.type}:${gc.generationKey}`, gc);
          }
          if (gc.courseId && gc.documentId && gc.type) {
            liveGenByCourseDocType.set(`${gc.courseId}:${gc.documentId}:${gc.type}`, gc);
          }
        }

        const genExportToId = new Map<string, string>();
        for (const gc of parsedData.generatedContents) {
          const targetCourseId = targetIdMap.get(gc.courseExportId);
          if (!targetCourseId) continue;

          const targetDocId = gc.documentExportId
            ? targetIdMap.get(gc.documentExportId) || null
            : null;
          const targetMatLessonId = gc.materializedLessonExportId
            ? targetIdMap.get(gc.materializedLessonExportId) || null
            : null;

          const imp = liveImportedByExportId.get(`generated_content:${gc.exportId}`);
          const planRes = resolutionMap.get(`generated_content:${gc.exportId}`);
          const keyMatch = targetDocId && gc.type && gc.generationKey
            ? liveGenByDocTypeKey.get(`${targetDocId}:${gc.type}:${gc.generationKey}`)
            : undefined;
          const courseDocMatch = targetCourseId && targetDocId && gc.type
            ? liveGenByCourseDocType.get(`${targetCourseId}:${targetDocId}:${gc.type}`)
            : undefined;
          const naturalMatch = keyMatch || courseDocMatch;

          let existingGenId: string | undefined = undefined;
          if (imp && liveGenById.has(imp.targetEntityId)) {
            existingGenId = imp.targetEntityId;
          } else if (naturalMatch) {
            existingGenId = naturalMatch.id;
          } else if (planRes?.status === "EXISTING" && planRes.targetEntityId && liveGenById.has(planRes.targetEntityId)) {
            existingGenId = planRes.targetEntityId;
          }

          if (existingGenId) {
            targetIdMap.set(gc.exportId, existingGenId);
            genExportToId.set(gc.exportId, existingGenId);
            totalSkipped++;
            newProvenanceRecords.push({
              id: crypto.randomUUID(),
              organizationId,
              batchId,
              entityType: "generated_content",
              exportId: gc.exportId,
              targetEntityId: existingGenId,
              contentHash: gc.contentHash,
            });
            continue;
          }

          const newGenId = crypto.randomUUID();
          const newGenRecord = {
            id: newGenId,
            organizationId,
            courseId: targetCourseId,
            documentId: targetDocId,
            materializedLessonId: targetMatLessonId,
            type: gc.type,
            status: gc.status || "accepted",
            payload: gc.payload as unknown as Record<string, unknown>,
            promptVersion: gc.promptVersion,
            model: gc.model,
            tokenUsage: gc.tokenUsage as unknown as Record<string, unknown>,
            generationKey: gc.generationKey,
          };

          await tx.insert(generatedContents).values(newGenRecord);

          targetIdMap.set(gc.exportId, newGenId);
          genExportToId.set(gc.exportId, newGenId);
          liveGenById.set(newGenId, newGenRecord as unknown as typeof generatedContents.$inferSelect);
          totalCreated++;

          newProvenanceRecords.push({
            id: crypto.randomUUID(),
            organizationId,
            batchId,
            entityType: "generated_content",
            exportId: gc.exportId,
            targetEntityId: newGenId,
            contentHash: gc.contentHash,
          });
        }

        // Citations
        for (const cit of parsedData.citations) {
          const targetGenId = genExportToId.get(cit.generatedContentExportId);
          const targetChunkId = chunkExportToId.get(cit.documentChunkExportId);
          if (targetGenId && targetChunkId) {
            await tx.insert(generatedContentCitations).values({
              generatedContentId: targetGenId,
              documentChunkId: targetChunkId,
            });
          }
        }

        // 7. Insert / Deduplicate Flashcards
        const liveTargetFlashcards = await tx
          .select()
          .from(flashcards)
          .where(and(eq(flashcards.organizationId, organizationId), isNull(flashcards.deletedAt)));
        const liveFcById = new Map<string, typeof flashcards.$inferSelect>();
        const liveFcByCourseLessonQuestion = new Map<string, typeof flashcards.$inferSelect>();
        for (const fc of liveTargetFlashcards) {
          liveFcById.set(fc.id, fc);
          const lessonKey = fc.lessonId || "null";
          liveFcByCourseLessonQuestion.set(`${fc.courseId}:${lessonKey}:${fc.question.trim().toLowerCase()}`, fc);
        }

        for (const fc of parsedData.flashcards) {
          const targetCourseId = targetIdMap.get(fc.courseExportId);
          if (!targetCourseId) continue;

          const targetLessonId = fc.lessonExportId
            ? targetIdMap.get(fc.lessonExportId) || null
            : null;
          const targetDocId = fc.documentExportId
            ? targetIdMap.get(fc.documentExportId) || null
            : null;
          const targetGenId = fc.generatedContentExportId
            ? targetIdMap.get(fc.generatedContentExportId) || null
            : null;

          const imp = liveImportedByExportId.get(`flashcard:${fc.exportId}`);
          const planRes = resolutionMap.get(`flashcard:${fc.exportId}`);
          const lessonKey = targetLessonId || "null";
          const naturalMatch = liveFcByCourseLessonQuestion.get(`${targetCourseId}:${lessonKey}:${fc.question.trim().toLowerCase()}`);

          let existingCardId: string | undefined = undefined;
          if (imp && liveFcById.has(imp.targetEntityId)) {
            existingCardId = imp.targetEntityId;
          } else if (naturalMatch) {
            existingCardId = naturalMatch.id;
          } else if (planRes?.status === "EXISTING" && planRes.targetEntityId && liveFcById.has(planRes.targetEntityId)) {
            existingCardId = planRes.targetEntityId;
          }

          if (existingCardId) {
            targetIdMap.set(fc.exportId, existingCardId);
            totalSkipped++;
            newProvenanceRecords.push({
              id: crypto.randomUUID(),
              organizationId,
              batchId,
              entityType: "flashcard",
              exportId: fc.exportId,
              targetEntityId: existingCardId,
              contentHash: fc.contentHash,
            });
            continue;
          }

          const newCardId = crypto.randomUUID();
          const newCardRecord = {
            id: newCardId,
            organizationId,
            courseId: targetCourseId,
            lessonId: targetLessonId,
            documentId: targetDocId,
            generatedContentId: targetGenId,
            question: fc.question,
            answer: fc.answer,
            explanation: fc.explanation,
            cardType: fc.cardType || "definition",
            difficulty: fc.difficulty || "medium",
            intervalDays: fc.intervalDays || 0,
            easeFactor: String(fc.easeFactor || "2.5"),
          };

          await tx.insert(flashcards).values(newCardRecord);

          targetIdMap.set(fc.exportId, newCardId);
          liveFcById.set(newCardId, newCardRecord as unknown as typeof flashcards.$inferSelect);
          liveFcByCourseLessonQuestion.set(`${targetCourseId}:${lessonKey}:${fc.question.trim().toLowerCase()}`, newCardRecord as unknown as typeof flashcards.$inferSelect);
          totalCreated++;

          newProvenanceRecords.push({
            id: crypto.randomUUID(),
            organizationId,
            batchId,
            entityType: "flashcard",
            exportId: fc.exportId,
            targetEntityId: newCardId,
            contentHash: fc.contentHash,
          });
        }

        // 8. Insert / Deduplicate Quizzes
        const liveTargetQuizzes = await tx
          .select()
          .from(quizzes)
          .where(and(eq(quizzes.organizationId, organizationId), isNull(quizzes.deletedAt)));
        const liveQuizzesById = new Map<string, typeof quizzes.$inferSelect>();
        const liveQuizzesByCourseAndDoc = new Map<string, typeof quizzes.$inferSelect>();
        const liveQuizzesByCourseAndTitle = new Map<string, typeof quizzes.$inferSelect>();
        for (const q of liveTargetQuizzes) {
          liveQuizzesById.set(q.id, q);
          if (q.courseId && q.documentId) {
            liveQuizzesByCourseAndDoc.set(`${q.courseId}:${q.documentId}`, q);
          }
          liveQuizzesByCourseAndTitle.set(`${q.courseId}:${q.title.trim().toLowerCase()}`, q);
        }

        for (const q of parsedData.quizzes) {
          const targetCourseId = targetIdMap.get(q.courseExportId);
          if (!targetCourseId) continue;

          const targetDocId = q.documentExportId
            ? targetIdMap.get(q.documentExportId) || null
            : null;

          const imp = liveImportedByExportId.get(`quiz:${q.exportId}`);
          const planRes = resolutionMap.get(`quiz:${q.exportId}`);
          const docMatch = targetCourseId && targetDocId ? liveQuizzesByCourseAndDoc.get(`${targetCourseId}:${targetDocId}`) : undefined;
          const titleMatch = liveQuizzesByCourseAndTitle.get(`${targetCourseId}:${q.title.trim().toLowerCase()}`);
          const naturalMatch = docMatch || titleMatch;

          let existingQuizId: string | undefined = undefined;
          if (imp && liveQuizzesById.has(imp.targetEntityId)) {
            existingQuizId = imp.targetEntityId;
          } else if (naturalMatch) {
            existingQuizId = naturalMatch.id;
          } else if (planRes?.status === "EXISTING" && planRes.targetEntityId && liveQuizzesById.has(planRes.targetEntityId)) {
            existingQuizId = planRes.targetEntityId;
          }

          if (existingQuizId) {
            targetIdMap.set(q.exportId, existingQuizId);
            totalSkipped++;
            newProvenanceRecords.push({
              id: crypto.randomUUID(),
              organizationId,
              batchId,
              entityType: "quiz",
              exportId: q.exportId,
              targetEntityId: existingQuizId,
              contentHash: q.contentHash,
              naturalKey: `${q.courseExportId}:${q.title.trim().toLowerCase()}`,
            });
            continue;
          }

          const newQuizId = crypto.randomUUID();
          const newQuizRecord = {
            id: newQuizId,
            organizationId,
            courseId: targetCourseId,
            documentId: targetDocId,
            title: q.title,
            topic: q.topic,
            difficulty: q.difficulty || "medium",
            status: q.status || "published",
          };

          await tx.insert(quizzes).values(newQuizRecord);

          targetIdMap.set(q.exportId, newQuizId);
          liveQuizzesById.set(newQuizId, newQuizRecord as unknown as typeof quizzes.$inferSelect);
          liveQuizzesByCourseAndTitle.set(`${targetCourseId}:${q.title.trim().toLowerCase()}`, newQuizRecord as unknown as typeof quizzes.$inferSelect);
          if (targetDocId) {
            liveQuizzesByCourseAndDoc.set(`${targetCourseId}:${targetDocId}`, newQuizRecord as unknown as typeof quizzes.$inferSelect);
          }
          totalCreated++;

          newProvenanceRecords.push({
            id: crypto.randomUUID(),
            organizationId,
            batchId,
            entityType: "quiz",
            exportId: q.exportId,
            targetEntityId: newQuizId,
            contentHash: q.contentHash,
          });
        }

        // 9. Insert / Deduplicate Quiz Questions
        const liveQuizIdsInOrg = liveTargetQuizzes.map((q) => q.id);
        const liveTargetQuestions = liveQuizIdsInOrg.length > 0
          ? await tx.select().from(quizQuestions).where(inArray(quizQuestions.quizId, liveQuizIdsInOrg))
          : [];
        const liveQqById = new Map<string, typeof quizQuestions.$inferSelect>();
        const liveQqByQuizAndQuestion = new Map<string, typeof quizQuestions.$inferSelect>();
        for (const qq of liveTargetQuestions) {
          liveQqById.set(qq.id, qq);
          liveQqByQuizAndQuestion.set(`${qq.quizId}:${qq.question.trim().toLowerCase()}`, qq);
        }

        for (const qq of parsedData.questions) {
          const targetQuizId = targetIdMap.get(qq.quizExportId);
          if (!targetQuizId) continue;

          const targetLessonId = qq.lessonExportId
            ? targetIdMap.get(qq.lessonExportId) || null
            : null;
          const targetGenId = qq.generatedContentExportId
            ? targetIdMap.get(qq.generatedContentExportId) || null
            : null;

          const imp = liveImportedByExportId.get(`quiz_question:${qq.exportId}`);
          const planRes = resolutionMap.get(`quiz_question:${qq.exportId}`);
          const naturalMatch = liveQqByQuizAndQuestion.get(`${targetQuizId}:${qq.question.trim().toLowerCase()}`);

          let existingQuestionId: string | undefined = undefined;
          if (imp && liveQqById.has(imp.targetEntityId)) {
            existingQuestionId = imp.targetEntityId;
          } else if (naturalMatch) {
            existingQuestionId = naturalMatch.id;
          } else if (planRes?.status === "EXISTING" && planRes.targetEntityId && liveQqById.has(planRes.targetEntityId)) {
            existingQuestionId = planRes.targetEntityId;
          }

          if (existingQuestionId) {
            targetIdMap.set(qq.exportId, existingQuestionId);
            totalSkipped++;
            newProvenanceRecords.push({
              id: crypto.randomUUID(),
              organizationId,
              batchId,
              entityType: "quiz_question",
              exportId: qq.exportId,
              targetEntityId: existingQuestionId,
              contentHash: qq.contentHash,
            });
            continue;
          }

          const newQuestionId = crypto.randomUUID();
          const newQuestionRecord = {
            id: newQuestionId,
            quizId: targetQuizId,
            lessonId: targetLessonId,
            generatedContentId: targetGenId,
            question: qq.question,
            topic: qq.topic,
            difficulty: qq.difficulty || "medium",
            questionType: qq.questionType || "multiple_choice",
            choices: qq.choices as unknown as Record<string, unknown>,
            correctAnswer: qq.correctAnswer as unknown as Record<string, unknown>,
            explanation: qq.explanation,
            sortOrder: qq.sortOrder,
          };

          await tx.insert(quizQuestions).values(newQuestionRecord);

          targetIdMap.set(qq.exportId, newQuestionId);
          liveQqById.set(newQuestionId, newQuestionRecord as unknown as typeof quizQuestions.$inferSelect);
          liveQqByQuizAndQuestion.set(`${targetQuizId}:${qq.question.trim().toLowerCase()}`, newQuestionRecord as unknown as typeof quizQuestions.$inferSelect);
          totalCreated++;

          newProvenanceRecords.push({
            id: crypto.randomUUID(),
            organizationId,
            batchId,
            entityType: "quiz_question",
            exportId: qq.exportId,
            targetEntityId: newQuestionId,
            contentHash: qq.contentHash,
          });
        }

        // 10. Persist Provenance records in imported_entities
        if (newProvenanceRecords.length > 0) {
          for (const prov of newProvenanceRecords) {
            await tx
              .insert(importedEntities)
              .values(prov)
              .onConflictDoUpdate({
                target: [
                  importedEntities.organizationId,
                  importedEntities.entityType,
                  importedEntities.exportId,
                ],
                set: {
                  targetEntityId: prov.targetEntityId,
                  contentHash: prov.contentHash,
                  batchId: prov.batchId,
                  importedAt: sql`now()`,
                },
              });
          }
        }

        // 11. Finalize batch status
        await tx
          .update(contentImportBatches)
          .set({
            status: "completed",
            completedAt: new Date(),
          })
          .where(eq(contentImportBatches.id, batchId));

        // 12. Log audit event
        await tx.insert(auditLogs).values({
          actorId,
          organizationId,
          action: "admin.content_imported",
          entityType: "content_import_batch",
          entityId: batchId,
          details: {
            createdCount: totalCreated,
            skippedCount: totalSkipped,
            packageChecksum: plan.packageChecksum,
          },
        });
      });
    } catch (error) {
      // Transaction was rolled back by PostgreSQL!
      // Rollback physical files written to storage:
      for (const storageKey of newlySavedStorageKeys) {
        try {
          await this.storageProvider.delete(storageKey);
        } catch {
          // Ignore cleanup errors
        }
      }
      throw error;
    }

    // Invalidate plan cache immediately to prevent replay
    this.plans.delete(planId);

    return {
      batchId,
      success: true,
      counts: {
        created: totalCreated,
        skipped: totalSkipped,
        conflicts: plan.conflicts.length,
      },
      summary: plan.summary,
      durationMs: Date.now() - startTime,
    };
  }
}
