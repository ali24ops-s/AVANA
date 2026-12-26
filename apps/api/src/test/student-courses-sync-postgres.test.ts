/**
 * Real PostgreSQL integration tests for student course visibility,
 * syncMyCourses preservation of hidden/legacy memberships, and
 * GenerationRecoveryService preservation of published courses.
 *
 * Strictly guarded by pg-test-guard.ts (requires isolated TEST_DATABASE_URL
 * pointing at avana_exam_test as avana_exam_test_user).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, and, inArray } from "drizzle-orm";
import { createDbClient } from "@avana/database/client";
import {
  auditLogs,
  courses,
  courseMemberships,
  documents,
  generatedContents,
  organizationMemberships,
  organizations,
  products,
  users,
} from "@avana/database/schema";
import {
  asCourseId,
  asOrganizationId,
  asUserId,
  DomainError,
  type Actor,
  type CourseId,
  type OrganizationId,
  type UserId,
} from "@avana/domain";
import { DrizzleCourseStore } from "../modules/courses/drizzle-stores.js";
import { CourseService } from "../modules/courses/course-service.js";
import { DrizzleOrganizationStore } from "../modules/organizations/drizzle-stores.js";
import { DrizzleDocumentStore } from "../modules/learning/drizzle-stores.js";
import { DrizzleGeneratedContentStore } from "../modules/generation/drizzle-stores.js";
import { GenerationRecoveryService } from "../modules/generation/generation-recovery-service.js";
import { resolveSafePostgresTestUrl } from "./pg-test-guard.js";

const hasTestDb = Boolean(process.env.TEST_DATABASE_URL?.trim());

describe.skipIf(!hasTestDb)(
  "Real PostgreSQL: Student Course Sync & Recovery Invariants",
  () => {
    let client: ReturnType<typeof createDbClient>;
    let courseStore: DrizzleCourseStore;
    let orgStore: DrizzleOrganizationStore;
    let courseService: CourseService;
    let recoveryService: GenerationRecoveryService;

    const systemOrgId = randomUUID() as OrganizationId;
    const studentOrgId = randomUUID() as OrganizationId;
    const foreignOrgId = randomUUID() as OrganizationId;
    const studentUserId = randomUUID() as UserId;
    const foreignUserId = randomUUID() as UserId;

    const reviewEnrolledCourseId = randomUUID() as CourseId;
    const reviewNotEnrolledCourseId = randomUUID() as CourseId;
    const publishedCourse1Id = randomUUID() as CourseId;
    const publishedCourse2Id = randomUUID() as CourseId;
    const foreignPrivateCourseId = randomUUID() as CourseId;
    const generatingPublishedCourseId = randomUUID() as CourseId;
    const generatingDraftCourseId = randomUUID() as CourseId;
    const activeProductId = randomUUID();
    const draftDocId = randomUUID();
    const draftContentId = randomUUID();

    const studentActor: Actor = {
      userId: asUserId(studentUserId),
      role: "student",
      globalRole: null,
    };

    const legacyExamDate = new Date("2027-02-15T00:00:00.000Z");

    beforeAll(async () => {
      const dbUrl = resolveSafePostgresTestUrl();
      client = createDbClient(dbUrl);

      const suffix = Date.now();
      await client.db.insert(organizations).values([
        { id: systemOrgId, name: "AVANA Official Test", slug: `sys-sync-${suffix}` },
        { id: studentOrgId, name: "Student Org Test", slug: `stu-sync-${suffix}` },
        { id: foreignOrgId, name: "Foreign Org Test", slug: `for-sync-${suffix}` },
      ]);

      await client.db.insert(users).values([
        { id: studentUserId, email: `stu-sync-${suffix}@avana.test`, name: "Student" },
        { id: foreignUserId, email: `for-sync-${suffix}@avana.test`, name: "Foreign Owner" },
      ]);

      await client.db.insert(organizationMemberships).values([
        {
          id: randomUUID(),
          organizationId: studentOrgId,
          userId: studentUserId,
          role: "student",
        },
        {
          id: randomUUID(),
          organizationId: foreignOrgId,
          userId: foreignUserId,
          role: "organization_admin",
        },
      ]);

      await client.db.insert(courses).values([
        {
          id: reviewEnrolledCourseId,
          organizationId: systemOrgId,
          name: "فارماکولوژی ۲",
          slug: `pharma-2-review-${suffix}`,
          subject: "داروسازی",
          status: "review",
          isOfficial: true,
        },
        {
          id: reviewNotEnrolledCourseId,
          organizationId: systemOrgId,
          name: "شیمی دارویی",
          slug: `med-chem-review-${suffix}`,
          subject: "داروسازی",
          status: "review",
          isOfficial: true,
        },
        {
          id: publishedCourse1Id,
          organizationId: systemOrgId,
          name: "فارماکولوژی ۱",
          slug: `pharma-1-pub-${suffix}`,
          subject: "داروسازی",
          status: "published",
          isOfficial: true,
        },
        {
          id: publishedCourse2Id,
          organizationId: systemOrgId,
          name: "فارماکولوژی ۳",
          slug: `pharma-3-pub-${suffix}`,
          subject: "داروسازی",
          status: "published",
          isOfficial: true,
        },
        {
          id: foreignPrivateCourseId,
          organizationId: foreignOrgId,
          name: "دوره خصوصی سازمان دیگر",
          slug: `foreign-priv-${suffix}`,
          subject: "پزشکی",
          status: "draft",
          isOfficial: false,
        },
        {
          id: generatingPublishedCourseId,
          organizationId: systemOrgId,
          name: "دوره منتشرشده در حال تولید",
          slug: `gen-pub-${suffix}`,
          subject: "داروسازی",
          status: "generating",
          isOfficial: true,
        },
        {
          id: generatingDraftCourseId,
          organizationId: systemOrgId,
          name: "دوره پیش‌نویس در حال تولید",
          slug: `gen-draft-${suffix}`,
          subject: "داروسازی",
          status: "generating",
          isOfficial: true,
        },
      ]);

      // Legacy membership in official 'review' course with an exam schedule
      await client.db.insert(courseMemberships).values({
        courseId: reviewEnrolledCourseId,
        userId: studentUserId,
        role: "student",
        examDate: legacyExamDate,
      });

      // Active catalog product marks generatingPublishedCourseId as previously published
      await client.db.insert(products).values({
        id: activeProductId,
        code: `course_${generatingPublishedCourseId}`,
        title: "دوره منتشرشده تست",
        type: "course",
        targetType: "course",
        targetId: generatingPublishedCourseId,
        price: 100000,
        currency: "IRR",
        active: true,
      });

      // Existing draft content on generatingDraftCourseId -> should recover to 'review'
      await client.db.insert(documents).values({
        id: draftDocId,
        organizationId: systemOrgId,
        courseId: generatingDraftCourseId,
        ownerUserId: foreignUserId,
        originalName: "draft-source.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1024,
        sha256: "0".repeat(64),
        storageKey: `test/${draftDocId}.pdf`,
        status: "generating",
      });
      await client.db.insert(generatedContents).values({
        id: draftContentId,
        organizationId: systemOrgId,
        documentId: draftDocId,
        courseId: generatingDraftCourseId,
        type: "lesson",
        status: "draft",
        payload: { kind: "lesson", title: "درس تست", sessions: [] },
        promptVersion: "v1",
        model: "test",
      });

      courseStore = new DrizzleCourseStore(client.db);
      orgStore = new DrizzleOrganizationStore(client.db);
      courseService = new CourseService(
        courseStore,
        undefined,
        undefined,
        undefined,
        systemOrgId,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        orgStore,
      );

      recoveryService = new GenerationRecoveryService(
        client.db,
        courseStore,
        new DrizzleDocumentStore(client.db),
        new DrizzleGeneratedContentStore(client.db),
      );
    });

    afterAll(async () => {
      if (!client) return;
      const allCourseIds = [
        reviewEnrolledCourseId,
        reviewNotEnrolledCourseId,
        publishedCourse1Id,
        publishedCourse2Id,
        foreignPrivateCourseId,
        generatingPublishedCourseId,
        generatingDraftCourseId,
      ];
      await client.db
        .delete(auditLogs)
        .where(inArray(auditLogs.entityId, allCourseIds));
      await client.db.delete(generatedContents).where(eq(generatedContents.id, draftContentId));
      await client.db.delete(documents).where(eq(documents.id, draftDocId));
      await client.db.delete(products).where(eq(products.id, activeProductId));
      await client.db
        .delete(courseMemberships)
        .where(inArray(courseMemberships.courseId, allCourseIds));
      await client.db.delete(courses).where(inArray(courses.id, allCourseIds));
      await client.db
        .delete(organizationMemberships)
        .where(inArray(organizationMemberships.organizationId, [systemOrgId, studentOrgId, foreignOrgId]));
      await client.db.delete(users).where(inArray(users.id, [studentUserId, foreignUserId]));
      await client.db
        .delete(organizations)
        .where(inArray(organizations.id, [systemOrgId, studentOrgId, foreignOrgId]));
      if (typeof client.close === "function") {
        await client.close();
      }
    });

    it("hides official review course from listUserCourses & listMyCourses", async () => {
      const storeCourses = await courseStore.listUserCourses(
        studentUserId,
        studentOrgId,
        systemOrgId,
      );
      expect(storeCourses.map((c) => c.id)).not.toContain(reviewEnrolledCourseId);

      const myCourses = await courseService.listMyCourses(studentActor, studentOrgId);
      expect(myCourses.map((c) => c.id)).not.toContain(reviewEnrolledCourseId);
    });

    it("adds multiple valid courses while preserving legacy review membership and examDate", async () => {
      const synced = await courseService.syncMyCourses(studentActor, studentOrgId, [
        publishedCourse1Id,
        publishedCourse2Id,
      ]);

      expect(synced.map((c) => c.id).sort()).toEqual(
        [publishedCourse1Id, publishedCourse2Id].sort(),
      );

      // Verify all three memberships exist in real PostgreSQL and legacy examDate is intact
      const rows = await client.db
        .select({
          courseId: courseMemberships.courseId,
          examDate: courseMemberships.examDate,
        })
        .from(courseMemberships)
        .where(eq(courseMemberships.userId, studentUserId));

      const ids = rows.map((r) => r.courseId).sort();
      expect(ids).toEqual(
        [reviewEnrolledCourseId, publishedCourse1Id, publishedCourse2Id].sort(),
      );

      const legacyRow = rows.find((r) => r.courseId === reviewEnrolledCourseId);
      expect(legacyRow?.examDate?.toISOString()).toBe(legacyExamDate.toISOString());
    });

    it("blocks direct enrollment in un-enrolled official review course and foreign org course", async () => {
      await expect(
        courseService.addMyCourse(studentActor, studentOrgId, reviewNotEnrolledCourseId),
      ).rejects.toThrow(DomainError);

      await expect(
        courseService.syncMyCourses(studentActor, studentOrgId, [
          publishedCourse1Id,
          reviewNotEnrolledCourseId,
        ]),
      ).rejects.toThrow(DomainError);

      await expect(
        courseService.addMyCourse(studentActor, studentOrgId, foreignPrivateCourseId),
      ).rejects.toThrow(DomainError);

      const enrolledUnauth = await client.db
        .select({ courseId: courseMemberships.courseId })
        .from(courseMemberships)
        .where(
          and(
            eq(courseMemberships.userId, studentUserId),
            eq(courseMemberships.courseId, reviewNotEnrolledCourseId),
          ),
        );
      expect(enrolledUnauth).toHaveLength(0);
    });

    it("reconciles generating course with active product back to published and draft course to review", async () => {
      const pubRes = await recoveryService.reconcileStaleCourse(
        asCourseId(generatingPublishedCourseId),
        { actorId: foreignUserId, organizationId: asOrganizationId(systemOrgId) },
      );
      expect(pubRes.recovered).toBe(true);
      expect(pubRes.newStatus).toBe("published");

      const [pubRow] = await client.db
        .select({ status: courses.status })
        .from(courses)
        .where(eq(courses.id, generatingPublishedCourseId));
      expect(pubRow?.status).toBe("published");

      const draftRes = await recoveryService.reconcileStaleCourse(
        asCourseId(generatingDraftCourseId),
        { actorId: foreignUserId, organizationId: asOrganizationId(systemOrgId) },
      );
      expect(draftRes.recovered).toBe(true);
      expect(draftRes.newStatus).toBe("review");

      const [draftRow] = await client.db
        .select({ status: courses.status })
        .from(courses)
        .where(eq(courses.id, generatingDraftCourseId));
      expect(draftRow?.status).toBe("review");
    });
  },
);
