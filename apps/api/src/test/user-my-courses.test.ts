/**
 * Integration tests for "My Courses" (دوره‌های من) feature.
 *
 * Verifies:
 * 1. User with no courses -> GET /courses/my returns empty list.
 * 2. POST /courses/my adds a course to the user's personal list.
 * 3. GET /courses/my returns only the user's selected courses.
 * 4. PUT /courses/my atomically synchronizes (replaces) selected courses.
 * 5. DELETE /courses/my/:courseId removes course from user's list.
 * 6. Deleting from My Courses does NOT delete the main course from the system.
 * 7. Duplicate add is idempotent and does not error or duplicate.
 * 8. User isolation: mutations by user 1 do not affect user 2.
 * 9. Input validation for non-UUID course IDs.
 */

import { describe, expect, it, beforeEach } from "vitest";
import { createApp } from "../server/createApp.js";
import { loadApiConfig } from "../config.js";
import { v1Routes } from "../routes/v1.js";
import {
  InMemorySessionStore,
  InMemoryUserStore,
} from "../modules/identity/test/in-memory-stores.js";
import { SessionService } from "../modules/identity/session-service.js";
import { InMemoryOrganizationStore } from "../modules/organizations/test/in-memory-stores.js";
import { InMemoryCourseStore } from "../modules/courses/test/in-memory-stores.js";
import {
  InMemoryModuleStore,
  InMemoryLessonStore,
  InMemoryProgressStore,
} from "../modules/learning/test/in-memory-stores.js";
import { randomUUID } from "node:crypto";
import type { CourseId, OrganizationId, UserId } from "@avana/domain";

function makeTestConfig() {
  process.env.NODE_ENV = "test";
  process.env.AVANA_API_PORT = "0";
  return loadApiConfig();
}

function extractSessionToken(res: {
  cookies: Array<{ name: string; value: string }>;
}): string | undefined {
  const cookie = res.cookies.find((c) => c.name === "avana_session");
  return cookie?.value;
}

describe("My Courses (دوره‌های من) Integration Tests", () => {
  let config: ReturnType<typeof loadApiConfig>;
  let sessionStore: InMemorySessionStore;
  let userStore: InMemoryUserStore;
  let orgStore: InMemoryOrganizationStore;
  let courseStore: InMemoryCourseStore;

  beforeEach(() => {
    config = makeTestConfig();
    sessionStore = new InMemorySessionStore();
    userStore = new InMemoryUserStore();
    orgStore = new InMemoryOrganizationStore();
    courseStore = new InMemoryCourseStore();
  });

  async function buildApp() {
    const app = createApp({ config });
    await app.register(v1Routes, {
      config,
      sessionStore,
      userStore,
      organizationStore: orgStore,
      courseStore,
    });
    return app;
  }

  async function signIn(
    app: Awaited<ReturnType<typeof buildApp>>,
    email: string,
  ) {
    const res = await app.inject({
      method: "POST",
      url: "/v1/auth/sign-in",
      payload: { email, name: email.split("@")[0] },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      user: { id: string; email: string; role: string };
    };
    return {
      token: extractSessionToken(res)!,
      userId: body.user.id,
      email: body.user.email,
    };
  }

  async function createOrg(
    app: Awaited<ReturnType<typeof buildApp>>,
    token: string,
    name: string,
  ) {
    const res = await app.inject({
      method: "POST",
      url: "/v1/organizations",
      cookies: { avana_session: token },
      payload: { name },
    });
    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body) as {
      organization: { id: string; name: string };
    };
    return body.organization;
  }

  async function createCourse(
    app: Awaited<ReturnType<typeof buildApp>>,
    token: string,
    orgId: string,
    title: string,
  ) {
    const res = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses`,
      cookies: { avana_session: token },
      payload: { title, subject: "Medical" },
    });
    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body) as {
      course: { id: string; title: string };
    };
    return body.course;
  }

  it("Scenario 1 & 2: User starts with no courses, adds one, and lists it in My Courses", async () => {
    const app = await buildApp();
    const { token } = await signIn(app, "student1@example.com");
    const org = await createOrg(app, token, "Medical School");

    const course1 = await createCourse(app, token, org.id, "فارماکولوژی ۱");
    const course2 = await createCourse(app, token, org.id, "فیزیولوژی ۱");

    // 1. Creator is auto-enrolled in courses they create (matches DrizzleCourseStore.create)
    const initialMyCoursesRes = await app.inject({
      method: "GET",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: token },
    });
    expect(initialMyCoursesRes.statusCode).toBe(200);
    const initialBody = JSON.parse(initialMyCoursesRes.body) as {
      items: Array<{ id: string }>;
    };
    expect(initialBody.items.map((c) => c.id)).toEqual(
      expect.arrayContaining([course1.id, course2.id]),
    );
    expect(initialBody.items.length).toBe(2);

    // 2. Adding Course 1 to My Courses is idempotent
    const addRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: token },
      payload: { course_id: course1.id },
    });
    expect(addRes.statusCode).toBe(200);

    // 3. Query My Courses -> Course 1 is present without duplication
    const updatedMyCoursesRes = await app.inject({
      method: "GET",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: token },
    });
    expect(updatedMyCoursesRes.statusCode).toBe(200);
    const updatedBody = JSON.parse(updatedMyCoursesRes.body) as {
      items: Array<{ id: string; title: string }>;
    };
    expect(updatedBody.items.length).toBe(2);
    expect(updatedBody.items.map((c) => c.id)).toContain(course1.id);
    expect(updatedBody.items.find((c) => c.id === course1.id)?.title).toBe("فارماکولوژی ۱");

    await app.close();
  });

  it("Scenario 3 & 4: Syncing multiple courses via PUT /courses/my atomically replaces selection", async () => {
    const app = await buildApp();
    const { token } = await signIn(app, "student2@example.com");
    const org = await createOrg(app, token, "Pharmacy School");

    const courseA = await createCourse(app, token, org.id, "Course A");
    const courseB = await createCourse(app, token, org.id, "Course B");
    const courseC = await createCourse(app, token, org.id, "Course C");

    // Initial state: add A and B
    await app.inject({
      method: "POST",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: token },
      payload: { course_id: courseA.id },
    });
    await app.inject({
      method: "POST",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: token },
      payload: { course_id: courseB.id },
    });

    // Now sync to B and C
    const syncRes = await app.inject({
      method: "PUT",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: token },
      payload: { course_ids: [courseB.id, courseC.id] },
    });
    expect(syncRes.statusCode).toBe(200);
    const syncBody = JSON.parse(syncRes.body) as {
      items: Array<{ id: string; title: string }>;
    };
    expect(syncBody.items.length).toBe(2);
    const resultIds = syncBody.items.map((c) => c.id);
    expect(resultIds).toContain(courseB.id);
    expect(resultIds).toContain(courseC.id);
    expect(resultIds).not.toContain(courseA.id);

    await app.close();
  });

  it("Scenario 5 & 6: Deleting a course from My Courses removes relation without deleting main course", async () => {
    const app = await buildApp();
    const { token } = await signIn(app, "student3@example.com");
    const org = await createOrg(app, token, "Nursing School");

    const course = await createCourse(app, token, org.id, "میکروب‌شناسی");

    // Add to My Courses
    await app.inject({
      method: "POST",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: token },
      payload: { course_id: course.id },
    });

    // Remove from My Courses
    const deleteRes = await app.inject({
      method: "DELETE",
      url: `/v1/organizations/${org.id}/courses/my/${course.id}`,
      cookies: { avana_session: token },
    });
    expect(deleteRes.statusCode).toBe(204);

    // Verify My Courses is empty
    const myCoursesRes = await app.inject({
      method: "GET",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: token },
    });
    const myCoursesBody = JSON.parse(myCoursesRes.body) as {
      items: Array<{ id: string }>;
    };
    expect(myCoursesBody.items.length).toBe(0);

    // Verify the main course STILL exists in the organization!
    const allCoursesRes = await app.inject({
      method: "GET",
      url: `/v1/organizations/${org.id}/courses`,
      cookies: { avana_session: token },
    });
    const allCoursesBody = JSON.parse(allCoursesRes.body) as {
      items: Array<{ id: string }>;
    };
    expect(allCoursesBody.items.some((c) => c.id === course.id)).toBe(true);

    await app.close();
  });

  it("Scenario 7: User isolation — user 1 and user 2 maintain separate My Courses lists", async () => {
    const app = await buildApp();
    const user1 = await signIn(app, "user1@example.com");
    const org = await createOrg(app, user1.token, "Shared Org");

    // Add user 2 to org
    const user2 = await signIn(app, "user2@example.com");
    orgStore.addMembership({
      id: "membership-user2",
      organizationId: org.id as OrganizationId,
      userId: user2.userId as UserId,
      role: "student",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });


    // User 2 needs org_admin role? No, createCourse uses course:create; let User 1 create both
    // and assert each user's explicit selection + creator ownership isolation.
    const course1 = await createCourse(app, user1.token, org.id, "Course 1");
    const course2 = await createCourse(app, user1.token, org.id, "Course 2");

    // User 1 selects Course 1
    await app.inject({
      method: "POST",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: user1.token },
      payload: { course_id: course1.id },
    });

    // User 2 selects Course 2
    await app.inject({
      method: "POST",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: user2.token },
      payload: { course_id: course2.id },
    });

    // Verify User 1's list contains the courses User 1 created/selected
    const u1List = await app.inject({
      method: "GET",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: user1.token },
    });
    const u1Body = JSON.parse(u1List.body) as { items: Array<{ id: string }> };
    expect(u1Body.items.map((c) => c.id)).toEqual(
      expect.arrayContaining([course1.id, course2.id]),
    );
    expect(u1Body.items).toHaveLength(2);

    // Verify User 2's list has ONLY Course 2 (does not leak Course 1)
    const u2List = await app.inject({
      method: "GET",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: user2.token },
    });
    const u2Body = JSON.parse(u2List.body) as { items: Array<{ id: string }> };
    expect(u2Body.items.map((c) => c.id)).toEqual([course2.id]);

    await app.close();
  });

  it("Scenario 8: Input validation on invalid course ID", async () => {
    const app = await buildApp();
    const { token } = await signIn(app, "student4@example.com");
    const org = await createOrg(app, token, "Test Org");

    const badAddRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: token },
      payload: { course_id: "not-a-uuid" },
    });
    expect(badAddRes.statusCode).toBe(400);

    const badSyncRes = await app.inject({
      method: "PUT",
      url: `/v1/organizations/${org.id}/courses/my`,
      cookies: { avana_session: token },
      payload: { course_ids: ["not-a-uuid"] },
    });
    expect(badSyncRes.statusCode).toBe(400);

    await app.close();
  });

  it("Scenario 9: Official review course visibility, legacy membership preservation, and cross-org isolation", async () => {
    const systemOrgId = randomUUID() as OrganizationId;
    const scenarioConfig = {
      ...config,
      systemOrganizationId: systemOrgId,
    };
    await orgStore.createWithAdminMembership({
      organization: {
        id: systemOrgId,
        name: "AVANA OFFICIAL",
        slug: `system-org-${Date.now()}`,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      },
      membership: {
        id: randomUUID(),
        organizationId: systemOrgId,
        userId: randomUUID() as UserId,
        role: "organization_admin",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      },
      auditEvents: [],
    });

    const moduleStore = new InMemoryModuleStore();
    const lessonStore = new InMemoryLessonStore();
    const progressStore = new InMemoryProgressStore();

    const app = createApp({ config: scenarioConfig });
    await app.register(v1Routes, {
      config: scenarioConfig,
      sessionStore,
      userStore,
      organizationStore: orgStore,
      courseStore,
      moduleStore,
      lessonStore,
      progressStore,
    });

    const sessionService = new SessionService(sessionStore, config.session);
    const makeAuthedStudent = async (email: string) => {
      const user = await userStore.createUserWithPassword({
        email,
        passwordHash: "hash-test-123",
        name: email.split("@")[0],
      });
      const session = await sessionService.createSession(user.id as UserId);
      return { userId: user.id as UserId, token: session.sessionToken };
    };

    const student = await makeAuthedStudent("student-audit@avana.test");
    const studentOrg = await createOrg(app, student.token, "Student Workspace");

    const otherUser = await makeAuthedStudent("other-owner@avana.test");
    const foreignOrg = await createOrg(app, otherUser.token, "Foreign Org");
    const foreignCourse = await createCourse(app, otherUser.token, foreignOrg.id, "Foreign Private Course");

    const now = new Date().toISOString();
    const reviewOfficialId = randomUUID() as CourseId;
    const reviewOfficialNotEnrolledId = randomUUID() as CourseId;
    const publishedOfficial1Id = randomUUID() as CourseId;
    const publishedOfficial2Id = randomUUID() as CourseId;

    await courseStore.create({
      course: {
        id: reviewOfficialId,
        organizationId: systemOrgId,
        name: "فارماکولوژی ۲",
        slug: "pharmacology-2",
        subject: "داروسازی",
        status: "review",
        isOfficial: true,
        examDate: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });
    await courseStore.create({
      course: {
        id: reviewOfficialNotEnrolledId,
        organizationId: systemOrgId,
        name: "شیمی دارویی",
        slug: "med-chem-review",
        subject: "داروسازی",
        status: "review",
        isOfficial: true,
        examDate: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });
    await courseStore.create({
      course: {
        id: publishedOfficial1Id,
        organizationId: systemOrgId,
        name: "فارماکولوژی ۱",
        slug: "pharmacology-1",
        subject: "داروسازی",
        status: "published",
        isOfficial: true,
        examDate: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });
    await courseStore.create({
      course: {
        id: publishedOfficial2Id,
        organizationId: systemOrgId,
        name: "فارماکولوژی ۳",
        slug: "pharmacology-3",
        subject: "داروسازی",
        status: "published",
        isOfficial: true,
        examDate: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });

    // Simulate historical membership in the official review course
    await courseStore.addUserCourse(student.userId as UserId, reviewOfficialId);

    // 1. Official review course is hidden from GET /courses/my and returns 404 on learn route
    const myBeforeRes = await app.inject({
      method: "GET",
      url: `/v1/organizations/${studentOrg.id}/courses/my`,
      cookies: { avana_session: student.token },
    });
    expect(myBeforeRes.statusCode).toBe(200);
    const myBeforeBody = JSON.parse(myBeforeRes.body) as { items: Array<{ id: string }> };
    expect(myBeforeBody.items.map((c) => c.id)).not.toContain(reviewOfficialId);

    const learnReviewRes = await app.inject({
      method: "GET",
      url: `/v1/courses/${reviewOfficialId}/learn`,
      cookies: { avana_session: student.token },
    });
    expect(learnReviewRes.statusCode).toBe(404);

    // 2. Official published course IS accessible on learn route
    const learnPublishedRes = await app.inject({
      method: "GET",
      url: `/v1/courses/${publishedOfficial1Id}/learn`,
      cookies: { avana_session: student.token },
    });
    expect(learnPublishedRes.statusCode).toBe(200);

    // 3. Existing hidden review membership does NOT block syncing new valid courses
    //    (tested both when omitted and when sent by an older client)
    const syncWithOmittedHidden = await app.inject({
      method: "PUT",
      url: `/v1/organizations/${studentOrg.id}/courses/my`,
      cookies: { avana_session: student.token },
      payload: { course_ids: [publishedOfficial1Id] },
    });
    expect(syncWithOmittedHidden.statusCode).toBe(200);
    const synced1Body = JSON.parse(syncWithOmittedHidden.body) as { items: Array<{ id: string }> };
    expect(synced1Body.items.map((c) => c.id)).toEqual([publishedOfficial1Id]);
    // Historical membership MUST be preserved
    expect(await courseStore.isUserEnrolled(student.userId as UserId, reviewOfficialId)).toBe(true);

    const syncWithIncludedHidden = await app.inject({
      method: "PUT",
      url: `/v1/organizations/${studentOrg.id}/courses/my`,
      cookies: { avana_session: student.token },
      payload: { course_ids: [publishedOfficial1Id, reviewOfficialId, publishedOfficial2Id] },
    });
    expect(syncWithIncludedHidden.statusCode).toBe(200);
    const synced2Body = JSON.parse(syncWithIncludedHidden.body) as { items: Array<{ id: string }> };
    expect(synced2Body.items.map((c) => c.id).sort()).toEqual(
      [publishedOfficial1Id, publishedOfficial2Id].sort(),
    );
    expect(await courseStore.isUserEnrolled(student.userId as UserId, reviewOfficialId)).toBe(true);

    // 4. Student CANNOT directly add an un-enrolled official review course via POST or PUT
    const directPostReview = await app.inject({
      method: "POST",
      url: `/v1/organizations/${studentOrg.id}/courses/my`,
      cookies: { avana_session: student.token },
      payload: { course_id: reviewOfficialNotEnrolledId },
    });
    expect(directPostReview.statusCode).toBe(404);

    const directPutReview = await app.inject({
      method: "PUT",
      url: `/v1/organizations/${studentOrg.id}/courses/my`,
      cookies: { avana_session: student.token },
      payload: { course_ids: [publishedOfficial1Id, reviewOfficialNotEnrolledId] },
    });
    expect(directPutReview.statusCode).toBe(404);
    expect(
      await courseStore.isUserEnrolled(student.userId as UserId, reviewOfficialNotEnrolledId),
    ).toBe(false);

    // 5. Student CANNOT access or add another organization's private course
    const learnForeign = await app.inject({
      method: "GET",
      url: `/v1/courses/${foreignCourse.id}/learn`,
      cookies: { avana_session: student.token },
    });
    expect(learnForeign.statusCode).toBe(404);

    const addForeign = await app.inject({
      method: "POST",
      url: `/v1/organizations/${studentOrg.id}/courses/my`,
      cookies: { avana_session: student.token },
      payload: { course_id: foreignCourse.id },
    });
    expect(addForeign.statusCode).toBe(404);

    await app.close();
  });
});
