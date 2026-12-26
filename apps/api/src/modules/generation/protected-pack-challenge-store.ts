import { randomBytes } from "node:crypto";
import type { Redis } from "ioredis";
import { DomainError } from "@avana/domain";

export const PROTECTED_PACK_CHALLENGE_TTL_SECONDS = 60 as const;
export const PROTECTED_PACK_FAILURE_WINDOW_SECONDS = 900 as const;
export const PROTECTED_PACK_FAILURE_LIMIT = 5 as const;

export interface ProtectedPackChallengeRecord {
  licenseId: string;
  userId: string;
  licenseGeneration: number;
  challenge: string;
  publicKeySign: string;
  publicKeyWrap: string;
  expiresAt: string;
  createdAt: string;
}

export interface CreateChallengeInput {
  licenseId: string;
  userId: string;
  licenseGeneration: number;
  publicKeySign: string;
  publicKeyWrap: string;
  ttlSeconds?: number;
}

export interface ConsumeChallengeInput {
  licenseId: string;
  challenge: string;
}

export interface UserLicenseKeyInput {
  userId: string;
  licenseId: string;
}

export interface RecordUserLicenseFailureInput extends UserLicenseKeyInput {
  limit?: number;
  windowSeconds?: number;
}

export interface ProtectedPackChallengeStore {
  createChallenge(
    input: CreateChallengeInput,
  ): Promise<ProtectedPackChallengeRecord>;

  /**
   * Atomically consumes a challenge once. Returns null if missing, already consumed, or expired.
   */
  consumeChallengeAtomic(
    input: ConsumeChallengeInput,
  ): Promise<ProtectedPackChallengeRecord | null>;

  /**
   * Invalidates all active challenges for a license (e.g., on transfer or revocation).
   */
  invalidateByLicenseId(licenseId: string): Promise<void>;

  /**
   * Checks whether a specific (userId, licenseId) pair is temporarily locked.
   * Must fail closed if the backing store is unavailable.
   */
  isUserLicenseLocked(input: UserLicenseKeyInput): Promise<boolean>;

  /**
   * Atomically increments the failure counter for (userId, licenseId) with a 15-minute TTL
   * and sets a lock key once the threshold (default: 5) is reached.
   * Must fail closed if the backing store is unavailable.
   */
  recordUserLicenseFailure(
    input: RecordUserLicenseFailureInput,
  ): Promise<{ count: number; locked: boolean }>;

  /**
   * Clears failure and lock state for (userId, licenseId) after successful activation.
   */
  clearUserLicenseFailures(input: UserLicenseKeyInput): Promise<void>;
}

const LUA_ATOMIC_GET_DEL = `
local val = redis.call('GET', KEYS[1])
if val then
  redis.call('DEL', KEYS[1])
end
return val
`;

const LUA_ATOMIC_INCR_LOCK = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
local locked = 0
if count >= tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'EX', ARGV[1])
  locked = 1
end
return { count, locked }
`;

export class RedisProtectedPackChallengeStore
  implements ProtectedPackChallengeStore
{
  private readonly keyPrefix = "avana:protected_pack:challenge";

  constructor(private readonly redis: Redis) {}

  private challengeKey(licenseId: string, challenge: string): string {
    return `${this.keyPrefix}:${licenseId}:${challenge}`;
  }

  private licenseSetKey(licenseId: string): string {
    return `${this.keyPrefix}:idx:${licenseId}`;
  }

  private userFailureKey(licenseId: string, userId: string): string {
    return `${this.keyPrefix}:fail:${licenseId}:${userId}`;
  }

  private userLockKey(licenseId: string, userId: string): string {
    return `${this.keyPrefix}:lock:${licenseId}:${userId}`;
  }

  async createChallenge(
    input: CreateChallengeInput,
  ): Promise<ProtectedPackChallengeRecord> {
    const ttl = Math.min(
      Math.max(1, input.ttlSeconds ?? PROTECTED_PACK_CHALLENGE_TTL_SECONDS),
      PROTECTED_PACK_CHALLENGE_TTL_SECONDS,
    );
    const challenge = randomBytes(32).toString("base64url");
    const now = Date.now();
    const record: ProtectedPackChallengeRecord = {
      licenseId: input.licenseId,
      userId: input.userId,
      licenseGeneration: input.licenseGeneration,
      challenge,
      publicKeySign: input.publicKeySign,
      publicKeyWrap: input.publicKeyWrap,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttl * 1000).toISOString(),
    };

    const key = this.challengeKey(input.licenseId, challenge);
    const setKey = this.licenseSetKey(input.licenseId);
    const tx = this.redis.multi();
    tx.set(key, JSON.stringify(record), "EX", ttl);
    tx.sadd(setKey, challenge);
    tx.expire(setKey, ttl + 10);
    await tx.exec();

    return record;
  }

  async consumeChallengeAtomic(
    input: ConsumeChallengeInput,
  ): Promise<ProtectedPackChallengeRecord | null> {
    const key = this.challengeKey(input.licenseId, input.challenge);
    const raw = (await this.redis.eval(LUA_ATOMIC_GET_DEL, 1, key)) as
      | string
      | null;

    if (!raw) {
      return null;
    }

    await this.redis.srem(
      this.licenseSetKey(input.licenseId),
      input.challenge,
    );

    try {
      const parsed = JSON.parse(raw) as ProtectedPackChallengeRecord;
      if (
        parsed.licenseId !== input.licenseId ||
        parsed.challenge !== input.challenge ||
        Date.parse(parsed.expiresAt) <= Date.now()
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  async invalidateByLicenseId(licenseId: string): Promise<void> {
    const setKey = this.licenseSetKey(licenseId);
    const challenges = await this.redis.smembers(setKey);
    if (challenges.length > 0) {
      const keys = challenges.map((c) => this.challengeKey(licenseId, c));
      await this.redis.del(...keys, setKey);
    } else {
      await this.redis.del(setKey);
    }
  }

  async isUserLicenseLocked(input: UserLicenseKeyInput): Promise<boolean> {
    try {
      const lockVal = await this.redis.get(
        this.userLockKey(input.licenseId, input.userId),
      );
      return lockVal === "1";
    } catch {
      // Fail-closed: never bypass rate limiting if Redis is unavailable.
      throw new DomainError(
        "internal_error",
        "سرویس بررسی محدودیت فعالسازی موقتاً در دسترس نیست. لطفاً چند لحظه بعد تلاش کنید.",
      );
    }
  }

  async recordUserLicenseFailure(
    input: RecordUserLicenseFailureInput,
  ): Promise<{ count: number; locked: boolean }> {
    const windowSeconds =
      input.windowSeconds ?? PROTECTED_PACK_FAILURE_WINDOW_SECONDS;
    const limit = input.limit ?? PROTECTED_PACK_FAILURE_LIMIT;
    try {
      const result = (await this.redis.eval(
        LUA_ATOMIC_INCR_LOCK,
        2,
        this.userFailureKey(input.licenseId, input.userId),
        this.userLockKey(input.licenseId, input.userId),
        String(windowSeconds),
        String(limit),
      )) as [number | string, number | string];
      const count = Number(result?.[0] ?? 1);
      const locked = Number(result?.[1] ?? 0) === 1;
      return { count, locked };
    } catch {
      // Fail-closed: never allow unlimited attempts when Redis fails.
      throw new DomainError(
        "internal_error",
        "سرویس ثبت محدودیت فعالسازی موقتاً در دسترس نیست. لطفاً چند لحظه بعد تلاش کنید.",
      );
    }
  }

  async clearUserLicenseFailures(input: UserLicenseKeyInput): Promise<void> {
    try {
      await this.redis.del(
        this.userFailureKey(input.licenseId, input.userId),
        this.userLockKey(input.licenseId, input.userId),
      );
    } catch {
      // Non-fatal on success path; keys expire automatically via TTL.
    }
  }
}

export class InMemoryProtectedPackChallengeStore
  implements ProtectedPackChallengeStore
{
  private readonly challenges = new Map<string, ProtectedPackChallengeRecord>();
  private readonly failures = new Map<
    string,
    { count: number; expiresAt: number }
  >();
  private readonly locks = new Map<string, number>();

  private mapKey(licenseId: string, challenge: string): string {
    return `${licenseId}:${challenge}`;
  }

  private pairKey(licenseId: string, userId: string): string {
    return `${licenseId}:${userId}`;
  }

  async createChallenge(
    input: CreateChallengeInput,
  ): Promise<ProtectedPackChallengeRecord> {
    const ttl = Math.min(
      Math.max(1, input.ttlSeconds ?? PROTECTED_PACK_CHALLENGE_TTL_SECONDS),
      PROTECTED_PACK_CHALLENGE_TTL_SECONDS,
    );
    if (!input.licenseId || !input.userId || !input.publicKeySign || !input.publicKeyWrap) {
      throw new DomainError(
        "bad_request",
        "شناسه لایسنس، کاربر و کلیدهای عمومی دستگاه الزامی هستند.",
      );
    }

    const challenge = randomBytes(32).toString("base64url");
    const now = Date.now();
    const record: ProtectedPackChallengeRecord = {
      licenseId: input.licenseId,
      userId: input.userId,
      licenseGeneration: input.licenseGeneration,
      challenge,
      publicKeySign: input.publicKeySign,
      publicKeyWrap: input.publicKeyWrap,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttl * 1000).toISOString(),
    };

    this.challenges.set(this.mapKey(input.licenseId, challenge), record);
    return { ...record };
  }

  async consumeChallengeAtomic(
    input: ConsumeChallengeInput,
  ): Promise<ProtectedPackChallengeRecord | null> {
    const key = this.mapKey(input.licenseId, input.challenge);
    const found = this.challenges.get(key);
    if (!found) {
      return null;
    }
    // Single-use atomic removal in synchronous JS event loop turn
    this.challenges.delete(key);

    if (Date.parse(found.expiresAt) <= Date.now()) {
      return null;
    }
    return { ...found };
  }

  async invalidateByLicenseId(licenseId: string): Promise<void> {
    const prefix = `${licenseId}:`;
    for (const k of this.challenges.keys()) {
      if (k.startsWith(prefix)) {
        this.challenges.delete(k);
      }
    }
  }

  async isUserLicenseLocked(input: UserLicenseKeyInput): Promise<boolean> {
    const key = this.pairKey(input.licenseId, input.userId);
    const expiresAt = this.locks.get(key);
    if (!expiresAt) return false;
    if (expiresAt <= Date.now()) {
      this.locks.delete(key);
      this.failures.delete(key);
      return false;
    }
    return true;
  }

  async recordUserLicenseFailure(
    input: RecordUserLicenseFailureInput,
  ): Promise<{ count: number; locked: boolean }> {
    const key = this.pairKey(input.licenseId, input.userId);
    const now = Date.now();
    const windowMs =
      (input.windowSeconds ?? PROTECTED_PACK_FAILURE_WINDOW_SECONDS) * 1000;
    const limit = input.limit ?? PROTECTED_PACK_FAILURE_LIMIT;

    const existing = this.failures.get(key);
    const active = existing && existing.expiresAt > now ? existing : null;
    const count = (active?.count ?? 0) + 1;
    const expiresAt = active ? active.expiresAt : now + windowMs;
    this.failures.set(key, { count, expiresAt });

    const locked = count >= limit;
    if (locked) {
      this.locks.set(key, now + windowMs);
    }
    return { count, locked };
  }

  async clearUserLicenseFailures(input: UserLicenseKeyInput): Promise<void> {
    const key = this.pairKey(input.licenseId, input.userId);
    this.failures.delete(key);
    this.locks.delete(key);
  }
}

export function createProtectedPackRedisClientOptions(redisUrl: string) {
  return {
    url: redisUrl,
    options: {
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      commandTimeout: 2000,
      enableReadyCheck: true,
    },
  };
}

/**
 * Resolves the Protected Pack Challenge Store.
 * In production, Redis is mandatory and never falls back to InMemory (fail-closed).
 */
export function resolveProtectedPackChallengeStore(params: {
  nodeEnv: string;
  redisClient?: Redis;
}): ProtectedPackChallengeStore {
  if (params.redisClient) {
    return new RedisProtectedPackChallengeStore(params.redisClient);
  }
  if (params.nodeEnv === "production") {
    throw new DomainError(
      "internal_error",
      "Redis is required for Protected Pack Challenge Store in production.",
    );
  }
  return new InMemoryProtectedPackChallengeStore();
}
