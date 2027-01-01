import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { createDbClient } from "@avana/database/client";
import {
  courses,
  courseSlugRedirects,
  courseMemberships,
  auditLogs,
  organizations,
  users,
} from "@avana/database/schema";
import {
  asCourseId,
  asOrganizationId,
  asUserId,
  auditCourseCreated,
  DomainError,
} from "@avana/domain";
import { DrizzleCourseStore } from "../modules/courses/drizzle-stores.js";
import { DrizzleAdminStore } from "../modules/admin/drizzle-stores.js";
import { resolveSafePostgresTestUrl } from "./pg-test-guard.js";

describe("Real PostgreSQL: Course Slug Uniqueness, Advisory Locks & Savepoint Retry", () => {
  let dbUrl = "";
  let client: ReturnType<typeof createDbClient>;
  let isConnected = false;

  let courseStore: DrizzleCourseStore;
  let adminStore: DrizzleAdminStore;

  const testOrgId = asOrganizationId(randomUUID());
  const testUserId = asUserId(randomUUID());
  const createdCourseIds: string[] = [];

  const slugPrefix = `slgtst-${randomUUID().slice(0, 6)}`;

  beforeAll(async () => {
    try {
      dbUrl = resolveSafePostgresTestUrl();
      client = createDbClient(dbUrl);
      await client.db
        .select({ id: organizations.id })
        .from(organizations)
        .limit(1);
      isConnected = true;

      courseStore = new DrizzleCourseStore(client.db);
      adminStore = new DrizzleAdminStore(client.db);

      await client.db.insert(users).values({
        id: testUserId,
        email: `${slugPrefix}@test.local`,
        name: "Slug Test User",
        passwordHash: "hash",
      });

      await client.db.insert(organizations).values({
        id: testOrgId,
        name: `Slug Test Org ${slugPrefix}`,
        slug: `org-${slugPrefix}`,
      });
    } catch {
      isConnected = false;
    }
  });

  afterAll(async () => {
    if (!isConnected) return;
    try {
      if (createdCourseIds.length > 0) {
        await client.db
          .delete(auditLogs)
          .where(inArray(auditLogs.entityId, createdCourseIds));
        await client.db
          .delete(courseSlugRedirects)
          .where(inArray(courseSlugRedirects.courseId, createdCourseIds));
        await client.db
          .delete(courseMemberships)
          .where(inArray(courseMemberships.courseId, createdCourseIds));
        await client.db
          .delete(courses)
          .where(inArray(courses.id, createdCourseIds));
      }
      await client.db
        .delete(organizations)
        .where(eq(organizations.id, testOrgId));
      await client.db.delete(users).where(eq(users.id, testUserId));
    } finally {
      await client.close();
    }
  });

  function makeCourseInput(name: string, slug?: string | null) {
    const id = asCourseId(randomUUID());
    createdCourseIds.push(id);
    const now = new Date().toISOString();
    return {
      course: {
        id,
        organizationId: testOrgId,
        name,
        slug,
        subject: null,
        examDate: null,
        status: "draft" as const,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      creatorUserId: testUserId,
      auditEvents: [
        auditCourseCreated(testUserId, testOrgId, id, name, null, null),
      ],
    };
  }

  it("1. creates sequential duplicate-named courses with unique numeric suffixes", async (ctx) => {
    if (!isConnected) ctx.skip();

    const baseName = `Course ${slugPrefix}`;
    const c1 = await courseStore.create(makeCourseInput(baseName));
    const c2 = await courseStore.create(makeCourseInput(baseName));
    const c3 = await courseStore.create(makeCourseInput(baseName));

    expect(c1.slug).toBe(`course-${slugPrefix}`);
    expect(c2.slug).toBe(`course-${slugPrefix}-2`);
    expect(c3.slug).toBe(`course-${slugPrefix}-3`);
  });

  it("2. creates 10 concurrent duplicate-named courses with unique slugs, memberships, and audit logs", async (ctx) => {
    if (!isConnected) ctx.skip();

    const baseName = `Concurrent ${slugPrefix}`;
    const inputs = Array.from({ length: 10 }, () => makeCourseInput(baseName));
    const results = await Promise.all(
      inputs.map((inp) => courseStore.create(inp)),
    );

    const slugs = results.map((r) => r.slug);
    expect(new Set(slugs).size).toBe(10);
    for (const slug of slugs) {
      expect(slug).toMatch(new RegExp(`^concurrent-${slugPrefix}(-[a-z0-9]+)?$`));
    }

    const ids = results.map((r) => r.id);
    const memberships = await client.db
      .select({ courseId: courseMemberships.courseId })
      .from(courseMemberships)
      .where(inArray(courseMemberships.courseId, ids));
    expect(memberships.length).toBe(10);

    const logs = await client.db
      .select({ entityId: auditLogs.entityId })
      .from(auditLogs)
      .where(inArray(auditLogs.entityId, ids));
    expect(logs.length).toBe(10);
  });

  it("3. skips a slug that is already reserved in course_slug_redirects", async (ctx) => {
    if (!isConnected) ctx.skip();

    const targetSlug = `redir-${slugPrefix}`;
    const c1 = await courseStore.create(makeCourseInput(targetSlug));
    expect(c1.slug).toBe(targetSlug);

    // Move c1 to a new slug so targetSlug becomes a redirect for c1
    await courseStore.updateCourseSlug(c1.id, `${targetSlug}-moved`);

    // Creating a new course with the same base name must skip targetSlug
    const c2 = await courseStore.create(makeCourseInput(targetSlug));
    expect(c2.slug).not.toBe(targetSlug);
    expect(c2.slug).toBe(`${targetSlug}-2`);
  });

  it("4. rejects concurrent slug rename collision from both CourseStore and AdminStore with conflict", async (ctx) => {
    if (!isConnected) ctx.skip();

    const cA = await courseStore.create(makeCourseInput(`RenameA ${slugPrefix}`));
    const cB = await courseStore.create(makeCourseInput(`RenameB ${slugPrefix}`));
    const contested = `contested-${slugPrefix}`;

    const outcomes = await Promise.allSettled([
      courseStore.updateCourseSlug(cA.id, contested),
      adminStore.updateCourseMetadata(testUserId, cB.id, { slug: contested }),
    ]);

    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter((o) => o.status === "rejected");

    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    const err = (rejected[0] as PromiseRejectedResult).reason;
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe("conflict");
  });

  it("5. admin.updateCourseMetadata rejects claiming a slug redirected to another course", async (ctx) => {
    if (!isConnected) ctx.skip();

    const cA = await courseStore.create(makeCourseInput(`Owner ${slugPrefix}`));
    const cB = await courseStore.create(makeCourseInput(`Claimant ${slugPrefix}`));
    const oldSlug = cA.slug!;

    await courseStore.updateCourseSlug(cA.id, `owner-new-${slugPrefix}`);

    await expect(
      adminStore.updateCourseMetadata(testUserId, cB.id, { slug: oldSlug }),
    ).rejects.toThrowError(DomainError);
  });

  it("6. propagates non-slug database errors (e.g. FK violation) without retrying (exactly 1 INSERT attempt)", async (ctx) => {
    if (!isConnected) ctx.skip();

    let insertAttempts = 0;
    const realDb = client.db;
    const countingDb = new Proxy(realDb, {
      get(target, prop, receiver) {
        if (prop === "transaction") {
          return async (cb: (tx: unknown) => Promise<unknown>) =>
            target.transaction(async (tx) => {
              const txProxy = new Proxy(tx, {
                get(txTarget, txProp, txReceiver) {
                  if (txProp === "transaction") {
                    return async (spCb: (sp: unknown) => Promise<unknown>) =>
                      txTarget.transaction(async (sp) => {
                        const spProxy = new Proxy(sp, {
                          get(spTarget, spProp, spReceiver) {
                            if (spProp === "insert") {
                              return (table: unknown) => {
                                if (table === courses) {
                                  insertAttempts += 1;
                                }
                                return spTarget.insert(table as typeof courses);
                              };
                            }
                            return Reflect.get(spTarget, spProp, spReceiver);
                          },
                        });
                        return spCb(spProxy);
                      });
                  }
                  return Reflect.get(txTarget, txProp, txReceiver);
                },
              });
              return cb(txProxy);
            });
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const countingStore = new DrizzleCourseStore(countingDb);
    const id = asCourseId(randomUUID());
    const badOrgId = asOrganizationId(randomUUID()); // non-existent org
    const now = new Date().toISOString();

    await expect(
      countingStore.create({
        course: {
          id,
          organizationId: badOrgId,
          name: `BadOrg ${slugPrefix}`,
          subject: null,
          examDate: null,
          status: "draft",
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        },
        auditEvents: [],
      }),
    ).rejects.toThrow();

    expect(insertAttempts).toBe(1);
  });

  it("7. keeps slug unchanged when updating course name", async (ctx) => {
    if (!isConnected) ctx.skip();

    const c = await courseStore.create(makeCourseInput(`Stable ${slugPrefix}`));
    const originalSlug = c.slug;

    const updated = await courseStore.update({
      ...c,
      name: `Renamed Completely ${slugPrefix}`,
      updatedAt: new Date().toISOString(),
    });
    expect(updated.slug).toBe(originalSlug);
  });

  it("8. allows creating a new course with the same slug after soft delete", async (ctx) => {
    if (!isConnected) ctx.skip();

    const sharedName = `SoftDel ${slugPrefix}`;
    const c1 = await courseStore.create(makeCourseInput(sharedName));
    expect(c1.slug).toBe(`softdel-${slugPrefix}`);

    await client.db
      .update(courses)
      .set({ deletedAt: new Date() })
      .where(eq(courses.id, c1.id));

    const c2 = await courseStore.create(makeCourseInput(sharedName));
    expect(c2.slug).toBe(`softdel-${slugPrefix}`);
  });

  it("9. proves real 23505 -> savepoint rollback -> retry with next slug -> single membership & audit log", async (ctx) => {
    if (!isConnected) ctx.skip();

    const baseName = `Savepoint ${slugPrefix}`;
    const baseSlug = `savepoint-${slugPrefix}`;
    const intruderCourseId = asCourseId(randomUUID());
    createdCourseIds.push(intruderCourseId);

    let insertAttempts = 0;
    let injectedCollision = false;
    const realDb = client.db;

    const collisionDb = new Proxy(realDb, {
      get(target, prop, receiver) {
        if (prop === "transaction") {
          return async (cb: (tx: unknown) => Promise<unknown>) =>
            target.transaction(async (tx) => {
              const txProxy = new Proxy(tx, {
                get(txTarget, txProp, txReceiver) {
                  if (txProp === "transaction") {
                    return async (spCb: (sp: unknown) => Promise<unknown>) =>
                      txTarget.transaction(async (sp) => {
                        const spProxy = new Proxy(sp, {
                          get(spTarget, spProp, spReceiver) {
                            if (spProp === "insert") {
                              return (table: unknown) => {
                                if (table === courses) {
                                  insertAttempts += 1;
                                  if (!injectedCollision) {
                                    injectedCollision = true;
                                    // Insert a conflicting row on a separate connection AFTER the
                                    // advisory lock & occupancy check, forcing a genuine PostgreSQL
                                    // 23505 error on idx_courses_slug inside this savepoint.
                                    return {
                                      values: (vals: Record<string, unknown>) => ({
                                        returning: async () => {
                                          await realDb.insert(courses).values({
                                            id: intruderCourseId,
                                            organizationId: testOrgId,
                                            name: `Intruder ${slugPrefix}`,
                                            slug: baseSlug,
                                            status: "draft",
                                          });
                                          return spTarget
                                            .insert(table as typeof courses)
                                            .values(vals as typeof courses.$inferInsert)
                                            .returning();
                                        },
                                      }),
                                    };
                                  }
                                }
                                return spTarget.insert(table as typeof courses);
                              };
                            }
                            return Reflect.get(spTarget, spProp, spReceiver);
                          },
                        });
                        return spCb(spProxy);
                      });
                  }
                  return Reflect.get(txTarget, txProp, txReceiver);
                },
              });
              return cb(txProxy);
            });
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const collisionStore = new DrizzleCourseStore(collisionDb);
    const input = makeCourseInput(baseName);
    const created = await collisionStore.create(input);

    // First attempt hit real 23505 -> savepoint rolled back -> second attempt succeeded
    expect(injectedCollision).toBe(true);
    expect(insertAttempts).toBe(2);
    expect(created.slug).toBe(`${baseSlug}-2`);

    // Outer transaction stayed healthy and wrote membership + audit exactly once
    const memberships = await realDb
      .select({ courseId: courseMemberships.courseId })
      .from(courseMemberships)
      .where(eq(courseMemberships.courseId, created.id));
    expect(memberships.length).toBe(1);

    const logs = await realDb
      .select({ entityId: auditLogs.entityId })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, created.id));
    expect(logs.length).toBe(1);
  });
});
