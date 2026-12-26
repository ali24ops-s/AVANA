/**
 * Drizzle-backed implementations of SessionStore and UserStore.
 *
 * These implement the store interfaces defined in session-store.ts and
 * user-store.ts. They are wired at the production composition root
 * (composeProduction.ts) and are NOT imported by services directly.
 *
 * Date handling: PostgreSQL timestamptz values are mapped to ISO strings
 * on read to match the domain shape expected by in-memory stores.
 */

import { eq, and, desc, sql, isNull, gt, ne, inArray } from "drizzle-orm";
import type { DbClient } from "@avana/database/client";
import {
  users,
  sessions,
  userDevices,
  authenticationAttempts,
  emailVerificationCodes,
  passwordResetTokens,
  auditLogs,
  organizationMemberships,
  protectedPackLicenses,
} from "@avana/database/schema";
import type { SessionRecord, SessionStore } from "./session-store.js";
import type {
  DeviceStore,
  RegisterDeviceInput,
  RecordAttemptInput,
  DeviceSessionTakeoverResult,
} from "./device-store.js";
import { resolveCanonicalDeviceId } from "./device-service.js";
import type { UserRecord, UserStore } from "./user-store.js";
import type {
  EmailVerificationCodeRecord,
  EmailVerificationStore,
} from "./email-verification-store.js";
import type {
  PasswordResetTokenRecord,
  PasswordResetStore,
} from "./password-reset-store.js";
import {
  resolveEffectiveRole,
  DomainError,
  getPhoneLookupVariants,
  type Role,
  type UserId,
  type VerifiedIdentity,
  type DeviceType,
  type UserDevice,
  type AuthenticationAttempt,
} from "@avana/domain";
import { randomUUID } from "node:crypto";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toISOStringSafe(val: unknown): string | null {
  if (val == null) return null;
  if (val instanceof Date) return val.toISOString();
  if (typeof val === "string") return val;
  try {
    return new Date(val as string | number).toISOString();
  } catch {
    return String(val);
  }
}

/**
 * Map a database session row to the SessionRecord domain shape.
 * Converts Date objects to ISO strings for consistency with in-memory stores.
 */
function toSessionRecord(row: {
  id: string;
  userId: string;
  tokenHash: string;
  deviceId?: string | null;
  expiresAt: Date | string;
  revokedAt?: Date | string | null;
  revocationReason?: string | null;
  lastUsedAt?: Date | string | null;
  createdAt: Date | string;
}): SessionRecord {
  return {
    id: row.id,
    userId: row.userId as UserId,
    tokenHash: row.tokenHash,
    deviceId: row.deviceId ?? null,
    expiresAt: toISOStringSafe(row.expiresAt) || new Date().toISOString(),
    revokedAt: toISOStringSafe(row.revokedAt),
    revocationReason: row.revocationReason ?? null,
    lastUsedAt: toISOStringSafe(row.lastUsedAt),
    createdAt: toISOStringSafe(row.createdAt) || new Date().toISOString(),
  };
}

function toUserDevice(row: {
  id: string;
  userId: string;
  deviceId: string;
  deviceType: string;
  deviceName: string | null;
  userAgent: string | null;
  lastIp: string | null;
  firstSeenAt: Date | string;
  lastSeenAt: Date | string;
  revokedAt?: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}): UserDevice {
  return {
    id: row.id,
    userId: row.userId as UserId,
    deviceId: row.deviceId,
    deviceType: row.deviceType as DeviceType,
    deviceName: row.deviceName,
    userAgent: row.userAgent,
    lastIp: row.lastIp,
    firstSeenAt: toISOStringSafe(row.firstSeenAt) || new Date().toISOString(),
    lastSeenAt: toISOStringSafe(row.lastSeenAt) || new Date().toISOString(),
    revokedAt: toISOStringSafe(row.revokedAt),
    createdAt: toISOStringSafe(row.createdAt) || new Date().toISOString(),
    updatedAt: toISOStringSafe(row.updatedAt) || new Date().toISOString(),
  };
}

/**
 * Map a database user row to the UserRecord domain shape with resolved effective role.
 */
function toUserRecord(
  row: {
    id: string;
    email: string;
    name: string;
    globalRole?: string | null;
    teacherStatus?: string | null;
    phoneNumber?: string | null;
    major?: string | null;
    university?: string | null;
    faculty?: string | null;
    department?: string | null;
    emailVerifiedAt?: Date | string | null;
    phoneVerifiedAt?: Date | string | null;
    createdAt?: Date | string | null;
  },
  effectiveRole: Role = "student",
): UserRecord {
  return {
    id: row.id as UserId,
    email: row.email,
    name: row.name,
    role: effectiveRole,
    globalRole: row.globalRole ?? null,
    teacherStatus: (row.teacherStatus as "pending" | "approved" | "rejected") ?? undefined,
    phoneNumber: row.phoneNumber ?? null,
    major: row.major ?? null,
    university: row.university ?? null,
    faculty: row.faculty ?? null,
    department: row.department ?? null,
    createdAt: toISOStringSafe(row.createdAt),
    emailVerifiedAt: toISOStringSafe(row.emailVerifiedAt),
    emailVerified: row.emailVerifiedAt != null,
    phoneVerifiedAt: toISOStringSafe(row.phoneVerifiedAt),
    phoneVerified: row.phoneVerifiedAt != null,
  };
}

// ---------------------------------------------------------------------------
// DrizzleSessionStore
// ---------------------------------------------------------------------------

export class DrizzleSessionStore implements SessionStore {
  constructor(private readonly db: DbClient) {}

  async insert(values: {
    userId: UserId;
    tokenHash: string;
    expiresAt: string;
    deviceId?: string | null;
  }): Promise<{ id: string }> {
    const [row] = await this.db
      .insert(sessions)
      .values({
        userId: values.userId,
        tokenHash: values.tokenHash,
        deviceId: values.deviceId ?? null,
        expiresAt: new Date(values.expiresAt),
      })
      .returning({ id: sessions.id });

    return { id: row.id };
  }

  async createSessionWithTakeover(values: {
    userId: UserId;
    tokenHash: string;
    expiresAt: string;
    deviceId?: string | null;
    revocationReason?: string;
  }): Promise<{ id: string; revokedCount: number }> {
    const now = new Date();
    const reason = values.revocationReason ?? "session_takeover";

    return await this.db.transaction(async (tx) => {
      // 1. Lock user row to prevent race conditions on concurrent logins
      await tx.execute(
        sql`SELECT id FROM users WHERE id = ${values.userId}::uuid FOR UPDATE`,
      );

      // 2. Revoke all active sessions for this user
      const revoked = await tx
        .update(sessions)
        .set({
          revokedAt: now,
          revocationReason: reason,
        })
        .where(
          and(
            eq(sessions.userId, values.userId),
            sql`${sessions.revokedAt} IS NULL`,
          ),
        )
        .returning({ id: sessions.id });

      // 3. Create the new single active session
      const [newRow] = await tx
        .insert(sessions)
        .values({
          userId: values.userId,
          tokenHash: values.tokenHash,
          deviceId: values.deviceId ?? null,
          expiresAt: new Date(values.expiresAt),
        })
        .returning({ id: sessions.id });

      return {
        id: newRow.id,
        revokedCount: revoked.length,
      };
    });
  }

  async findByTokenHash(tokenHash: string): Promise<SessionRecord | undefined> {
    const row = await this.db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, tokenHash))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toSessionRecord(row);
  }

  async updateLastUsed(id: string, lastUsedAt: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ lastUsedAt: new Date(lastUsedAt) })
      .where(eq(sessions.id, id));
  }

  async extendSession(
    id: string,
    newExpiresAt: string,
    lastUsedAt: string,
  ): Promise<boolean> {
    const res = await this.db
      .update(sessions)
      .set({
        expiresAt: new Date(newExpiresAt),
        lastUsedAt: new Date(lastUsedAt),
      })
      .where(
        and(
          eq(sessions.id, id),
          sql`${sessions.revokedAt} IS NULL`,
          gt(sessions.expiresAt, new Date(lastUsedAt)),
        ),
      )
      .returning({ id: sessions.id });

    return res.length > 0;
  }

  async revoke(id: string, revokedAt: string, reason?: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({
        revokedAt: new Date(revokedAt),
        revocationReason: reason ?? "sign_out",
      })
      .where(eq(sessions.id, id));
  }

  async revokeAllByUser(userId: UserId, revokedAt: string, reason?: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({
        revokedAt: new Date(revokedAt),
        revocationReason: reason ?? "admin_reset",
      })
      .where(
        and(
          eq(sessions.userId, userId),
          sql`${sessions.revokedAt} IS NULL`,
        ),
      );
  }
}

// ---------------------------------------------------------------------------
// DrizzleDeviceStore
// ---------------------------------------------------------------------------

export class DrizzleDeviceStore implements DeviceStore {
  constructor(private readonly db: DbClient) {}

  async findActiveByUserAndDeviceId(
    userId: UserId,
    deviceId: string,
  ): Promise<UserDevice | undefined> {
    const row = await this.db
      .select()
      .from(userDevices)
      .where(
        and(
          eq(userDevices.userId, userId),
          eq(userDevices.deviceId, deviceId),
          sql`${userDevices.revokedAt} IS NULL`,
        ),
      )
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toUserDevice(row);
  }

  async findActiveByUser(userId: UserId): Promise<UserDevice[]> {
    const rows = await this.db
      .select()
      .from(userDevices)
      .where(
        and(
          eq(userDevices.userId, userId),
          sql`${userDevices.revokedAt} IS NULL`,
        ),
      );

    return rows.map(toUserDevice);
  }

  async listAllByUser(userId: UserId): Promise<UserDevice[]> {
    const rows = await this.db
      .select()
      .from(userDevices)
      .where(eq(userDevices.userId, userId))
      .orderBy(desc(userDevices.lastSeenAt));

    return rows.map(toUserDevice);
  }

  async registerDevice(input: RegisterDeviceInput): Promise<UserDevice> {
    const [row] = await this.db
      .insert(userDevices)
      .values({
        userId: input.userId,
        deviceId: input.deviceId,
        deviceType: input.deviceType,
        deviceName: input.deviceName ?? null,
        userAgent: input.userAgent ?? null,
        lastIp: input.lastIp ?? null,
      })
      .returning();

    return toUserDevice(row);
  }

  async updateLastSeen(
    id: string,
    lastIp?: string | null,
    userAgent?: string | null,
  ): Promise<void> {
    const updateData: Record<string, unknown> = {
      lastSeenAt: new Date(),
      updatedAt: new Date(),
    };
    if (lastIp !== undefined) updateData.lastIp = lastIp;
    if (userAgent !== undefined) updateData.userAgent = userAgent;

    await this.db
      .update(userDevices)
      .set(updateData)
      .where(eq(userDevices.id, id));
  }

  async revokeAllByUser(userId: UserId, revokedAt: string): Promise<number> {
    const rows = await this.db
      .update(userDevices)
      .set({
        revokedAt: new Date(revokedAt),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(userDevices.userId, userId),
          sql`${userDevices.revokedAt} IS NULL`,
        ),
      )
      .returning({ id: userDevices.id });

    return rows.length;
  }

  async recordAttempt(input: RecordAttemptInput): Promise<{ id: string }> {
    const [row] = await this.db
      .insert(authenticationAttempts)
      .values({
        userId: input.userId ?? null,
        email: input.email,
        deviceType: input.deviceType,
        deviceId: input.deviceId ?? null,
        userAgent: input.userAgent ?? null,
        ip: input.ip ?? null,
        result: input.result,
        details: input.details ?? null,
      })
      .returning({ id: authenticationAttempts.id });

    return { id: row.id };
  }

  async listAttemptsByUser(
    userId: UserId,
    limit = 50,
  ): Promise<AuthenticationAttempt[]> {
    const rows = await this.db
      .select()
      .from(authenticationAttempts)
      .where(eq(authenticationAttempts.userId, userId))
      .orderBy(desc(authenticationAttempts.createdAt))
      .limit(limit);

    return rows.map((r) => ({
      id: r.id,
      userId: r.userId as UserId | null,
      email: r.email,
      deviceType: r.deviceType as DeviceType,
      deviceId: r.deviceId,
      userAgent: r.userAgent,
      ip: r.ip,
      result: r.result,
      details: r.details,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async authenticateAndTakeoverSession(params: {
    userId: UserId;
    incomingDeviceId?: string | null;
    deviceType: DeviceType;
    deviceName?: string | null;
    userAgent?: string | null;
    ip?: string | null;
    tokenHash: string;
    expiresAt: string;
    isPlatformAdmin?: boolean;
  }): Promise<DeviceSessionTakeoverResult> {
    const {
      userId,
      incomingDeviceId,
      deviceType,
      deviceName,
      userAgent,
      ip,
      tokenHash,
      expiresAt,
      isPlatformAdmin = false,
    } = params;
    const now = new Date();

    return await this.db.transaction(async (tx) => {
      // 1. Lock user row to serialize concurrent logins and eliminate any TOCTOU race condition
      await tx.execute(
        sql`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`,
      );

      // 2. Check if incomingDeviceId matches an already registered active device for this user
      let matchedDevice: UserDevice | undefined;
      if (incomingDeviceId) {
        const rows = await tx
          .select()
          .from(userDevices)
          .where(
            and(
              eq(userDevices.userId, userId),
              eq(userDevices.deviceId, incomingDeviceId),
              sql`${userDevices.revokedAt} IS NULL`,
            ),
          )
          .limit(1);
        if (rows.length > 0) {
          matchedDevice = toUserDevice(rows[0]);
        }
      }

      let finalDevice: UserDevice;
      let isNewDevice = false;

      if (matchedDevice) {
        // Case A: Existing registered device recognized!
        await tx
          .update(userDevices)
          .set({
            lastSeenAt: now,
            lastIp: ip ?? null,
            userAgent: userAgent ?? null,
            updatedAt: now,
          })
          .where(eq(userDevices.id, matchedDevice.id));
        finalDevice = matchedDevice;
      } else {
        // Check occupied slots for this deviceType under lock
        const occupiedRows = await tx
          .select()
          .from(userDevices)
          .where(
            and(
              eq(userDevices.userId, userId),
              eq(userDevices.deviceType, deviceType),
              sql`${userDevices.revokedAt} IS NULL`,
            ),
          )
          .limit(1);

        if (occupiedRows.length > 0) {
          // Controlled slot takeover on successful authentication (Newest-Login-Wins per device slot):
          // Revoke the old active device record for this specific slot to maintain audit history
          await tx
            .update(userDevices)
            .set({
              revokedAt: now,
              updatedAt: now,
            })
            .where(eq(userDevices.id, occupiedRows[0].id));
        }

        // Register the new device for the slot (preserving persistent client device ID if present)
        const canonicalDeviceId = resolveCanonicalDeviceId(incomingDeviceId);
        const [newDeviceRow] = await tx
          .insert(userDevices)
          .values({
            userId,
            deviceId: canonicalDeviceId,
            deviceType,
            deviceName: deviceName ?? null,
            userAgent: userAgent ?? null,
            lastIp: ip ?? null,
          })
          .returning();
        finalDevice = toUserDevice(newDeviceRow);
        isNewDevice = true;
      }

      // 3. Session management under user lock
      let revokedSessionsCount = 0;
      if (!isPlatformAdmin) {
        // Regular users and other roles: strictly single active session across all devices
        const revoked = await tx
          .update(sessions)
          .set({
            revokedAt: now,
            revocationReason: "session_takeover",
          })
          .where(
            and(
              eq(sessions.userId, userId),
              sql`${sessions.revokedAt} IS NULL`,
            ),
          )
          .returning({ id: sessions.id });
        revokedSessionsCount = revoked.length;
      } else {
        // Platform Admin: allow multi-device concurrent sessions.
        // Only if logging in from the EXACT same recognized device (matchedDevice), revoke previous session of this device.
        if (matchedDevice) {
          const revoked = await tx
            .update(sessions)
            .set({
              revokedAt: now,
              revocationReason: "device_relogin",
            })
            .where(
              and(
                eq(sessions.userId, userId),
                eq(sessions.deviceId, matchedDevice.id),
                sql`${sessions.revokedAt} IS NULL`,
              ),
            )
            .returning({ id: sessions.id });
          revokedSessionsCount = revoked.length;
        }
      }

      // 4. Create new active session under lock
      const [newSession] = await tx
        .insert(sessions)
        .values({
          userId,
          tokenHash,
          deviceId: finalDevice.id,
          expiresAt: new Date(expiresAt),
        })
        .returning({ id: sessions.id });

      return {
        status: "SUCCESS",
        device: finalDevice,
        canonicalDeviceId: finalDevice.deviceId,
        sessionId: newSession.id,
        isNewDevice,
        revokedSessionsCount,
      };
    });
  }
}

// ---------------------------------------------------------------------------
// DrizzleUserStore
// ---------------------------------------------------------------------------

export class DrizzleUserStore implements UserStore {
  constructor(private readonly db: DbClient) {}

  async findByEmail(email: string): Promise<UserRecord | undefined> {
    const normalizedEmail = email.trim().toLowerCase();
    const rows = await this.db
      .select({
        user: users,
        role: organizationMemberships.role,
      })
      .from(users)
      .leftJoin(
        organizationMemberships,
        eq(organizationMemberships.userId, users.id),
      )
      .where(eq(users.email, normalizedEmail));

    if (rows.length === 0) return undefined;
    const userRow = rows[0].user;
    const roles = rows
      .map((r) => r.role)
      .filter((r): r is Role => r != null);
    const effectiveRole = resolveEffectiveRole(userRow.globalRole, roles);
    return toUserRecord(userRow, effectiveRole);
  }

  async findByPhoneNumber(phoneNumber: string): Promise<UserRecord | undefined> {
    const variants = getPhoneLookupVariants(phoneNumber);
    if (variants.length === 0) return undefined;

    const rows = await this.db
      .select({
        user: users,
        role: organizationMemberships.role,
      })
      .from(users)
      .leftJoin(
        organizationMemberships,
        eq(organizationMemberships.userId, users.id),
      )
      .where(inArray(users.phoneNumber, variants));

    if (rows.length === 0) return undefined;

    // Security requirement: If multiple distinct accounts match different variants of a number,
    // detect the conflict securely instead of randomly picking the first match.
    const distinctUserIds = Array.from(new Set(rows.map((r) => r.user.id)));
    if (distinctUserIds.length > 1) {
      throw new DomainError(
        "conflict",
        "تعارض در حساب‌های کاربری با این شماره موبایل شناسایی شد. لطفاً با نشانی ایمیل و رمز عبور وارد شوید.",
      );
    }

    const userRow = rows[0].user;
    const roles = rows
      .map((r) => r.role)
      .filter((r): r is Role => r != null);
    const effectiveRole = resolveEffectiveRole(userRow.globalRole, roles);
    return toUserRecord(userRow, effectiveRole);
  }

  async findWithPasswordByPhoneNumber(
    phoneNumber: string,
  ): Promise<(UserRecord & { passwordHash?: string | null }) | undefined> {
    const variants = getPhoneLookupVariants(phoneNumber);
    if (variants.length === 0) return undefined;

    const rows = await this.db
      .select({
        user: users,
        role: organizationMemberships.role,
      })
      .from(users)
      .leftJoin(
        organizationMemberships,
        eq(organizationMemberships.userId, users.id),
      )
      .where(inArray(users.phoneNumber, variants));

    if (rows.length === 0) return undefined;

    const distinctUserIds = Array.from(new Set(rows.map((r) => r.user.id)));
    if (distinctUserIds.length > 1) {
      throw new DomainError(
        "conflict",
        "تعارض در حساب‌های کاربری با این شماره موبایل شناسایی شد. لطفاً با نشانی ایمیل و رمز عبور وارد شوید.",
      );
    }

    const userRow = rows[0].user;
    const roles = rows
      .map((r) => r.role)
      .filter((r): r is Role => r != null);
    const effectiveRole = resolveEffectiveRole(userRow.globalRole, roles);
    return {
      ...toUserRecord(userRow, effectiveRole),
      passwordHash: userRow.passwordHash ?? null,
    };
  }

  async findWithPasswordByEmail(
    email: string,
  ): Promise<(UserRecord & { passwordHash?: string | null }) | undefined> {
    const normalizedEmail = email.trim().toLowerCase();
    const rows = await this.db
      .select({
        user: users,
        role: organizationMemberships.role,
      })
      .from(users)
      .leftJoin(
        organizationMemberships,
        eq(organizationMemberships.userId, users.id),
      )
      .where(eq(users.email, normalizedEmail));

    if (rows.length === 0) return undefined;
    const userRow = rows[0].user;
    const roles = rows
      .map((r) => r.role)
      .filter((r): r is Role => r != null);
    const effectiveRole = resolveEffectiveRole(userRow.globalRole, roles);
    return {
      ...toUserRecord(userRow, effectiveRole),
      passwordHash: userRow.passwordHash ?? null,
    };
  }

  async findById(id: UserId): Promise<UserRecord | undefined> {
    const rows = await this.db
      .select({
        user: users,
        role: organizationMemberships.role,
      })
      .from(users)
      .leftJoin(
        organizationMemberships,
        eq(organizationMemberships.userId, users.id),
      )
      .where(eq(users.id, id));

    if (rows.length === 0) return undefined;
    const userRow = rows[0].user;
    const roles = rows
      .map((r) => r.role)
      .filter((r): r is Role => r != null);
    const effectiveRole = resolveEffectiveRole(userRow.globalRole, roles);
    return toUserRecord(userRow, effectiveRole);
  }

  async createFromVerifiedIdentity(
    identity: VerifiedIdentity,
  ): Promise<UserRecord> {
    const normalizedEmail = identity.email.trim().toLowerCase();
    const [row] = await this.db
      .insert(users)
      .values({
        id: randomUUID(),
        email: normalizedEmail,
        name: identity.name,
      })
      .returning({
        id: users.id,
        email: users.email,
        name: users.name,
        globalRole: users.globalRole,
        phoneNumber: users.phoneNumber,
        emailVerifiedAt: users.emailVerifiedAt,
        phoneVerifiedAt: users.phoneVerifiedAt,
      });

    return toUserRecord(row);
  }

  async createUserWithPassword(params: {
    email: string;
    passwordHash: string;
    name?: string;
    phoneNumber?: string;
    major?: string | null;
    university?: string | null;
    faculty?: string | null;
    department?: string | null;
    globalRole?: string | null;
    teacherStatus?: "pending" | "approved" | "rejected";
  }): Promise<UserRecord> {
    const normalizedEmail = params.email.trim().toLowerCase();
    const [row] = await this.db
      .insert(users)
      .values({
        id: randomUUID(),
        email: normalizedEmail,
        passwordHash: params.passwordHash,
        name: params.name ?? normalizedEmail.split("@")[0],
        phoneNumber: params.phoneNumber ?? null,
        major: params.major ?? null,
        university: params.university ?? null,
        faculty: params.faculty ?? null,
        department: params.department ?? null,
        globalRole: params.globalRole ?? null,
        teacherStatus: params.teacherStatus ?? "approved",
      })
      .returning({
        id: users.id,
        email: users.email,
        name: users.name,
        globalRole: users.globalRole,
        teacherStatus: users.teacherStatus,
        phoneNumber: users.phoneNumber,
        major: users.major,
        university: users.university,
        faculty: users.faculty,
        department: users.department,
        emailVerifiedAt: users.emailVerifiedAt,
        phoneVerifiedAt: users.phoneVerifiedAt,
      });

    const effectiveRole = resolveEffectiveRole(row.globalRole, []);
    return toUserRecord(row, effectiveRole);
  }

  async setEmailVerified(userId: UserId): Promise<void> {
    await this.db
      .update(users)
      .set({ emailVerifiedAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, userId));
  }

  async setPhoneVerified(userId: UserId): Promise<void> {
    await this.db
      .update(users)
      .set({ phoneVerifiedAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, userId));
  }

  async updatePassword(userId: UserId, passwordHash: string): Promise<void> {
    await this.db
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, userId));
  }

  async updateName(userId: UserId, name: string): Promise<void> {
    await this.db
      .update(users)
      .set({
        name: name.trim(),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  }

  async updateMajor(userId: UserId, major: string | null): Promise<void> {
    await this.db
      .update(users)
      .set({
        major: major ? major.trim() : null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  }

  async updateProfileFields(
    userId: UserId,
    fields: {
      name?: string;
      major?: string | null;
      university?: string | null;
      faculty?: string | null;
      department?: string | null;
      phoneNumber?: string | null;
      email?: string;
    },
  ): Promise<void> {
    const updateData: Record<string, unknown> = {
      updatedAt: new Date(),
    };
    if (fields.name !== undefined) {
      updateData.name = fields.name.trim();
    }
    if (fields.major !== undefined) {
      updateData.major = fields.major ? fields.major.trim() : null;
    }
    if (fields.university !== undefined) {
      updateData.university = fields.university ? fields.university.trim() : null;
    }
    if (fields.faculty !== undefined) {
      updateData.faculty = fields.faculty ? fields.faculty.trim() : null;
    }
    if (fields.department !== undefined) {
      updateData.department = fields.department ? fields.department.trim() : null;
    }
    if (fields.phoneNumber !== undefined) {
      updateData.phoneNumber = fields.phoneNumber ? fields.phoneNumber.trim() : null;
      updateData.phoneVerifiedAt = null;
    }
    if (fields.email !== undefined) {
      updateData.email = fields.email.trim().toLowerCase();
      updateData.emailVerifiedAt = null;
    }

    await this.db
      .update(users)
      .set(updateData)
      .where(eq(users.id, userId));
  }

  async updatePhoneNumber(userId: UserId, phoneNumber: string): Promise<void> {
    await this.db
      .update(users)
      .set({
        phoneNumber,
        phoneVerifiedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  }

  async updateEmail(userId: UserId, email: string): Promise<void> {
    await this.db
      .update(users)
      .set({
        email: email.trim().toLowerCase(),
        emailVerifiedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  }

  async deleteUser(userId: UserId): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [ownedProtectedPackLicense] = await tx
        .select({ id: protectedPackLicenses.id })
        .from(protectedPackLicenses)
        .where(eq(protectedPackLicenses.ownerUserId, userId))
        .limit(1);

      if (ownedProtectedPackLicense) {
        throw new DomainError(
          "conflict",
          "کاربر مالک یک یا چند لایسنس بسته محافظت‌شده است و امکان حذف حساب آن وجود ندارد.",
        );
      }

      await tx.delete(auditLogs).where(eq(auditLogs.actorId, userId));
      await tx.delete(users).where(eq(users.id, userId));
    });
  }
}

// ---------------------------------------------------------------------------
// DrizzleEmailVerificationStore
// ---------------------------------------------------------------------------

export class DrizzleEmailVerificationStore implements EmailVerificationStore {
  constructor(private readonly db: DbClient) {}

  async createCode(values: {
    userId: UserId;
    codeHash: string;
    expiresAt: string;
    channel?: "email" | "phone";
    target?: string | null;
  }): Promise<EmailVerificationCodeRecord> {
    const channel = values.channel ?? "email";
    const [row] = await this.db
      .insert(emailVerificationCodes)
      .values({
        userId: values.userId,
        codeHash: values.codeHash,
        expiresAt: new Date(values.expiresAt),
        channel,
        target: values.target ?? null,
      })
      .returning();

    return {
      id: row.id,
      userId: row.userId as UserId,
      codeHash: row.codeHash,
      expiresAt: row.expiresAt.toISOString(),
      attempts: row.attempts,
      channel: (row.channel as "email" | "phone") ?? "email",
      target: row.target ?? null,
      createdAt: row.createdAt.toISOString(),
      usedAt: row.usedAt?.toISOString() ?? null,
    };
  }

  async findLatestActiveCode(
    userId: UserId,
    channel?: "email" | "phone",
  ): Promise<EmailVerificationCodeRecord | undefined> {
    const conditions = [eq(emailVerificationCodes.userId, userId)];
    if (channel) {
      conditions.push(eq(emailVerificationCodes.channel, channel));
    }

    const row = await this.db
      .select()
      .from(emailVerificationCodes)
      .where(and(...conditions))
      .orderBy(desc(emailVerificationCodes.createdAt))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return {
      id: row.id,
      userId: row.userId as UserId,
      codeHash: row.codeHash,
      expiresAt: row.expiresAt.toISOString(),
      attempts: row.attempts,
      channel: (row.channel as "email" | "phone") ?? "email",
      target: row.target ?? null,
      createdAt: row.createdAt.toISOString(),
      usedAt: row.usedAt?.toISOString() ?? null,
    };
  }

  async incrementAttempts(id: string): Promise<void> {
    await this.db
      .update(emailVerificationCodes)
      .set({ attempts: sql`${emailVerificationCodes.attempts} + 1` })
      .where(eq(emailVerificationCodes.id, id));
  }

  async markAsUsed(id: string): Promise<void> {
    await this.db
      .update(emailVerificationCodes)
      .set({ usedAt: new Date() })
      .where(eq(emailVerificationCodes.id, id));
  }

  async invalidateAllForUser(
    userId: UserId,
    channel?: "email" | "phone",
  ): Promise<void> {
    const conditions = [
      eq(emailVerificationCodes.userId, userId),
      sql`${emailVerificationCodes.usedAt} IS NULL`,
    ];
    if (channel) {
      conditions.push(eq(emailVerificationCodes.channel, channel));
    }

    await this.db
      .update(emailVerificationCodes)
      .set({ usedAt: new Date() })
      .where(and(...conditions));
  }
}

// ---------------------------------------------------------------------------
// DrizzlePasswordResetStore
// ---------------------------------------------------------------------------

export class DrizzlePasswordResetStore implements PasswordResetStore {
  constructor(private readonly db: DbClient) {}

  async createToken(values: {
    userId: UserId;
    tokenHash: string;
    expiresAt: string;
  }): Promise<PasswordResetTokenRecord> {
    const [row] = await this.db
      .insert(passwordResetTokens)
      .values({
        userId: values.userId,
        tokenHash: values.tokenHash,
        expiresAt: new Date(values.expiresAt),
      })
      .returning();

    return {
      id: row.id,
      userId: row.userId as UserId,
      tokenHash: row.tokenHash,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      usedAt: row.usedAt?.toISOString() ?? null,
    };
  }

  async findByTokenHash(
    tokenHash: string,
  ): Promise<PasswordResetTokenRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.tokenHash, tokenHash))
      .limit(1);

    if (!row) return undefined;
    return {
      id: row.id,
      userId: row.userId as UserId,
      tokenHash: row.tokenHash,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      usedAt: row.usedAt?.toISOString() ?? null,
    };
  }

  async atomicConsumeAndResetPassword(params: {
    tokenHash: string;
    newPasswordHash: string;
  }): Promise<{
    success: boolean;
    userId?: UserId;
    reason?: "invalid" | "expired" | "already_used";
  }> {
    const now = new Date();

    return await this.db.transaction(async (tx) => {
      // 1. Conditional atomic update on the token
      const [consumed] = await tx
        .update(passwordResetTokens)
        .set({ usedAt: now })
        .where(
          and(
            eq(passwordResetTokens.tokenHash, params.tokenHash),
            isNull(passwordResetTokens.usedAt),
            gt(passwordResetTokens.expiresAt, now),
          ),
        )
        .returning();

      if (!consumed) {
        const [existing] = await tx
          .select()
          .from(passwordResetTokens)
          .where(eq(passwordResetTokens.tokenHash, params.tokenHash))
          .limit(1);

        if (!existing) {
          return { success: false, reason: "invalid" as const };
        }
        if (existing.usedAt != null) {
          return { success: false, reason: "already_used" as const };
        }
        return { success: false, reason: "expired" as const };
      }

      const targetUserId = consumed.userId as UserId;

      // 2. Update user's password in the SAME transaction
      await tx
        .update(users)
        .set({ passwordHash: params.newPasswordHash, updatedAt: now })
        .where(eq(users.id, targetUserId));

      // 3. Invalidate any other active reset tokens for this user
      await tx
        .update(passwordResetTokens)
        .set({ usedAt: now })
        .where(
          and(
            eq(passwordResetTokens.userId, targetUserId),
            isNull(passwordResetTokens.usedAt),
            ne(passwordResetTokens.id, consumed.id),
          ),
        );

      // 4. Invalidate all active sessions for this user with revocationReason = "password_reset"
      await tx
        .update(sessions)
        .set({
          revokedAt: now,
          revocationReason: "password_reset",
        })
        .where(
          and(
            eq(sessions.userId, targetUserId),
            isNull(sessions.revokedAt),
          ),
        );

      return {
        success: true,
        userId: targetUserId,
      };
    });
  }

  async deleteToken(id: string): Promise<void> {
    await this.db
      .delete(passwordResetTokens)
      .where(eq(passwordResetTokens.id, id));
  }

  async invalidateAllForUser(userId: UserId): Promise<void> {
    await this.db
      .update(passwordResetTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(passwordResetTokens.userId, userId),
          isNull(passwordResetTokens.usedAt),
        ),
      );
  }
}

