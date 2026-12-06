/* eslint-disable no-console */
/**
 * AVANA Pocket — Comprehensive Idempotent Demo Dataset Seeder & Cleanup
 *
 * Target: Local development database `avana` on 127.0.0.1:5432 ONLY (Fail-Closed).
 * Usage:
 *   npx tsx scripts/seed-pocket-demo.ts
 *   npx tsx scripts/seed-pocket-demo.ts --cleanup
 *
 * Guarantees:
 * - Fail-closed production protection (checks NODE_ENV, URL host/db, and live PostgreSQL identity).
 * - Uses real Pocket domain services (ReviewerService, AssertionReviewService,
 *   AssertionVerificationService, AssertionPublishingService, SafetyOverrideService).
 * - Strictly idempotent: re-running creates zero duplicate records.
 * - Safe targeted cleanup: removes ONLY records belonging to this demo seed.
 */

import { eq, and, inArray, like, or, sql } from "drizzle-orm";
import { loadMonorepoEnv } from "@avana/config";
import { asUserId, asOrganizationId, type Actor } from "@avana/domain";
import { createDbClient, type DbClient } from "@avana/database/client";
import * as schema from "@avana/database/schema";
import { hashPassword } from "../apps/api/src/modules/identity/password-hasher.js";
import { DrizzleReviewerStore } from "../apps/api/src/modules/pocket/drizzle-reviewer-store.js";
import { ReviewerService } from "../apps/api/src/modules/pocket/reviewer-service.js";
import { DrizzleAssertionReviewStore } from "../apps/api/src/modules/pocket/drizzle-assertion-review-store.js";
import { AssertionReviewService } from "../apps/api/src/modules/pocket/assertion-review-service.js";
import { DrizzleAssertionVerificationStore } from "../apps/api/src/modules/pocket/drizzle-assertion-verification-store.js";
import { AssertionVerificationService } from "../apps/api/src/modules/pocket/assertion-verification-service.js";
import { DrizzleAssertionPublishingStore } from "../apps/api/src/modules/pocket/drizzle-assertion-publishing-store.js";
import { AssertionPublishingService } from "../apps/api/src/modules/pocket/assertion-publishing-service.js";
import { DrizzleSafetyOverrideStore } from "../apps/api/src/modules/pocket/drizzle-safety-override-store.js";
import { SafetyOverrideService } from "../apps/api/src/modules/pocket/safety-override-service.js";
import { DEMO_SOURCES } from "./pocket-demo-data/sources.js";
import { DEMO_DRUGS } from "./pocket-demo-data/drugs.js";
import { DEMO_DISEASES } from "./pocket-demo-data/diseases.js";
import { DEMO_TREATMENTS } from "./pocket-demo-data/treatments.js";
import { DEMO_EMERGENCIES } from "./pocket-demo-data/emergencies.js";
import {
  DEMO_DRUG_DISEASE_LINKS,
  DEMO_DISEASE_TREATMENT_LINKS,
  DEMO_TREATMENT_DRUGS,
  DEMO_DRUG_INTERACTIONS,
} from "./pocket-demo-data/relations.js";

loadMonorepoEnv();

export const DEMO_PREFIX = "pocket-demo-";
export const DEMO_EMAIL_DOMAIN = "@avana.demo";
export const DEMO_ORG_ID = "00000000-0000-0000-0000-000000000001";
export const DEMO_PASSWORD = "AvanaDemo#2026";

const ALLOWED_LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);
const ALLOWED_TARGET_DB = "avana";

interface PgIdentityRow {
  db_name: string;
  db_user: string;
  server_addr: string | null;
  server_port: number | null;
}

function defaultLocalDbUrl(): string {
  const user = "avana";
  const pass = "avana";
  const host = "127.0.0.1";
  const port = "5432";
  const db = "avana";
  return `postgres://${user}:${pass}@${host}:${port}/${db}?sslmode=disable`;
}

function resolveAndValidateLocalDbUrl(): string {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "[FAIL-CLOSED] Refusing to run Pocket demo seed/cleanup when NODE_ENV=production.",
    );
  }

  const rawUrl = process.env.DATABASE_URL?.trim() || defaultLocalDbUrl();

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("[FAIL-CLOSED] Invalid DATABASE_URL format.");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(`[FAIL-CLOSED] Unsupported DB protocol '${parsed.protocol}'.`);
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_LOCAL_HOSTS.has(host)) {
    throw new Error(
      `[FAIL-CLOSED] Host '${host}' is forbidden. Only local hosts (127.0.0.1, localhost) are allowed.`,
    );
  }

  const dbName = parsed.pathname.replace(/^\//, "");
  if (dbName !== ALLOWED_TARGET_DB) {
    throw new Error(
      `[FAIL-CLOSED] Database '${dbName}' is forbidden. Target database must be '${ALLOWED_TARGET_DB}'.`,
    );
  }

  return rawUrl;
}

async function verifyLivePostgresIdentity(db: DbClient): Promise<void> {
  const result = await db.execute(
    sql`SELECT current_database() AS db_name, current_user AS db_user, inet_server_addr()::text AS server_addr, inet_server_port() AS server_port`,
  );
  const rows = result.rows as unknown as PgIdentityRow[];
  const identity = rows[0];
  if (!identity) {
    throw new Error("[FAIL-CLOSED] Could not verify live PostgreSQL connection identity.");
  }

  if (identity.db_name !== ALLOWED_TARGET_DB) {
    throw new Error(
      `[FAIL-CLOSED] PostgreSQL current_database() is '${identity.db_name}', expected '${ALLOWED_TARGET_DB}'.`,
    );
  }

  const validServerAddrs = new Set(["127.0.0.1", "127.0.0.1/32", "::1", "::1/128", null]);
  if (!validServerAddrs.has(identity.server_addr)) {
    throw new Error(
      `[FAIL-CLOSED] PostgreSQL inet_server_addr() is '${identity.server_addr}', expected local address.`,
    );
  }

  console.log(
    `[Safety Check OK] Connected to PostgreSQL db='${identity.db_name}', user='${identity.db_user}', addr='${identity.server_addr ?? "local"}:${identity.server_port ?? 5432}'`,
  );
}

function daysFromTodayIsoDate(offsetDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function daysFromTodayDate(offsetDays: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d;
}

interface DemoUserSpec {
  key: string;
  email: string;
  name: string;
  globalRole: "platform_admin" | "teacher" | "user";
  teacherStatus: "approved";
}

const DEMO_USERS: readonly DemoUserSpec[] = [
  {
    key: "admin",
    email: "pocket-demo-admin@avana.demo",
    name: "دکتر سهراب امیری (ادمین دمو Pocket)",
    globalRole: "platform_admin",
    teacherStatus: "approved",
  },
  {
    key: "reviewer1",
    email: "pocket-demo-reviewer-1@avana.demo",
    name: "دکتر مریم فرهادی (داور فعال - فارماکولوژی بالینی)",
    globalRole: "teacher",
    teacherStatus: "approved",
  },
  {
    key: "reviewer2",
    email: "pocket-demo-reviewer-2@avana.demo",
    name: "دکتر علیرضا کاظمی (داور فعال - قلب و داخلی)",
    globalRole: "teacher",
    teacherStatus: "approved",
  },
  {
    key: "reviewer3",
    email: "pocket-demo-reviewer-3@avana.demo",
    name: "دکتر نرگس حسینی (داور فعال - عفونی و نورولوژی)",
    globalRole: "teacher",
    teacherStatus: "approved",
  },
  {
    key: "reviewerExpired",
    email: "pocket-demo-reviewer-expired@avana.demo",
    name: "دکتر کیوان شریفی (داور با پروانه منقضی دمو)",
    globalRole: "teacher",
    teacherStatus: "approved",
  },
  {
    key: "reviewerSuspended",
    email: "pocket-demo-reviewer-suspended@avana.demo",
    name: "دکتر سارا نادری (داور تعلیق‌شده دمو)",
    globalRole: "teacher",
    teacherStatus: "approved",
  },
  {
    key: "reviewerRevoked",
    email: "pocket-demo-reviewer-revoked@avana.demo",
    name: "دکتر حامد رضایی (داور لغو مجوز دمو)",
    globalRole: "teacher",
    teacherStatus: "approved",
  },
  {
    key: "reviewerPostPubExpired",
    email: "pocket-demo-reviewer-postpub@avana.demo",
    name: "دکتر آزاده موسوی (داور منقضی پس از انتشار دمو)",
    globalRole: "teacher",
    teacherStatus: "approved",
  },
  {
    key: "student",
    email: "pocket-demo-student@avana.demo",
    name: "پارسا محمدی (کاربر مصرف‌کننده دمو)",
    globalRole: "user",
    teacherStatus: "approved",
  },
];

function makeActor(userId: string, spec: DemoUserSpec): Actor {
  return {
    userId: asUserId(userId),
    role: spec.globalRole === "user" ? "student" : spec.globalRole,
    globalRole: spec.globalRole === "user" ? "student" : spec.globalRole,
    teacherStatus: spec.teacherStatus,
    memberships: [
      {
        organizationId: asOrganizationId(DEMO_ORG_ID),
        role: spec.globalRole === "platform_admin" ? "organization_admin" : "student",
      },
    ],
  };
}

type PillarKind = "drug" | "disease" | "treatment" | "emergency";

interface AssertionScenarioSpec {
  scenarioId: string;
  assertionKey: string;
  pillarType: PillarKind;
  pillarSlug: string;
  assertionType: string;
  statementText: string;
  validUntilOffsetDays: number | null;
  targetOutcome:
    | "draft"
    | "in_review"
    | "reviewed"
    | "verified_single_quorum_short"
    | "verified_ready_for_publish"
    | "published_healthy"
    | "published_near_expiry"
    | "published_expired_date"
    | "published_needs_reeval"
    | "published_post_pub_cred_expired"
    | "published_override_active"
    | "published_override_cleared"
    | "published_override_history"
    | "published_conflict_active"
    | "published_mixed_valid_invalid"
    | "superseded_chain"
    | "retired_historical"
    | "reviewed_with_expired_cred_vote"
    | "reviewed_with_conflict_vote"
    | "reviewed_with_rejection_disagreement";
}

const SCENARIO_SPECS: readonly AssertionScenarioSpec[] = [
  // 1-3: Draft
  {
    scenarioId: "POCKET-DEMO-001",
    assertionKey: `${DEMO_PREFIX}001-draft-atorvastatin`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-atorvastatin`,
    assertionType: "general_info",
    statementText: "[آزمایشی POCKET-DEMO-001] پیش‌نویس اطلاعات عمومی آتورواستاتین در وضعیت Draft (نباید در مصرف‌کننده دیده شود).",
    validUntilOffsetDays: 365,
    targetOutcome: "draft",
  },
  {
    scenarioId: "POCKET-DEMO-002",
    assertionKey: `${DEMO_PREFIX}002-draft-epilepsy`,
    pillarType: "disease",
    pillarSlug: `${DEMO_PREFIX}disease-epilepsy`,
    assertionType: "general_info",
    statementText: "[آزمایشی POCKET-DEMO-002] پیش‌نویس تعریف بیماری صرع کانونی در وضعیت Draft.",
    validUntilOffsetDays: 365,
    targetOutcome: "draft",
  },
  {
    scenarioId: "POCKET-DEMO-003",
    assertionKey: `${DEMO_PREFIX}003-draft-propranolol`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-metoprolol`,
    assertionType: "mechanism_of_action",
    statementText: "[آزمایشی POCKET-DEMO-003] پیش‌نویس مکانیسم اثر پروپرانولول در فارماکولوژی.",
    validUntilOffsetDays: 365,
    targetOutcome: "draft",
  },

  // 4-6: In Review (Submitted for Review)
  {
    scenarioId: "POCKET-DEMO-004",
    assertionKey: `${DEMO_PREFIX}004-in-review-amox`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-amoxicillin`,
    assertionType: "dosing",
    statementText: "[آزمایشی POCKET-DEMO-004] دوز آزمایشی آموکسی‌سیلین/کلاوولانات در انتظار داوری اولیه (in_review).",
    validUntilOffsetDays: 365,
    targetOutcome: "in_review",
  },
  {
    scenarioId: "POCKET-DEMO-005",
    assertionKey: `${DEMO_PREFIX}005-in-review-gerd`,
    pillarType: "disease",
    pillarSlug: `${DEMO_PREFIX}disease-gerd`,
    assertionType: "general_info",
    statementText: "[آزمایشی POCKET-DEMO-005] اطلاعات بیماری ریفلاکس معدی-مروی ارسال‌شده برای بررسی (in_review).",
    validUntilOffsetDays: 365,
    targetOutcome: "in_review",
  },
  {
    scenarioId: "POCKET-DEMO-006",
    assertionKey: `${DEMO_PREFIX}006-in-review-omeprazole`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-omeprazole`,
    assertionType: "interaction",
    statementText: "[آزمایشی POCKET-DEMO-006] تداخل آزمایشی امپرازول در وضعیت در حال بررسی (in_review).",
    validUntilOffsetDays: 365,
    targetOutcome: "in_review",
  },

  // 7-9: Reviewed (Initial review approved, awaiting clinical verification)
  {
    scenarioId: "POCKET-DEMO-007",
    assertionKey: `${DEMO_PREFIX}007-reviewed-cap`,
    pillarType: "disease",
    pillarSlug: `${DEMO_PREFIX}disease-community-acquired-pneumonia`,
    assertionType: "general_info",
    statementText: "[آزمایشی POCKET-DEMO-007] پنومونی اکتسابی از جامعه تاییدشده در مرور اولیه (reviewed)، منتظر تایید بالینی.",
    validUntilOffsetDays: 365,
    targetOutcome: "reviewed",
  },
  {
    scenarioId: "POCKET-DEMO-008",
    assertionKey: `${DEMO_PREFIX}008-reviewed-htn-protocol`,
    pillarType: "treatment",
    pillarSlug: `${DEMO_PREFIX}treatment-htn-firstline`,
    assertionType: "dosing_rule",
    statementText: "[آزمایشی POCKET-DEMO-008] پروتکل آزمایشی فشار خون در وضعیت reviewed بدون رای بالینی.",
    validUntilOffsetDays: 365,
    targetOutcome: "reviewed",
  },
  {
    scenarioId: "POCKET-DEMO-009",
    assertionKey: `${DEMO_PREFIX}009-reviewed-metformin`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-metformin`,
    assertionType: "renal_adjustment",
    statementText: "[آزمایشی POCKET-DEMO-009] تنظیم دوز کلیوی متفورمین در وضعیت reviewed.",
    validUntilOffsetDays: 365,
    targetOutcome: "reviewed",
  },

  // 10-12: Verified (not yet published) & Quorum-Short
  {
    scenarioId: "POCKET-DEMO-010",
    assertionKey: `${DEMO_PREFIX}010-verified-quorum-short`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-vancomycin`,
    assertionType: "dosing",
    statementText: "[آزمایشی POCKET-DEMO-010] دوز وانکومایسین با ۱ تایید معتبر (یک تایید کمتر از حدنصاب ۲) - انتشار توسط Gate مسدود می‌شود.",
    validUntilOffsetDays: 365,
    targetOutcome: "verified_single_quorum_short",
  },
  {
    scenarioId: "POCKET-DEMO-011",
    assertionKey: `${DEMO_PREFIX}011-verified-ready`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-levetiracetam`,
    assertionType: "dosing",
    statementText: "[آزمایشی POCKET-DEMO-011] دوز لوتیراستام تاییدشده با ۲ داور معتبر (verified) و آماده انتشار.",
    validUntilOffsetDays: 365,
    targetOutcome: "verified_ready_for_publish",
  },
  {
    scenarioId: "POCKET-DEMO-012",
    assertionKey: `${DEMO_PREFIX}012-verified-emergency-short`,
    pillarType: "emergency",
    pillarSlug: `${DEMO_PREFIX}emergency-status-epilepticus`,
    assertionType: "general_info",
    statementText: "[آزمایشی POCKET-DEMO-012] اورژانس صرع پایدار با ۱ تایید (به دلیل حداقل ۲ تایید برای emergency هنوز به حدنصاب نرسیده).",
    validUntilOffsetDays: 365,
    targetOutcome: "verified_single_quorum_short",
  },

  // 13-22: Published & Healthy (visible in UI Search, Discovery, Consumption)
  {
    scenarioId: "POCKET-DEMO-013",
    assertionKey: `${DEMO_PREFIX}013-pub-atorvastatin-moa`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-atorvastatin`,
    assertionType: "mechanism_of_action",
    statementText: "[آزمایشی POCKET-DEMO-013] مکانیسم اثر آتورواستاتین: مهار HMG-CoA ردوکتاز و کاهش کلسترول LDL (منتشرشده و معتبر با ۱ تایید).",
    validUntilOffsetDays: 540,
    targetOutcome: "published_healthy",
  },
  {
    scenarioId: "POCKET-DEMO-014",
    assertionKey: `${DEMO_PREFIX}014-pub-atorvastatin-dosing`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-atorvastatin`,
    assertionType: "dosing",
    statementText: "[آزمایشی POCKET-DEMO-014] اطلاعات دوز آزمایشی آتورواستاتین با حدنصاب کامل ۲ داور فعال منتشر شده است.",
    validUntilOffsetDays: 365,
    targetOutcome: "published_healthy",
  },
  {
    scenarioId: "POCKET-DEMO-015",
    assertionKey: `${DEMO_PREFIX}015-pub-amox-dosing`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-amoxicillin`,
    assertionType: "dosing",
    statementText: "[آزمایشی POCKET-DEMO-015] رژیم نمونه آموکسی‌سیلین/کلاوولانات در بیماری‌های عفونی (منتشرشده با ۲ تایید معتبر).",
    validUntilOffsetDays: 365,
    targetOutcome: "published_healthy",
  },
  {
    scenarioId: "POCKET-DEMO-016",
    assertionKey: `${DEMO_PREFIX}016-pub-levetiracetam-info`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-levetiracetam`,
    assertionType: "general_info",
    statementText: "[آزمایشی POCKET-DEMO-016] معرفی داروی ضدتشنج لوتیراستام در نورولوژی (منتشرشده و قابل مشاهده در UI).",
    validUntilOffsetDays: 730,
    targetOutcome: "published_healthy",
  },
  {
    scenarioId: "POCKET-DEMO-017",
    assertionKey: `${DEMO_PREFIX}017-pub-metformin-info`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-metformin`,
    assertionType: "general_info",
    statementText: "[آزمایشی POCKET-DEMO-017] اطلاعات پایه متفورمین در غدد (دارای اعتبار بلندمدت ۷۳۰ روزه).",
    validUntilOffsetDays: 730,
    targetOutcome: "published_healthy",
  },
  {
    scenarioId: "POCKET-DEMO-018",
    assertionKey: `${DEMO_PREFIX}018-pub-omeprazole-info`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-omeprazole`,
    assertionType: "general_info",
    statementText: "[آزمایشی POCKET-DEMO-018] اطلاعات داروی امپرازول در بیماری‌های داخلی (منتشرشده و معتبر).",
    validUntilOffsetDays: 365,
    targetOutcome: "published_healthy",
  },
  {
    scenarioId: "POCKET-DEMO-019",
    assertionKey: `${DEMO_PREFIX}019-pub-vancomycin-tdm`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-vancomycin`,
    assertionType: "dosing_rule",
    statementText: "[آزمایشی POCKET-DEMO-019] پروتکل نمونه پایش درمانی وانکومایسین در داروسازی بالینی (منتشرشده با ۲ تایید).",
    validUntilOffsetDays: 365,
    targetOutcome: "published_healthy",
  },
  {
    scenarioId: "POCKET-DEMO-020",
    assertionKey: `${DEMO_PREFIX}020-pub-propranolol-moa`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-metoprolol`,
    assertionType: "mechanism_of_action",
    statementText: "[آزمایشی POCKET-DEMO-020] مکانیسم اثر پروپرانولول در فارماکولوژی (منتشرشده و معتبر).",
    validUntilOffsetDays: 365,
    targetOutcome: "published_healthy",
  },
  {
    scenarioId: "POCKET-DEMO-021",
    assertionKey: `${DEMO_PREFIX}021-pub-disease-htn`,
    pillarType: "disease",
    pillarSlug: `${DEMO_PREFIX}disease-hypertension`,
    assertionType: "general_info",
    statementText: "[آزمایشی POCKET-DEMO-021] تعریف و معیارهای آزمایشی پرفشاری خون اولیه (منتشرشده).",
    validUntilOffsetDays: 365,
    targetOutcome: "published_healthy",
  },
  {
    scenarioId: "POCKET-DEMO-022",
    assertionKey: `${DEMO_PREFIX}022-pub-emergency-anaphylaxis`,
    pillarType: "emergency",
    pillarSlug: `${DEMO_PREFIX}emergency-anaphylaxis`,
    assertionType: "emergency_protocol",
    statementText: "[آزمایشی POCKET-DEMO-022] پروتکل آزمایشی تریاژ شوک آنافیلاکسی (منتشرشده با ۲ تایید معتبر).",
    validUntilOffsetDays: 365,
    targetOutcome: "published_healthy",
  },
  {
    scenarioId: "POCKET-DEMO-023",
    assertionKey: `${DEMO_PREFIX}023-pub-treatment-vanco`,
    pillarType: "treatment",
    pillarSlug: `${DEMO_PREFIX}treatment-cap-inpatient`,
    assertionType: "dosing_rule",
    statementText: "[آزمایشی POCKET-DEMO-023] پروتکل درمانی پایش وانکومایسین (منتشرشده با ۲ تایید معتبر).",
    validUntilOffsetDays: 365,
    targetOutcome: "published_healthy",
  },

  // 24-26: Validity Dates (Near Expiry, Expired Date, Needs Re-evaluation)
  {
    scenarioId: "POCKET-DEMO-024",
    assertionKey: `${DEMO_PREFIX}024-pub-near-expiry`,
    pillarType: "disease",
    pillarSlug: `${DEMO_PREFIX}disease-diabetes-type2`,
    assertionType: "general_info",
    statementText: "[آزمایشی POCKET-DEMO-024] محتوای منتشرشده دیابت نوع ۲ نزدیک به تاریخ انقضا (۱۰ روز آینده).",
    validUntilOffsetDays: 10,
    targetOutcome: "published_near_expiry",
  },
  {
    scenarioId: "POCKET-DEMO-025",
    assertionKey: `${DEMO_PREFIX}025-pub-expired-date`,
    pillarType: "disease",
    pillarSlug: `${DEMO_PREFIX}disease-community-acquired-pneumonia`,
    assertionType: "general_info",
    statementText: "[آزمایشی POCKET-DEMO-025] محتوای منتشرشده پنومونی با تاریخ اعتبار منقضی‌شده (۱۵ روز قبل) - وضعیت DB همچنان published است.",
    validUntilOffsetDays: -15,
    targetOutcome: "published_expired_date",
  },
  {
    scenarioId: "POCKET-DEMO-026",
    assertionKey: `${DEMO_PREFIX}026-pub-needs-reeval`,
    pillarType: "treatment",
    pillarSlug: `${DEMO_PREFIX}treatment-dm2-firstline`,
    assertionType: "dosing_rule",
    statementText: "[آزمایشی POCKET-DEMO-026] محتوای منتشرشده پروتکل متفورمین نیازمند بازبینی دوره‌ای (۵ روز تا سررسید اعتبار).",
    validUntilOffsetDays: 5,
    targetOutcome: "published_needs_reeval",
  },

  // 27-29: Safety Override Scenarios
  {
    scenarioId: "POCKET-DEMO-027",
    assertionKey: `${DEMO_PREFIX}027-pub-override-active`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-omeprazole`,
    assertionType: "safety_warning",
    statementText: "[آزمایشی POCKET-DEMO-027] هشدار ایمنی امپرازول: منتشرشده اما به دلیل Safety Override فعال از دسترس مصرف‌کننده خارج شده است.",
    validUntilOffsetDays: 365,
    targetOutcome: "published_override_active",
  },
  {
    scenarioId: "POCKET-DEMO-028",
    assertionKey: `${DEMO_PREFIX}028-pub-override-cleared`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-metoprolol`,
    assertionType: "safety_warning",
    statementText: "[آزمایشی POCKET-DEMO-028] هشدار ایمنی پروپرانولول دارای Safety Override غیرفعال‌شده (cleared) که مجدداً در دسترس مصرف‌کننده است.",
    validUntilOffsetDays: 365,
    targetOutcome: "published_override_cleared",
  },
  {
    scenarioId: "POCKET-DEMO-029",
    assertionKey: `${DEMO_PREFIX}029-pub-override-history`,
    pillarType: "treatment",
    pillarSlug: `${DEMO_PREFIX}treatment-afib-stroke-prevention`,
    assertionType: "safety_warning",
    statementText: "[آزمایشی POCKET-DEMO-029] پروتکل ایمنی وارفارین دارای تاریخچه چندمرحله‌ای Safety Override (فعال -> رفع -> فعال مجدد).",
    validUntilOffsetDays: 365,
    targetOutcome: "published_override_history",
  },

  // 30-32: Post-Publication Credential Expiry, Clinical Conflict, Mixed Votes
  {
    scenarioId: "POCKET-DEMO-030",
    assertionKey: `${DEMO_PREFIX}030-postpub-cred-expired`,
    pillarType: "emergency",
    pillarSlug: `${DEMO_PREFIX}emergency-hypoglycemia`,
    assertionType: "emergency_protocol",
    statementText: "[آزمایشی POCKET-DEMO-030] محتوای منتشرشده هیپوگلیسمی که پس از انتشار، پروانه یکی از ۲ داور آن منقضی شده و حدنصاب معتبر از دست رفته است.",
    validUntilOffsetDays: 365,
    targetOutcome: "published_post_pub_cred_expired",
  },
  {
    scenarioId: "POCKET-DEMO-031",
    assertionKey: `${DEMO_PREFIX}031-pub-conflict-active`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-warfarin`,
    assertionType: "interaction",
    statementText: "[آزمایشی POCKET-DEMO-031] تداخل دارویی وارفارین دارای تعارض بالینی فعال (pocket_clinical_conflicts) - از خروجی مصرف‌کننده مسدود می‌شود.",
    validUntilOffsetDays: 365,
    targetOutcome: "published_conflict_active",
  },
  {
    scenarioId: "POCKET-DEMO-032",
    assertionKey: `${DEMO_PREFIX}032-pub-mixed-votes`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-warfarin`,
    assertionType: "dosing",
    statementText: "[آزمایشی POCKET-DEMO-032] دوز آزمایشی وارفارین با ترکیب ۲ تایید معتبر + ۱ تایید با Credential منقضی/لغوشده (همچنان حدنصاب ۲ حفظ شده است).",
    validUntilOffsetDays: 365,
    targetOutcome: "published_mixed_valid_invalid",
  },

  // 33-34: Superseded Chain & Retired + Governance Conflict/Disagreement in Review
  {
    scenarioId: "POCKET-DEMO-033",
    assertionKey: `${DEMO_PREFIX}033-superseded-chain`,
    pillarType: "disease",
    pillarSlug: `${DEMO_PREFIX}disease-epilepsy`,
    assertionType: "general_info",
    statementText: "[آزمایشی POCKET-DEMO-033 v2] نسخه به‌روزشده بیماری صرع کانونی که نسخه قبلی (v1) را Superseded کرده است.",
    validUntilOffsetDays: 365,
    targetOutcome: "superseded_chain",
  },
  {
    scenarioId: "POCKET-DEMO-034",
    assertionKey: `${DEMO_PREFIX}034-retired-historical`,
    pillarType: "disease",
    pillarSlug: `${DEMO_PREFIX}disease-gerd`,
    assertionType: "general_info",
    statementText: "[آزمایشی POCKET-DEMO-034] رکورد تاریخی بازنشسته‌شده (retired) برای نمایش عدم انتشار و غیرقابل بازگشت بودن.",
    validUntilOffsetDays: -60,
    targetOutcome: "retired_historical",
  },
  {
    scenarioId: "POCKET-DEMO-035",
    assertionKey: `${DEMO_PREFIX}035-reviewed-disagreement`,
    pillarType: "drug",
    pillarSlug: `${DEMO_PREFIX}drug-metformin`,
    assertionType: "contraindication",
    statementText: "[آزمایشی POCKET-DEMO-035] منع مصرف آزمایشی متفورمین با اختلاف‌نظر فعال بین دو داور (۱ تایید + ۱ رد بالینی).",
    validUntilOffsetDays: 365,
    targetOutcome: "reviewed_with_rejection_disagreement",
  },
  {
    scenarioId: "POCKET-DEMO-036",
    assertionKey: `${DEMO_PREFIX}036-reviewed-expired-cred-vote`,
    pillarType: "treatment",
    pillarSlug: `${DEMO_PREFIX}treatment-htn-firstline`,
    assertionType: "dosing",
    statementText: "[آزمایشی POCKET-DEMO-036] پروتکل فشار خون با رای ثبت‌شده توسط داوری که پروانه او پس از رای منقضی شده است.",
    validUntilOffsetDays: 365,
    targetOutcome: "reviewed_with_expired_cred_vote",
  },
];

async function ensureDemoUsers(
  db: DbClient,
): Promise<Map<string, { id: string; actor: Actor; spec: DemoUserSpec }>> {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const now = new Date();
  const userMap = new Map<string, { id: string; actor: Actor; spec: DemoUserSpec }>();

  for (const spec of DEMO_USERS) {
    const existing = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, spec.email))
      .limit(1);

    let userId: string;
    if (existing.length > 0 && existing[0]) {
      userId = existing[0].id;
    } else {
      const [inserted] = await db
        .insert(schema.users)
        .values({
          email: spec.email,
          name: spec.name,
          globalRole: spec.globalRole,
          teacherStatus: spec.teacherStatus,
          passwordHash,
          emailVerifiedAt: now,
        })
        .returning({ id: schema.users.id });
      if (!inserted) {
        throw new Error(`Failed to insert demo user ${spec.email}`);
      }
      userId = inserted.id;
    }

    userMap.set(spec.key, {
      id: userId,
      actor: makeActor(userId, spec),
      spec,
    });
  }

  return userMap;
}

async function ensureReviewerCredentials(
  db: DbClient,
  reviewerService: ReviewerService,
  adminActor: Actor,
  users: Map<string, { id: string; actor: Actor; spec: DemoUserSpec }>,
): Promise<void> {
  const specs: Array<{
    userKey: string;
    license: string;
    specialty: string;
    authority: string;
    mode: "active" | "expired" | "suspended" | "revoked" | "postpub_expired";
  }> = [
    {
      userKey: "reviewer1",
      license: "DEMO-LIC-1001",
      specialty: "داروسازی بالینی",
      authority: "سازمان نظام پزشکی (دمو)",
      mode: "active",
    },
    {
      userKey: "reviewer2",
      license: "DEMO-LIC-1002",
      specialty: "قلب و عروق و داخلی",
      authority: "سازمان نظام پزشکی (دمو)",
      mode: "active",
    },
    {
      userKey: "reviewer3",
      license: "DEMO-LIC-1003",
      specialty: "بیماری‌های عفونی و نورولوژی",
      authority: "سازمان نظام پزشکی (دمو)",
      mode: "active",
    },
    {
      userKey: "reviewerExpired",
      license: "DEMO-LIC-EXP-1004",
      specialty: "فارماکولوژی",
      authority: "سازمان نظام پزشکی (دمو)",
      mode: "expired",
    },
    {
      userKey: "reviewerSuspended",
      license: "DEMO-LIC-SUSP-1005",
      specialty: "ایمنی دارویی",
      authority: "سازمان نظام پزشکی (دمو)",
      mode: "suspended",
    },
    {
      userKey: "reviewerRevoked",
      license: "DEMO-LIC-REV-1006",
      specialty: "غدد",
      authority: "سازمان نظام پزشکی (دمو)",
      mode: "revoked",
    },
    {
      userKey: "reviewerPostPubExpired",
      license: "DEMO-LIC-POSTPUB-1007",
      specialty: "طب اورژانس",
      authority: "سازمان نظام پزشکی (دمو)",
      mode: "postpub_expired",
    },
  ];

  for (const item of specs) {
    const userEntry = users.get(item.userKey);
    if (!userEntry) continue;

    const existing = await db
      .select({ id: schema.pocketClinicalReviewerCredentials.id })
      .from(schema.pocketClinicalReviewerCredentials)
      .where(
        and(
          eq(schema.pocketClinicalReviewerCredentials.userId, userEntry.id),
          eq(schema.pocketClinicalReviewerCredentials.medicalLicenseNumber, item.license),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      continue;
    }

    const granted = await reviewerService.grantCredential(adminActor, {
      userId: userEntry.id,
      medicalLicenseNumber: item.license,
      specialty: item.specialty,
      licensingAuthority: item.authority,
      licenseExpiresAt: daysFromTodayDate(365),
    });

    if (item.mode === "expired") {
      // ReviewerService.grantCredential enforces future licenseExpiresAt at creation time;
      // for demoing an expired credential, backdate license_expires_at in a controlled update.
      await db
        .update(schema.pocketClinicalReviewerCredentials)
        .set({ licenseExpiresAt: daysFromTodayDate(-30) })
        .where(eq(schema.pocketClinicalReviewerCredentials.id, granted.id));
    } else if (item.mode === "suspended") {
      await reviewerService.suspendCredential(adminActor, {
        credentialId: granted.id,
        reason: "[DEMO] تعلیق آزمایشی جهت بررسی سناریوی Reviewer Governance",
      });
    } else if (item.mode === "revoked") {
      await reviewerService.revokeCredential(adminActor, {
        credentialId: granted.id,
        reason: "[DEMO] لغو مجوز آزمایشی جهت بررسی سناریوی Reviewer Governance",
      });
    }
  }
}

async function ensureDemoSources(db: DbClient): Promise<Map<string, string>> {
  const sourceMap = new Map<string, string>();
  for (const src of DEMO_SOURCES) {
    const existing = await db
      .select({ id: schema.pocketSources.id })
      .from(schema.pocketSources)
      .where(eq(schema.pocketSources.code, src.code))
      .limit(1);

    if (existing.length > 0 && existing[0]) {
      sourceMap.set(src.code, existing[0].id);
      continue;
    }

    const [inserted] = await db
      .insert(schema.pocketSources)
      .values({
        code: src.code,
        title: src.title,
        publisher: src.publisher,
        sourceType: src.sourceType,
        editionOrVersion: src.editionOrVersion,
        publicationDate: src.publicationDate,
        validUntilDate: daysFromTodayIsoDate(730),
        doi: null,
        canonicalUrl: null,
        licenseType: src.licenseType,
        reproductionAllowed: false,
        displayScope: "citation_pointer_only",
        storageScope: "metadata_only",
        auditStatus: src.auditStatus,
      })
      .returning({ id: schema.pocketSources.id });

    if (!inserted) throw new Error(`Failed to insert demo pocket_source ${src.code}`);
    sourceMap.set(src.code, inserted.id);
  }
  return sourceMap;
}

async function ensureSearchAlias(
  db: DbClient,
  target: { drugId?: string; diseaseId?: string; emergencyId?: string },
  rawAlias: string,
  aliasType: string,
  language: "en" | "fa",
  priorityWeight = 100,
): Promise<void> {
  const norm = rawAlias.trim().toLowerCase();
  if (!norm) return;
  const fkCond = target.drugId
    ? eq(schema.pocketSearchAliases.drugId, target.drugId)
    : target.diseaseId
      ? eq(schema.pocketSearchAliases.diseaseId, target.diseaseId)
      : eq(schema.pocketSearchAliases.emergencyId, target.emergencyId!);

  const existing = await db
    .select({ id: schema.pocketSearchAliases.id })
    .from(schema.pocketSearchAliases)
    .where(and(fkCond, eq(schema.pocketSearchAliases.normalizedAlias, norm)))
    .limit(1);

  if (existing.length === 0) {
    await db.insert(schema.pocketSearchAliases).values({
      ...target,
      rawAlias,
      normalizedAlias: norm,
      aliasType,
      language,
      priorityWeight,
    });
  }
}

async function ensureDemoPillars(db: DbClient): Promise<{
  drugs: Map<string, string>;
  diseases: Map<string, string>;
  treatments: Map<string, string>;
  emergencies: Map<string, string>;
}> {
  const drugs = new Map<string, string>();
  const diseases = new Map<string, string>();
  const treatments = new Map<string, string>();
  const emergencies = new Map<string, string>();

  for (const d of DEMO_DRUGS) {
    const existing = await db
      .select({ id: schema.pocketDrugs.id })
      .from(schema.pocketDrugs)
      .where(eq(schema.pocketDrugs.slug, d.slug))
      .limit(1);

    let drugId: string;
    if (existing.length > 0 && existing[0]) {
      drugId = existing[0].id;
    } else {
      const [ins] = await db
        .insert(schema.pocketDrugs)
        .values({
          slug: d.slug,
          genericNameEn: d.genericNameEn,
          genericNameFa: d.genericNameFa,
          brandNames: d.brandNames,
          drugClass: d.drugClass,
          mechanismOfAction: d.mechanismOfAction,
          standardAdultDoseText: d.standardAdultDoseText,
          pediatricDoseText: d.pediatricDoseText,
          therapeuticMonitoringText: d.therapeuticMonitoringText,
          counselingPoints: d.counselingPoints,
          toxicityAndOverdoseText: d.toxicityAndOverdoseText,
          organizationId: DEMO_ORG_ID,
          status: d.status,
          publishedAt: d.status === "published" ? new Date() : null,
        })
        .returning({ id: schema.pocketDrugs.id });
      if (!ins) throw new Error(`Failed to insert drug ${d.slug}`);
      drugId = ins.id;
    }
    drugs.set(d.slug, drugId);

    for (const alias of d.aliases) {
      await ensureSearchAlias(db, { drugId }, alias.raw, alias.type, alias.lang, 100);
    }
  }

  for (const dis of DEMO_DISEASES) {
    const existing = await db
      .select({ id: schema.pocketDiseases.id })
      .from(schema.pocketDiseases)
      .where(eq(schema.pocketDiseases.slug, dis.slug))
      .limit(1);
    let diseaseId: string;
    if (existing.length > 0 && existing[0]) {
      diseaseId = existing[0].id;
    } else {
      const [ins] = await db
        .insert(schema.pocketDiseases)
        .values({
          slug: dis.slug,
          titleEn: dis.titleEn,
          titleFa: dis.titleFa,
          icd10Code: dis.icd10Code,
          definition: dis.definition,
          etiology: dis.etiology,
          pathophysiology: dis.pathophysiology,
          prognosis: dis.prognosis,
          clinicalPearls: dis.clinicalPearls,
          organizationId: DEMO_ORG_ID,
          status: dis.status,
          publishedAt: dis.status === "published" ? new Date() : null,
        })
        .returning({ id: schema.pocketDiseases.id });
      if (!ins) throw new Error(`Failed to insert disease ${dis.slug}`);
      diseaseId = ins.id;
    }
    diseases.set(dis.slug, diseaseId);
    await ensureSearchAlias(db, { diseaseId }, dis.titleEn, "title_en", "en", 100);
    await ensureSearchAlias(db, { diseaseId }, dis.titleFa, "title_fa", "fa", 100);
    await ensureSearchAlias(db, { diseaseId }, dis.icd10Code, "icd10", "en", 80);
  }

  for (const tr of DEMO_TREATMENTS) {
    const existing = await db
      .select({ id: schema.pocketTreatments.id })
      .from(schema.pocketTreatments)
      .where(eq(schema.pocketTreatments.slug, tr.slug))
      .limit(1);
    if (existing.length > 0 && existing[0]) {
      treatments.set(tr.slug, existing[0].id);
    } else {
      const [ins] = await db
        .insert(schema.pocketTreatments)
        .values({
          slug: tr.slug,
          titleEn: tr.titleEn,
          titleFa: tr.titleFa,
          treatmentType: tr.treatmentType,
          nonPharmacologicalApproach: tr.nonPharmacologicalApproach,
          pharmacologicalStrategy: tr.pharmacologicalStrategy,
          efficacyMonitoring: tr.efficacyMonitoring,
          safetyMonitoring: tr.safetyMonitoring,
          guidelineSummary: tr.guidelineSummary,
          organizationId: DEMO_ORG_ID,
          status: tr.status,
          publishedAt: tr.status === "published" ? new Date() : null,
        })
        .returning({ id: schema.pocketTreatments.id });
      if (!ins) throw new Error(`Failed to insert treatment ${tr.slug}`);
      treatments.set(tr.slug, ins.id);
    }
  }

  for (const em of DEMO_EMERGENCIES) {
    const existing = await db
      .select({ id: schema.pocketEmergencies.id })
      .from(schema.pocketEmergencies)
      .where(eq(schema.pocketEmergencies.slug, em.slug))
      .limit(1);
    let emergencyId: string;
    if (existing.length > 0 && existing[0]) {
      emergencyId = existing[0].id;
    } else {
      const [ins] = await db
        .insert(schema.pocketEmergencies)
        .values({
          slug: em.slug,
          titleEn: em.titleEn,
          titleFa: em.titleFa,
          conditionType: em.conditionType,
          immediateTriageGuidance: em.immediateTriageGuidance,
          referralAndEscalationCriteria: em.referralAndEscalationCriteria,
          organizationId: DEMO_ORG_ID,
          status: em.status,
          publishedAt: em.status === "published" ? new Date() : null,
        })
        .returning({ id: schema.pocketEmergencies.id });
      if (!ins) throw new Error(`Failed to insert emergency ${em.slug}`);
      emergencyId = ins.id;
    }
    emergencies.set(em.slug, emergencyId);
    await ensureSearchAlias(db, { emergencyId }, em.titleEn, "title_en", "en", 100);
    await ensureSearchAlias(db, { emergencyId }, em.titleFa, "title_fa", "fa", 100);
  }

  return { drugs, diseases, treatments, emergencies };
}

async function runSeed(): Promise<void> {
  const dbUrl = resolveAndValidateLocalDbUrl();
  const { db, close } = createDbClient(dbUrl);

  try {
    await verifyLivePostgresIdentity(db);

    const reviewerStore = new DrizzleReviewerStore(db);
    const reviewerService = new ReviewerService({ reviewerStore, db });
    const assertionReviewStore = new DrizzleAssertionReviewStore(db);
    const assertionReviewService = new AssertionReviewService({
      assertionReviewStore,
      reviewerService,
      db,
    });
    const verificationStore = new DrizzleAssertionVerificationStore(db);
    const verificationService = new AssertionVerificationService({
      verificationStore,
      assertionStore: assertionReviewStore,
      reviewerService,
      db,
    });
    const publishingStore = new DrizzleAssertionPublishingStore(db);
    const publishingService = new AssertionPublishingService({
      publishingStore,
      assertionStore: assertionReviewStore,
      verificationStore,
      db,
    });
    const safetyOverrideStore = new DrizzleSafetyOverrideStore(db);
    const safetyOverrideService = new SafetyOverrideService({
      safetyOverrideStore,
      db,
    });

    const users = await ensureDemoUsers(db);
    const admin = users.get("admin")!;
    const rev1 = users.get("reviewer1")!;
    const rev2 = users.get("reviewer2")!;
    const rev3 = users.get("reviewer3")!;
    const revPostPub = users.get("reviewerPostPubExpired")!;

    await ensureReviewerCredentials(db, reviewerService, admin.actor, users);
    const sourceMap = await ensureDemoSources(db);
    const sourceId = sourceMap.get("pocket-demo-src-clinical-ref")!;
    const pillars = await ensureDemoPillars(db);

    // Ensure a demo release record for tagging if needed
    let assertionsCreated = 0;
    let assertionsSkipped = 0;
    const createdAssertionIds = new Map<string, string>();

    for (const spec of SCENARIO_SPECS) {
      const existing = await db
        .select({ id: schema.pocketScientificAssertions.id })
        .from(schema.pocketScientificAssertions)
        .where(eq(schema.pocketScientificAssertions.assertionKey, spec.assertionKey))
        .limit(1);

      if (existing.length > 0 && existing[0]) {
        createdAssertionIds.set(spec.scenarioId, existing[0].id);
        assertionsSkipped += 1;
        continue;
      }

      const pillarFk: {
        drugId?: string | null;
        diseaseId?: string | null;
        treatmentId?: string | null;
        emergencyId?: string | null;
      } = {};
      if (spec.pillarType === "drug") pillarFk.drugId = pillars.drugs.get(spec.pillarSlug) ?? null;
      if (spec.pillarType === "disease")
        pillarFk.diseaseId = pillars.diseases.get(spec.pillarSlug) ?? null;
      if (spec.pillarType === "treatment")
        pillarFk.treatmentId = pillars.treatments.get(spec.pillarSlug) ?? null;
      if (spec.pillarType === "emergency")
        pillarFk.emergencyId = pillars.emergencies.get(spec.pillarSlug) ?? null;

      const validUntilDate =
        spec.validUntilOffsetDays !== null
          ? daysFromTodayIsoDate(spec.validUntilOffsetDays)
          : null;

      // Special case: Superseded chain creates v1, publishes v1, then creates v2 and publishes v2
      if (spec.targetOutcome === "superseded_chain") {
        const v1 = await assertionReviewService.createDraftAssertion(rev1.actor, {
          ...pillarFk,
          assertionType: spec.assertionType,
          assertionKey: `${spec.assertionKey}-v1`,
          statementText: "[آزمایشی POCKET-DEMO-033 v1] نسخه قدیمی بیماری صرع کانونی (باید Superseded شود).",
          validUntilDate,
        });
        await db.insert(schema.pocketAssertionCitations).values({
          assertionId: v1.id,
          sourceId,
          locationReference: "Demo Sec 1.0",
          accessedAt: daysFromTodayIsoDate(0),
          evidenceGrade: "B",
          verifiedByUserId: rev1.id,
          status: "published",
        });
        await assertionReviewService.submitForReview(rev1.actor, { assertionId: v1.id });
        await assertionReviewService.recordReviewDecision(rev2.actor, {
          assertionId: v1.id,
          decision: "approve",
          notes: "[DEMO] تایید اولیه نسخه ۱",
        });
        await verificationService.verifyAssertion(rev1.actor, {
          assertionId: v1.id,
          clinicalReviewNotes: "[DEMO] تایید بالینی نسخه ۱",
        });
        await publishingService.publishAssertion(admin.actor, { assertionId: v1.id });

        // Create v2 under the SAME assertionRootId
        const v2 = await assertionReviewService.createDraftAssertion(rev1.actor, {
          assertionRootId: v1.assertionRootId,
          versionNumber: 2,
          previousVersionId: v1.id,
          ...pillarFk,
          assertionType: spec.assertionType,
          assertionKey: spec.assertionKey,
          statementText: spec.statementText,
          validUntilDate,
        });
        await db.insert(schema.pocketAssertionCitations).values({
          assertionId: v2.id,
          sourceId,
          locationReference: "Demo Sec 2.0",
          accessedAt: daysFromTodayIsoDate(0),
          evidenceGrade: "A",
          verifiedByUserId: rev1.id,
          status: "published",
        });
        await assertionReviewService.submitForReview(rev1.actor, { assertionId: v2.id });
        await assertionReviewService.recordReviewDecision(rev2.actor, {
          assertionId: v2.id,
          decision: "approve",
          notes: "[DEMO] تایید اولیه نسخه ۲",
        });
        await verificationService.verifyAssertion(rev1.actor, {
          assertionId: v2.id,
          clinicalReviewNotes: "[DEMO] تایید بالینی نسخه ۲",
        });
        await publishingService.publishAssertion(admin.actor, { assertionId: v2.id });

        createdAssertionIds.set(`${spec.scenarioId}-v1`, v1.id);
        createdAssertionIds.set(spec.scenarioId, v2.id);
        assertionsCreated += 2;
        continue;
      }

      // Create draft assertion via real service
      const draft = await assertionReviewService.createDraftAssertion(rev1.actor, {
        ...pillarFk,
        assertionType: spec.assertionType,
        assertionKey: spec.assertionKey,
        statementText: spec.statementText,
        validUntilDate,
      });

      await db.insert(schema.pocketAssertionCitations).values({
        assertionId: draft.id,
        sourceId,
        locationReference: `Demo Ref ${spec.scenarioId}`,
        accessedAt: daysFromTodayIsoDate(0),
        evidenceGrade: spec.scenarioId === "POCKET-DEMO-025" ? "C" : "A",
        verifiedByUserId: rev1.id,
        status: spec.targetOutcome.startsWith("published_") ? "published" : "draft",
      });

      createdAssertionIds.set(spec.scenarioId, draft.id);
      assertionsCreated += 1;

      if (spec.targetOutcome === "draft") {
        continue;
      }

      await assertionReviewService.submitForReview(rev1.actor, {
        assertionId: draft.id,
        notes: `[DEMO] ارسال برای بررسی ${spec.scenarioId}`,
      });

      if (spec.targetOutcome === "in_review") {
        continue;
      }

      await assertionReviewService.recordReviewDecision(rev2.actor, {
        assertionId: draft.id,
        decision: "approve",
        notes: `[DEMO] تایید مرور اولیه ${spec.scenarioId}`,
      });

      if (spec.targetOutcome === "reviewed") {
        continue;
      }

      if (spec.targetOutcome === "retired_historical") {
        // Retire assertion (not exposed as public service transition; controlled state setup)
        await assertionReviewStore.updateStatus(draft.id, "retired");
        await assertionReviewStore.insertAuditLog({
          assertionId: draft.id,
          actorUserId: admin.id,
          action: "retired",
          previousStatus: "reviewed",
          newStatus: "retired",
          clinicalNotes: "[DEMO] بازنشسته‌سازی تاریخی برای سناریوی retired",
        });
        continue;
      }

      if (spec.targetOutcome === "reviewed_with_rejection_disagreement") {
        await verificationService.verifyAssertion(rev1.actor, {
          assertionId: draft.id,
          clinicalReviewNotes: "[DEMO] تایید داور اول",
        });
        await verificationService.rejectAssertionVerification(rev2.actor, {
          assertionId: draft.id,
          clinicalReviewNotes: "[DEMO] رد بالینی داور دوم - ایجاد اختلاف‌نظر فعال",
        });
        continue;
      }

      if (spec.targetOutcome === "reviewed_with_expired_cred_vote") {
        // Grant a temporary active credential to revExpired? No, use revPostPub or insert vote?
        // Instead, verify with rev1 (or a dedicated user) — here we use revPostPub BEFORE expiry, then expire!
        // Note: revPostPub is used for POCKET-DEMO-030 too, so both share the post-expiry state cleanly.
        await verificationService.verifyAssertion(revPostPub.actor, {
          assertionId: draft.id,
          clinicalReviewNotes: "[DEMO] رای ثبت‌شده پیش از انقضای پروانه",
        });
        continue;
      }

      if (spec.targetOutcome === "verified_single_quorum_short") {
        await verificationService.verifyAssertion(rev1.actor, {
          assertionId: draft.id,
          clinicalReviewNotes: "[DEMO] تنها ۱ تایید ثبت شده (کمتر از حدنصاب ۲)",
        });
        continue;
      }

      if (spec.targetOutcome === "verified_ready_for_publish") {
        await verificationService.verifyAssertion(rev1.actor, {
          assertionId: draft.id,
          clinicalReviewNotes: "[DEMO] تایید بالینی داور اول",
        });
        await verificationService.verifyAssertion(rev2.actor, {
          assertionId: draft.id,
          clinicalReviewNotes: "[DEMO] تایید بالینی داور دوم",
        });
        continue;
      }

      // Remaining outcomes require publishing!
      if (spec.targetOutcome === "published_post_pub_cred_expired") {
        await verificationService.verifyAssertion(rev1.actor, {
          assertionId: draft.id,
          clinicalReviewNotes: "[DEMO] تایید داور اول (فعال)",
        });
        await verificationService.verifyAssertion(revPostPub.actor, {
          assertionId: draft.id,
          clinicalReviewNotes: "[DEMO] تایید داور دوم پیش از انقضای پروانه",
        });
        await publishingService.publishAssertion(admin.actor, {
          assertionId: draft.id,
          notes: "[DEMO] انتشار پیش از انقضای پروانه داور دوم",
        });
        continue;
      }

      // Standard 2-reviewer verification (satisfies both quorum=1 and quorum=2)
      await verificationService.verifyAssertion(rev1.actor, {
        assertionId: draft.id,
        clinicalReviewNotes: `[DEMO] تایید بالینی ۱ برای ${spec.scenarioId}`,
      });
      await verificationService.verifyAssertion(rev2.actor, {
        assertionId: draft.id,
        clinicalReviewNotes: `[DEMO] تایید بالینی ۲ برای ${spec.scenarioId}`,
      });

      if (spec.targetOutcome === "published_mixed_valid_invalid") {
        // Also add a vote from revPostPub (whose credential will be expired at end of run)
        await verificationService.verifyAssertion(revPostPub.actor, {
          assertionId: draft.id,
          clinicalReviewNotes: "[DEMO] تایید داور سوم (پروانه این داور منقضی خواهد شد)",
        });
      }

      await publishingService.publishAssertion(admin.actor, {
        assertionId: draft.id,
        notes: `[DEMO] انتشار ${spec.scenarioId}`,
      });

      // Post-publish governance overlays
      if (spec.targetOutcome === "published_override_active") {
        await safetyOverrideService.activateOverride(admin.actor, {
          targetEntityType: "assertion",
          targetEntityId: draft.id,
          reason: "[DEMO] فعال‌سازی Safety Override جهت مسدودسازی نمایش به مصرف‌کننده",
        });
      } else if (spec.targetOutcome === "published_override_cleared") {
        const ov = await safetyOverrideService.activateOverride(admin.actor, {
          targetEntityType: "assertion",
          targetEntityId: draft.id,
          reason: "[DEMO] فعال‌سازی موقت Override",
        });
        await safetyOverrideService.clearOverride(admin.actor, {
          overrideId: ov.override.id,
          reason: "[DEMO] رفع Override پس از بازبینی ایمنی",
        });
      } else if (spec.targetOutcome === "published_override_history") {
        const ov1 = await safetyOverrideService.activateOverride(admin.actor, {
          targetEntityType: "assertion",
          targetEntityId: draft.id,
          reason: "[DEMO] مرحله ۱: فعال‌سازی اولیه Override",
        });
        await safetyOverrideService.clearOverride(admin.actor, {
          overrideId: ov1.override.id,
          reason: "[DEMO] مرحله ۲: رفع موقت Override",
        });
        await safetyOverrideService.activateOverride(admin.actor, {
          targetEntityType: "assertion",
          targetEntityId: draft.id,
          reason: "[DEMO] مرحله ۳: فعال‌سازی مجدد Override",
        });
      } else if (spec.targetOutcome === "published_conflict_active") {
        const healthyRef = createdAssertionIds.get("POCKET-DEMO-013");
        if (healthyRef) {
          await verificationService.recordClinicalConflict(rev3.actor, {
            assertionAId: draft.id,
            assertionBId: healthyRef,
            conflictSubject: `[DEMO] تعارض بالینی آزمایشی ${spec.scenarioId}`,
            discrepancyDescription:
              "[DEMO] اختلاف گزارش‌شده بین دو Assertion جهت تست مسدودسازی خودکار در Consumption و Search.",
          });
        }
      }
    }

    // Finally, expire revPostPub's credential AFTER post-publication assertions were published!
    await db
      .update(schema.pocketClinicalReviewerCredentials)
      .set({ licenseExpiresAt: daysFromTodayDate(-5) })
      .where(eq(schema.pocketClinicalReviewerCredentials.userId, revPostPub.id));

    // Helper for idempotent creation & publication of clinical assertions via real domain services
    const sourceIdsList = [...sourceMap.values()];
    let srcCursor = 0;
    const nextSourcePair = (): [string, string] => {
      const s1 = sourceIdsList[srcCursor % sourceIdsList.length]!;
      const s2 = sourceIdsList[(srcCursor + 1) % sourceIdsList.length]!;
      srcCursor += 1;
      return [s1, s2];
    };

    async function ensurePublishedAssertion(params: {
      assertionKey: string;
      pillarFk: {
        drugId?: string | null;
        diseaseId?: string | null;
        treatmentId?: string | null;
        emergencyId?: string | null;
      };
      assertionType: string;
      statementText: string;
      evidenceGrade?: string;
      multiSource?: boolean;
    }): Promise<string> {
      const existing = await db
        .select({ id: schema.pocketScientificAssertions.id })
        .from(schema.pocketScientificAssertions)
        .where(eq(schema.pocketScientificAssertions.assertionKey, params.assertionKey))
        .limit(1);

      if (existing.length > 0 && existing[0]) {
        return existing[0].id;
      }

      const draft = await assertionReviewService.createDraftAssertion(rev1.actor, {
        ...params.pillarFk,
        assertionType: params.assertionType,
        assertionKey: params.assertionKey,
        statementText: params.statementText,
        validUntilDate: daysFromTodayIsoDate(365),
      });

      const [s1, s2] = nextSourcePair();
      await db.insert(schema.pocketAssertionCitations).values({
        assertionId: draft.id,
        sourceId: s1,
        locationReference: `Synthetic Sec ${params.assertionKey}`,
        accessedAt: daysFromTodayIsoDate(0),
        evidenceGrade: params.evidenceGrade ?? "A",
        verifiedByUserId: rev1.id,
        status: "published",
      });
      if (params.multiSource) {
        await db.insert(schema.pocketAssertionCitations).values({
          assertionId: draft.id,
          sourceId: s2,
          locationReference: `Synthetic Corroboration ${params.assertionKey}`,
          accessedAt: daysFromTodayIsoDate(0),
          evidenceGrade: "B",
          verifiedByUserId: rev2.id,
          status: "published",
        });
      }

      await assertionReviewService.submitForReview(rev1.actor, {
        assertionId: draft.id,
        notes: `ارسال خودکار ${params.assertionKey}`,
      });
      await assertionReviewService.recordReviewDecision(rev2.actor, {
        assertionId: draft.id,
        decision: "approve",
        notes: `تایید مرور ${params.assertionKey}`,
      });
      await verificationService.verifyAssertion(rev1.actor, {
        assertionId: draft.id,
        clinicalReviewNotes: `تایید بالینی ۱ (${params.assertionKey})`,
      });
      await verificationService.verifyAssertion(rev2.actor, {
        assertionId: draft.id,
        clinicalReviewNotes: `تایید بالینی ۲ (${params.assertionKey})`,
      });
      await publishingService.publishAssertion(admin.actor, {
        assertionId: draft.id,
        notes: `انتشار محیط آزمایشی لوکال (${params.assertionKey})`,
      });

      assertionsCreated += 1;
      return draft.id;
    }

    // 1. Seed full assertion-backed Drug Monographs (MOA, Dosing + Renal/Hepatic, Safety, Monitoring, Counseling, Toxicity)
    const drugDosingAssertionMap = new Map<string, string>();
    for (const d of DEMO_DRUGS) {
      const drugId = pillars.drugs.get(d.slug);
      if (!drugId || d.status !== "published") continue;

      const shortSlug = d.slug.replace(`${DEMO_PREFIX}drug-`, "");
      await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}drug-${shortSlug}-moa`,
        pillarFk: { drugId },
        assertionType: "mechanism_of_action",
        statementText: `${d.mechanismOfAction}`,
      });

      const dosingAssertionId = await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}drug-${shortSlug}-dosing`,
        pillarFk: { drugId },
        assertionType: "dosing_rule",
        statementText: `دوز بزرگسالان: ${d.standardAdultDoseText}`,
        multiSource: true,
      });
      drugDosingAssertionMap.set(d.slug, dosingAssertionId);

      const safetyAssertionId = await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}drug-${shortSlug}-safety`,
        pillarFk: { drugId },
        assertionType: "safety_warning",
        statementText: `موارد منع مصرف و هشدارهای ایمنی ${d.genericNameFa}: ${d.safetyProfiles.map((s) => s.clinicalTerm).join("؛ ")}.`,
      });

      await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}drug-${shortSlug}-monitoring`,
        pillarFk: { drugId },
        assertionType: "therapeutic_monitoring",
        statementText: `پایش درمانی: ${d.therapeuticMonitoringText}`,
      });

      await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}drug-${shortSlug}-counseling`,
        pillarFk: { drugId },
        assertionType: "counseling_points",
        statementText: `نکات مشاوره‌ای بیمار: ${d.counselingPoints}`,
      });

      await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}drug-${shortSlug}-toxicity`,
        pillarFk: { drugId },
        assertionType: "toxicity_overdose",
        statementText: `مسمومیت و مصرف بیش‌ازحد: ${d.toxicityAndOverdoseText}`,
      });

      // Dosing Rules + Renal + Hepatic (idempotent per drugId)
      const existingDosing = await db
        .select({ id: schema.pocketDrugDosingRules.id })
        .from(schema.pocketDrugDosingRules)
        .where(eq(schema.pocketDrugDosingRules.drugId, drugId))
        .limit(1);

      if (existingDosing.length === 0) {
        const [dosingRow] = await db
          .insert(schema.pocketDrugDosingRules)
          .values({
            drugId,
            assertionId: dosingAssertionId,
            regimenStage: d.dosing.regimenStage,
            administrationModality: d.dosing.administrationModality,
            dosingBasis: d.dosing.dosingBasis,
            doseAmountMin: d.dosing.doseAmountMin,
            doseAmountMax: d.dosing.doseAmountMax,
            doseUnit: d.dosing.doseUnit,
            route: d.dosing.route,
            frequency: d.dosing.frequency,
            maxSingleDoseAmount: d.dosing.maxSingleDoseAmount,
            maxDailyDoseAmount: d.dosing.maxDailyDoseAmount,
            populationTier: d.dosing.populationTier,
            pregnancyTrimester: d.dosing.pregnancyTrimester,
            lactationCompatibility: d.dosing.lactationCompatibility,
            instructionsPersian: d.dosing.instructionsPersian,
            status: "published",
          })
          .returning({ id: schema.pocketDrugDosingRules.id });

        if (dosingRow && d.renal) {
          await db
            .insert(schema.pocketDrugRenalAdjustments)
            .values({
              dosingRuleId: dosingRow.id,
              drugId,
              assertionId: dosingAssertionId,
              metricType: d.renal.metricType,
              tierMinMlMin: d.renal.tierMinMlMin,
              tierMaxMlMin: d.renal.tierMaxMlMin,
              dialysisSetting: d.renal.dialysisSetting,
              adjustmentType: d.renal.adjustmentType,
              adjustedDoseAmount: d.renal.adjustedDoseAmount,
              adjustedDoseUnit: d.renal.adjustedDoseUnit,
              adjustedFrequency: d.renal.adjustedFrequency,
              percentageOfNormalDose: d.renal.percentageOfNormalDose,
              clinicalGuidancePersian: d.renal.clinicalGuidancePersian,
              status: "published",
            })
            .onConflictDoNothing();
        }

        if (dosingRow && d.hepatic) {
          await db
            .insert(schema.pocketDrugHepaticAdjustments)
            .values({
              dosingRuleId: dosingRow.id,
              drugId,
              assertionId: dosingAssertionId,
              childPughClass: d.hepatic.childPughClass,
              adjustmentAction: d.hepatic.adjustmentAction,
              percentageDoseReduction: d.hepatic.percentageDoseReduction,
              clinicalGuidancePersian: d.hepatic.clinicalGuidancePersian,
              status: "published",
            })
            .onConflictDoNothing();
        }
      }

      // Safety Profiles (idempotent per drugId)
      const existingSafety = await db
        .select({ id: schema.pocketDrugSafetyProfiles.id })
        .from(schema.pocketDrugSafetyProfiles)
        .where(eq(schema.pocketDrugSafetyProfiles.drugId, drugId))
        .limit(1);

      if (existingSafety.length === 0) {
        for (const sp of d.safetyProfiles) {
          await db.insert(schema.pocketDrugSafetyProfiles).values({
            drugId,
            assertionId: safetyAssertionId,
            profileType: sp.profileType,
            clinicalTerm: sp.clinicalTerm,
            severity: sp.severity,
            incidencePercentageMin: sp.incidencePercentageMin ?? null,
            incidencePercentageMax: sp.incidencePercentageMax ?? null,
            clinicalManagementNotes: sp.clinicalManagementNotes,
            status: "published",
          });
        }
      }
    }

    // 2. Seed assertion-backed Disease sections
    for (const dis of DEMO_DISEASES) {
      const diseaseId = pillars.diseases.get(dis.slug);
      if (!diseaseId || dis.status !== "published") continue;
      const shortSlug = dis.slug.replace(`${DEMO_PREFIX}disease-`, "");

      await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}dis-${shortSlug}-def`,
        pillarFk: { diseaseId },
        assertionType: "general_info",
        statementText: `${dis.titleFa} (${dis.icd10Code}): ${dis.definition}`,
        multiSource: true,
      });
      await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}dis-${shortSlug}-patho`,
        pillarFk: { diseaseId },
        assertionType: "pathophysiology",
        statementText: `پاتوفیزیولوژی ${dis.titleFa}: ${dis.pathophysiology}`,
      });
      await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}dis-${shortSlug}-pearls`,
        pillarFk: { diseaseId },
        assertionType: "safety_warning",
        statementText: `نکات بالینی و ایمنی: ${dis.clinicalPearls}`,
      });
    }

    // 3. Seed assertion-backed Treatment sections
    for (const tr of DEMO_TREATMENTS) {
      const treatmentId = pillars.treatments.get(tr.slug);
      if (!treatmentId || tr.status !== "published") continue;
      const shortSlug = tr.slug.replace(`${DEMO_PREFIX}treatment-`, "");

      await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}trt-${shortSlug}-strat`,
        pillarFk: { treatmentId },
        assertionType: "general_info",
        statementText: `استراتژی درمانی ${tr.titleFa}: ${tr.pharmacologicalStrategy}`,
        multiSource: true,
      });
      await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}trt-${shortSlug}-eff`,
        pillarFk: { treatmentId },
        assertionType: "dosing_rule",
        statementText: `پایش اثربخشی: ${tr.efficacyMonitoring}`,
      });
      await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}trt-${shortSlug}-safe`,
        pillarFk: { treatmentId },
        assertionType: "safety_warning",
        statementText: `پایش ایمنی: ${tr.safetyMonitoring}`,
      });
    }

    // 4. Seed assertion-backed Emergency protocols, steps, and medications
    for (const em of DEMO_EMERGENCIES) {
      const emergencyId = pillars.emergencies.get(em.slug);
      if (!emergencyId || em.status !== "published") continue;
      const shortSlug = em.slug.replace(`${DEMO_PREFIX}emergency-`, "");

      const protocolAssertionId = await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}em-${shortSlug}-proto`,
        pillarFk: { emergencyId },
        assertionType: "emergency_protocol",
        statementText: `پروتکل تریاژ فوری ${em.titleFa}: ${em.immediateTriageGuidance}`,
        multiSource: true,
      });

      const medAssertionId = await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}em-${shortSlug}-med`,
        pillarFk: { emergencyId },
        assertionType: "emergency_medication",
        statementText: `دارودرمانی اورژانس ${em.titleFa}: ارجاع و Escalation — ${em.referralAndEscalationCriteria}`,
      });

      const existingSteps = await db
        .select({ id: schema.pocketEmergencySteps.id })
        .from(schema.pocketEmergencySteps)
        .where(eq(schema.pocketEmergencySteps.emergencyId, emergencyId))
        .limit(1);

      if (existingSteps.length === 0) {
        for (const st of em.steps) {
          await db
            .insert(schema.pocketEmergencySteps)
            .values({
              emergencyId,
              assertionId: protocolAssertionId,
              stepOrder: st.stepOrder,
              actionTitle: st.actionTitle,
              actionDetails: st.actionDetails,
              targetTimeWindowMinutes: st.targetTimeWindowMinutes,
              isCriticalImmediate: st.isCriticalImmediate,
              status: "published",
            })
            .onConflictDoNothing();
        }
      }

      const existingMeds = await db
        .select({ id: schema.pocketEmergencyMedications.id })
        .from(schema.pocketEmergencyMedications)
        .where(eq(schema.pocketEmergencyMedications.emergencyId, emergencyId))
        .limit(1);

      if (existingMeds.length === 0) {
        for (const m of em.meds) {
          const drugId = pillars.drugs.get(m.drugSlug);
          if (!drugId) continue;
          await db.insert(schema.pocketEmergencyMedications).values({
            emergencyId,
            drugId,
            assertionId: medAssertionId,
            stepOrder: m.stepOrder,
            doseAmount: m.doseAmount,
            doseUnit: m.doseUnit,
            route: m.route,
            administrationRate: m.administrationRate,
            dilutionInstructions: m.dilutionInstructions,
            maxEmergencyDose: m.maxEmergencyDose,
            criticalPrecautions: m.criticalPrecautions,
            status: "published",
          });
        }
      }
    }

    // 5. Seed Clinical Relationships (Drug-Disease, Disease-Treatment, Treatment-Drugs, Drug Interactions)
    for (const link of DEMO_DRUG_DISEASE_LINKS) {
      const drugId = pillars.drugs.get(link.drugSlug);
      const diseaseId = pillars.diseases.get(link.diseaseSlug);
      if (!drugId || !diseaseId) continue;
      await db
        .insert(schema.pocketDrugDiseaseLinks)
        .values({
          drugId,
          diseaseId,
          assertionId: drugDosingAssertionMap.get(link.drugSlug) ?? null,
          relationshipType: link.relationshipType,
          clinicalNotes: link.clinicalNotes,
        })
        .onConflictDoNothing();
    }

    for (const link of DEMO_DISEASE_TREATMENT_LINKS) {
      const diseaseId = pillars.diseases.get(link.diseaseSlug);
      const treatmentId = pillars.treatments.get(link.treatmentSlug);
      if (!diseaseId || !treatmentId) continue;
      await db
        .insert(schema.pocketDiseaseTreatmentLinks)
        .values({
          diseaseId,
          treatmentId,
          lineOfTherapy: link.lineOfTherapy,
          isStandardOfCare: link.isStandardOfCare,
          clinicalNotes: link.clinicalNotes,
        })
        .onConflictDoNothing();
    }

    for (const td of DEMO_TREATMENT_DRUGS) {
      const treatmentId = pillars.treatments.get(td.treatmentSlug);
      const drugId = pillars.drugs.get(td.drugSlug);
      if (!treatmentId || !drugId) continue;
      const existingTd = await db
        .select({ id: schema.pocketTreatmentDrugs.id })
        .from(schema.pocketTreatmentDrugs)
        .where(and(eq(schema.pocketTreatmentDrugs.treatmentId, treatmentId), eq(schema.pocketTreatmentDrugs.drugId, drugId)))
        .limit(1);
      if (existingTd.length === 0) {
        await db.insert(schema.pocketTreatmentDrugs).values({
          treatmentId,
          drugId,
          assertionId: drugDosingAssertionMap.get(td.drugSlug) ?? null,
          lineOfTherapy: td.lineOfTherapy,
          priorityOrder: td.priorityOrder,
          dosingSummary: td.dosingSummary,
          clinicalNotes: td.clinicalNotes,
        });
      }
    }

    for (const inter of DEMO_DRUG_INTERACTIONS) {
      const id1 = pillars.drugs.get(inter.drug1Slug);
      const id2 = pillars.drugs.get(inter.drug2Slug);
      const precipitantId = pillars.drugs.get(inter.precipitantSlug);
      const objectId = pillars.drugs.get(inter.objectSlug);
      if (!id1 || !id2) continue;

      const [drugAId, drugBId] = id1 < id2 ? [id1, id2] : [id2, id1];
      const slugA = id1 < id2 ? inter.drug1Slug : inter.drug2Slug;
      const slugB = id1 < id2 ? inter.drug2Slug : inter.drug1Slug;
      const shortA = slugA.replace(`${DEMO_PREFIX}drug-`, "");
      const shortB = slugB.replace(`${DEMO_PREFIX}drug-`, "");

      const interAssertionId = await ensurePublishedAssertion({
        assertionKey: `${DEMO_PREFIX}inter-${shortA}-${shortB}`,
        pillarFk: { drugId: drugAId },
        assertionType: "interaction",
        statementText: `تداخل دارویی (${inter.severity}): ${inter.clinicalConsequencePersian} — اقدام: ${inter.managementActionPersian}`,
      });

      await db
        .insert(schema.pocketDrugInteractions)
        .values({
          drugAId,
          drugBId,
          assertionId: interAssertionId,
          precipitantDrugId: precipitantId ?? null,
          objectDrugId: objectId ?? null,
          severity: inter.severity,
          mechanismType: inter.mechanismType,
          clinicalConsequencePersian: inter.clinicalConsequencePersian,
          managementActionPersian: inter.managementActionPersian,
          status: "published",
        })
        .onConflictDoNothing();
    }

    // 6. Seed a Resolved Clinical Conflict example (in addition to active conflicts)
    const a1 = createdAssertionIds.get("POCKET-DEMO-014");
    const a2 = createdAssertionIds.get("POCKET-DEMO-015");
    if (a1 && a2) {
      const existingConflict = await db
        .select({ id: schema.pocketClinicalConflicts.id })
        .from(schema.pocketClinicalConflicts)
        .where(
          or(
            and(eq(schema.pocketClinicalConflicts.assertionAId, a1), eq(schema.pocketClinicalConflicts.assertionBId, a2)),
            and(eq(schema.pocketClinicalConflicts.assertionAId, a2), eq(schema.pocketClinicalConflicts.assertionBId, a1)),
          ),
        )
        .limit(1);

      if (existingConflict.length === 0) {
        const recorded = await verificationService.recordClinicalConflict(rev3.actor, {
          assertionAId: a1,
          assertionBId: a2,
          conflictSubject: "[DEMO] تعارض حل‌شده آزمایشی (Resolved Conflict)",
          discrepancyDescription: "[DEMO] اختلاف آزمایشی که پس از بررسی توسط مدیر کل سیستم حل‌وفصل شده است.",
        });
        await verificationService.resolveConflict(admin.actor, {
          conflictId: recorded.id,
          outcome: "resolved",
          resolutionNotes: "[DEMO] تعارض پس از تطبیق شواهد آزمایشی حل‌وفصل گردید.",
        });
      }
    }

    // 7. Seed a Synthetic Draft Session & Release record for audit/release completeness
    const existingRelease = await db
      .select({ id: schema.pocketReleases.id })
      .from(schema.pocketReleases)
      .where(eq(schema.pocketReleases.versionNumber, 9001))
      .limit(1);
    if (existingRelease.length === 0) {
      const [session] = await db
        .insert(schema.pocketDraftSessions)
        .values({
          title: "بسته انتشار آزمایشی جامع Pocket",
          baseReleaseVersion: 0,
          status: "published",
          createdBy: rev1.id,
          reviewedBy: admin.id,
          reviewedAt: new Date(),
          reviewNotes: "تایید جهت دمو لوکال",
        })
        .returning({ id: schema.pocketDraftSessions.id });

      if (session) {
        await db.insert(schema.pocketReleases).values({
          versionNumber: 9001,
          draftSessionId: session.id,
          schemaVersion: 1,
          manifestChecksum: "0000000000000000000000000000000000000000000000000000000000009001",
          manifest: {
            dataset: "synthetic_dataset",
            environment: "local_demo_only",
            drugs: DEMO_DRUGS.length,
            diseases: DEMO_DISEASES.length,
            treatments: DEMO_TREATMENTS.length,
            emergencies: DEMO_EMERGENCIES.length,
          },
          changesSummary: {
            note: "Synthetic local demo dataset release — NOT for clinical use",
          },
          isRollback: false,
          publishedBy: admin.id,
        });
      }
    }

    console.log("-------------------------------------------------------------------");
    console.log("  AVANA Pocket Demo Seed Completed");
    console.log(`  Demo Users: ${users.size}`);
    console.log(`  Demo Pillars: ${DEMO_DRUGS.length} drugs, ${DEMO_DISEASES.length} diseases, ${DEMO_TREATMENTS.length} treatments, ${DEMO_EMERGENCIES.length} emergencies`);
    console.log(`  Assertions Created: ${assertionsCreated}, Existing Skipped: ${assertionsSkipped}`);
    console.log("-------------------------------------------------------------------");
  } finally {
    await close();
  }
}

async function runCleanup(): Promise<void> {
  const dbUrl = resolveAndValidateLocalDbUrl();
  const { db, close } = createDbClient(dbUrl);

  try {
    await verifyLivePostgresIdentity(db);

    const demoUsers = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(like(schema.users.email, `${DEMO_PREFIX}%${DEMO_EMAIL_DOMAIN}`));
    const demoUserIds = demoUsers.map((u) => u.id);

    const demoDrugs = await db
      .select({ id: schema.pocketDrugs.id })
      .from(schema.pocketDrugs)
      .where(like(schema.pocketDrugs.slug, `${DEMO_PREFIX}%`));
    const demoDrugIds = demoDrugs.map((d) => d.id);

    const demoDiseases = await db
      .select({ id: schema.pocketDiseases.id })
      .from(schema.pocketDiseases)
      .where(like(schema.pocketDiseases.slug, `${DEMO_PREFIX}%`));
    const demoDiseaseIds = demoDiseases.map((d) => d.id);

    const demoTreatments = await db
      .select({ id: schema.pocketTreatments.id })
      .from(schema.pocketTreatments)
      .where(like(schema.pocketTreatments.slug, `${DEMO_PREFIX}%`));
    const demoTreatmentIds = demoTreatments.map((t) => t.id);

    const demoEmergencies = await db
      .select({ id: schema.pocketEmergencies.id })
      .from(schema.pocketEmergencies)
      .where(like(schema.pocketEmergencies.slug, `${DEMO_PREFIX}%`));
    const demoEmergencyIds = demoEmergencies.map((e) => e.id);

    const demoAssertions = await db
      .select({ id: schema.pocketScientificAssertions.id })
      .from(schema.pocketScientificAssertions)
      .where(like(schema.pocketScientificAssertions.assertionKey, `${DEMO_PREFIX}%`));
    const demoAssertionIds = demoAssertions.map((a) => a.id);

    const allTargetEntityIds = [
      ...demoAssertionIds,
      ...demoDrugIds,
      ...demoDiseaseIds,
      ...demoTreatmentIds,
      ...demoEmergencyIds,
    ];

    await db.transaction(async (tx) => {
      if (allTargetEntityIds.length > 0) {
        await tx
          .delete(schema.pocketSafetyOverrides)
          .where(inArray(schema.pocketSafetyOverrides.targetEntityId, allTargetEntityIds));

        await tx
          .delete(schema.pocketEntityVersionRegistry)
          .where(inArray(schema.pocketEntityVersionRegistry.aggregateId, allTargetEntityIds));

        await tx
          .delete(schema.pocketOutbox)
          .where(inArray(schema.pocketOutbox.aggregateId, allTargetEntityIds));
      }

      if (demoAssertionIds.length > 0) {
        await tx
          .delete(schema.pocketClinicalConflicts)
          .where(
            or(
              inArray(schema.pocketClinicalConflicts.assertionAId, demoAssertionIds),
              inArray(schema.pocketClinicalConflicts.assertionBId, demoAssertionIds),
            ),
          );

        await tx
          .delete(schema.pocketAssertionAuditLog)
          .where(inArray(schema.pocketAssertionAuditLog.assertionId, demoAssertionIds));

        // Break linear parent chain before deleting verifications (fk_verif_parent_same_assertion_reviewer ON DELETE RESTRICT)
        await tx
          .update(schema.pocketAssertionVerifications)
          .set({ parentVerificationId: null })
          .where(inArray(schema.pocketAssertionVerifications.assertionId, demoAssertionIds));

        await tx
          .delete(schema.pocketAssertionVerifications)
          .where(inArray(schema.pocketAssertionVerifications.assertionId, demoAssertionIds));

        await tx
          .delete(schema.pocketAssertionCitations)
          .where(inArray(schema.pocketAssertionCitations.assertionId, demoAssertionIds));

        await tx
          .delete(schema.pocketDrugInteractions)
          .where(inArray(schema.pocketDrugInteractions.assertionId, demoAssertionIds));

        await tx
          .delete(schema.pocketDrugSafetyProfiles)
          .where(inArray(schema.pocketDrugSafetyProfiles.assertionId, demoAssertionIds));

        await tx
          .delete(schema.pocketDrugDosingRules)
          .where(inArray(schema.pocketDrugDosingRules.assertionId, demoAssertionIds));

        await tx
          .delete(schema.pocketEmergencySteps)
          .where(inArray(schema.pocketEmergencySteps.assertionId, demoAssertionIds));

        await tx
          .delete(schema.pocketEmergencyMedications)
          .where(inArray(schema.pocketEmergencyMedications.assertionId, demoAssertionIds));

        await tx
          .delete(schema.pocketDrugDiseaseLinks)
          .where(inArray(schema.pocketDrugDiseaseLinks.assertionId, demoAssertionIds));

        await tx
          .delete(schema.pocketTreatmentDrugs)
          .where(inArray(schema.pocketTreatmentDrugs.assertionId, demoAssertionIds));

        // Break self-referencing previous_version_id before deleting assertions
        await tx
          .update(schema.pocketScientificAssertions)
          .set({ previousVersionId: null })
          .where(inArray(schema.pocketScientificAssertions.id, demoAssertionIds));

        await tx
          .delete(schema.pocketScientificAssertions)
          .where(inArray(schema.pocketScientificAssertions.id, demoAssertionIds));
      }

      if (demoDiseaseIds.length > 0) {
        await tx
          .delete(schema.pocketDiseaseTreatmentLinks)
          .where(inArray(schema.pocketDiseaseTreatmentLinks.diseaseId, demoDiseaseIds));
      }

      await tx
        .delete(schema.pocketReleases)
        .where(eq(schema.pocketReleases.versionNumber, 9001));

      await tx
        .delete(schema.pocketDraftSessions)
        .where(like(schema.pocketDraftSessions.title, "[DEMO%"));

      if (demoDrugIds.length > 0) {
        await tx
          .delete(schema.pocketDrugs)
          .where(inArray(schema.pocketDrugs.id, demoDrugIds));
      }
      if (demoDiseaseIds.length > 0) {
        await tx
          .delete(schema.pocketDiseases)
          .where(inArray(schema.pocketDiseases.id, demoDiseaseIds));
      }
      if (demoTreatmentIds.length > 0) {
        await tx
          .delete(schema.pocketTreatments)
          .where(inArray(schema.pocketTreatments.id, demoTreatmentIds));
      }
      if (demoEmergencyIds.length > 0) {
        await tx
          .delete(schema.pocketEmergencies)
          .where(inArray(schema.pocketEmergencies.id, demoEmergencyIds));
      }

      await tx
        .delete(schema.pocketSources)
        .where(like(schema.pocketSources.code, `${DEMO_PREFIX}%`));

      if (demoUserIds.length > 0) {
        const creds = await tx
          .select({ id: schema.pocketClinicalReviewerCredentials.id })
          .from(schema.pocketClinicalReviewerCredentials)
          .where(inArray(schema.pocketClinicalReviewerCredentials.userId, demoUserIds));
        const credIds = creds.map((c) => c.id);
        if (credIds.length > 0) {
          await tx
            .delete(schema.pocketReviewerCredentialEvents)
            .where(inArray(schema.pocketReviewerCredentialEvents.credentialId, credIds));
        }

        await tx
          .delete(schema.pocketClinicalReviewerCredentials)
          .where(inArray(schema.pocketClinicalReviewerCredentials.userId, demoUserIds));

        await tx.delete(schema.users).where(inArray(schema.users.id, demoUserIds));
      }
    });

    console.log("-------------------------------------------------------------------");
    console.log("  AVANA Pocket Demo Cleanup Completed");
    console.log(`  Removed Assertions: ${demoAssertionIds.length}`);
    console.log(`  Removed Pillars: ${demoDrugIds.length + demoDiseaseIds.length + demoTreatmentIds.length + demoEmergencyIds.length}`);
    console.log(`  Removed Demo Users: ${demoUserIds.length}`);
    console.log("-------------------------------------------------------------------");
  } finally {
    await close();
  }
}

const isCleanup = process.argv.includes("--cleanup");
(isCleanup ? runCleanup() : runSeed()).catch((err: unknown) => {
  console.error("[Pocket Demo Script Error]", err);
  process.exit(1);
});
