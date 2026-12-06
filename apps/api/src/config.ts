import path from "node:path";
import { isIP } from "node:net";
import { loadMonorepoEnv } from "@avana/config";

function resolveStorageDirectory(dir: string): string {
  if (path.isAbsolute(dir)) {
    return dir;
  }
  const cwd = process.cwd();
  if (cwd.endsWith("/apps/api") || cwd.endsWith("/apps/worker")) {
    return path.resolve(cwd, "../..", dir);
  }
  return path.resolve(cwd, dir);
}
export type SessionConfig = {
  cookieName: string;
  secure: boolean;
  sameSite: "lax" | "strict" | "none";
  maxAgeMs: number;
  path: string;
  domain?: string;
};

export type SecurityConfig = {
  cors: {
    origin: string[];
    credentials: boolean;
  };
  rateLimit: {
    max: number;
    timeWindowMs: number;
  };
};

export type ApiConfig = {
  nodeEnv: "development" | "test" | "production";
  server: {
    host: string;
    port: number;
  };
  http: {
    jsonBodyLimit: string;
  };
  logging: {
    redactHeaders: string[];
    level: string;
  };
  appUrl: string;
  security: SecurityConfig;
  session: SessionConfig;
  csrf: {
    cookieName: string;
    headerName: string;
    tokenExpiryMs: number;
    secure: boolean;
    sameSite: "lax" | "strict" | "none";
    path: string;
    domain?: string;
  };
  database: {
    url: string;
  };
  storage: {
    local: {
      directory: string;
    };
  };
  redis: {
    url: string;
  };
  email: {
    provider: string;
    resendApiKey?: string;
    from: string;
  };
  sms: {
    provider: string;
    apiUrl?: string;
    apiKey?: string;
    patternCode?: string;
    timeoutMs?: number;
    username?: string;
    password?: string;
    sender?: string;
  };
  auth: {
    verificationSecret: string;
  };
  systemOrganizationId: string;
  generation: {
    aiProvider: string;
    enableFallback: boolean;
    queueName: string;
    geminiApiKey?: string;
    geminiApiKeys: string[];
    geminiKeyConfigs: Array<{ id: string; apiKey: string; projectId: string; priority?: number }>;
    geminiQuotas: {
      defaultRpm: number;
      defaultTpm: number;
      defaultRpd: number;
      interactiveReservedPercent: number;
      projectQuotas: Record<string, { rpm?: number; tpm?: number; rpd?: number }>;
      failClosed: boolean;
    };
    geminiModel: string;
    geminiSocksProxyUrl?: string;
    cloudflareAccountId?: string;
    cloudflareApiToken?: string;
    cloudflareAiModel: string;
    groqApiKey?: string;
    groqModel: string;
    gapgptApiKey?: string;
    gapgptBaseUrl?: string;
    gapgptModel: string;
    arvancloudApiKey?: string;
    arvancloudApiToken?: string;
    arvancloudBaseUrl?: string;
    arvancloudModel: string;
    arvancloudAuthScheme?: string;
    pricing: {
      inputPricePerMillionUsd: number;
      outputPricePerMillionUsd: number;
      usdToTomanRate: number;
    };
  };
  userAi: {
    provider: string;
    gapgptApiKey?: string;
    gapgptBaseUrl?: string;
    gapgptModel: string;
    openrouterApiKey?: string;
    openrouterModel: string;
    httpReferer?: string;
    appTitle?: string;
  };
  commerce: {
    provider: string;
    onlinePaymentEnabled: boolean;
    mockPaymentEnabled: boolean;
    zarinpalMerchantId?: string;
    zarinpalSandbox: boolean;
    cardToCard: {
      enabled: boolean;
      destinationCardNumber?: string;
      cardholderName?: string;
      instructions?: string;
    };
  };
  telegram: {
    enabled: boolean;
    botToken?: string;
    adminChatId?: string;
    botUsername: string;
    timeoutMs: number;
    apiBaseUrl?: string;
    socksProxyUrl?: string;
  };
  analytics?: {
    ga4MeasurementId?: string;
    ga4ApiSecret?: string;
    debugMode: boolean;
  };
};

function parseGeminiApiKeys(env: NodeJS.ProcessEnv): string[] {
  const keys: string[] = [];

  if (env.GEMINI_API_KEYS && env.GEMINI_API_KEYS.trim().length > 0) {
    const splitKeys = env.GEMINI_API_KEYS.split(",")
      .map((k) => k.trim())
      .filter((k) => k.length > 0);
    keys.push(...splitKeys);
  }

  for (let i = 1; i <= 10; i++) {
    const key = env[`GEMINI_API_KEY_${i}`];
    if (key && key.trim().length > 0) {
      const trimmed = key.trim();
      if (!keys.includes(trimmed)) {
        keys.push(trimmed);
      }
    }
  }

  if (env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0) {
    const trimmed = env.GEMINI_API_KEY.trim();
    if (!keys.includes(trimmed)) {
      keys.push(trimmed);
    }
  }

  return keys;
}

export const CANONICAL_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const SUPPORTED_GEMINI_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
] as const;

function parseGeminiModel(env: NodeJS.ProcessEnv): string {
  const envModel = env.GEMINI_MODEL?.trim();
  if (
    envModel &&
    !(SUPPORTED_GEMINI_MODELS as readonly string[]).includes(envModel)
  ) {
    throw new Error(
      `Invalid GEMINI_MODEL: "${envModel}". Supported Gemini models in AVANA: ${SUPPORTED_GEMINI_MODELS.join(", ")}.`,
    );
  }
  return envModel || CANONICAL_GEMINI_MODEL;
}

function parseGeminiKeyConfigs(
  env: NodeJS.ProcessEnv,
): Array<{ id: string; apiKey: string; projectId: string; priority: number }> {
  const configs: Array<{ id: string; apiKey: string; projectId: string; priority: number }> = [];
  const seenKeys = new Set<string>();
  const defaultProjectId = env.GEMINI_PROJECT_ID?.trim() || "default-gemini-project";
  const isProdGemini =
    env.NODE_ENV === "production" && env.AI_PROVIDER !== "mock";
  const allowSharedDefault = env.GEMINI_ALLOW_SHARED_DEFAULT_PROJECT === "true";

  // 1. Indexed keys (GEMINI_API_KEY_1..10)
  const indexedWithoutProjectId: number[] = [];
  for (let i = 1; i <= 10; i++) {
    const key = env[`GEMINI_API_KEY_${i}`];
    if (key && key.trim().length > 0) {
      const trimmedKey = key.trim();
      if (!seenKeys.has(trimmedKey)) {
        seenKeys.add(trimmedKey);
        const explicitProjectId = env[`GEMINI_PROJECT_ID_${i}`]?.trim();
        if (!explicitProjectId) {
          indexedWithoutProjectId.push(i);
        }
        const projectId = explicitProjectId || defaultProjectId;
        configs.push({
          id: `key-${i}`,
          apiKey: trimmedKey,
          projectId,
          priority: i,
        });
      }
    }
  }

  if (
    isProdGemini &&
    !allowSharedDefault &&
    configs.length > 1 &&
    indexedWithoutProjectId.length > 0
  ) {
    throw new Error(
      `Configuration error: GEMINI_PROJECT_ID_${indexedWithoutProjectId[0]} is required in production when multiple GEMINI_API_KEY_1..10 are configured.`,
    );
  }

  // 2. Comma-separated keys (GEMINI_API_KEYS)
  if (env.GEMINI_API_KEYS && env.GEMINI_API_KEYS.trim().length > 0) {
    const splitKeys = env.GEMINI_API_KEYS.split(",")
      .map((k) => k.trim())
      .filter((k) => k.length > 0);

    for (let idx = 0; idx < splitKeys.length; idx++) {
      const splitKey = splitKeys[idx];
      if (!seenKeys.has(splitKey)) {
        seenKeys.add(splitKey);
        const keyNum = configs.length + 1;
        const projectId =
          env[`GEMINI_PROJECT_ID_${keyNum}`]?.trim() || defaultProjectId;
        configs.push({
          id: `key-${keyNum}`,
          apiKey: splitKey,
          projectId,
          priority: keyNum,
        });
      }
    }
  }

  // 3. Single legacy key (GEMINI_API_KEY)
  if (env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0) {
    const trimmed = env.GEMINI_API_KEY.trim();
    if (!seenKeys.has(trimmed)) {
      seenKeys.add(trimmed);
      const projectId = env.GEMINI_PROJECT_ID?.trim() || defaultProjectId;
      configs.push({
        id: `key-${configs.length + 1}`,
        apiKey: trimmed,
        projectId,
        priority: configs.length + 1,
      });
    }
  }

  return configs;
}

function parseGeminiQuotas(env: NodeJS.ProcessEnv): {
  defaultRpm: number;
  defaultTpm: number;
  defaultRpd: number;
  interactiveReservedPercent: number;
  projectQuotas: Record<string, { rpm?: number; tpm?: number; rpd?: number }>;
  failClosed: boolean;
} {
  const defaultRpm = env.GEMINI_QUOTA_RPM ? parseInt(env.GEMINI_QUOTA_RPM, 10) : 15;
  const defaultTpm = env.GEMINI_QUOTA_TPM ? parseInt(env.GEMINI_QUOTA_TPM, 10) : 1_000_000;
  const defaultRpd = env.GEMINI_QUOTA_RPD ? parseInt(env.GEMINI_QUOTA_RPD, 10) : 1500;
  const interactiveReservedPercent = env.GEMINI_INTERACTIVE_RESERVED_PERCENT
    ? parseInt(env.GEMINI_INTERACTIVE_RESERVED_PERCENT, 10)
    : 10;
  const failClosed = env.GEMINI_RATE_LIMITER_FAIL_CLOSED !== "false";

  const projectQuotas: Record<string, { rpm?: number; tpm?: number; rpd?: number }> = {};
  for (let i = 1; i <= 10; i++) {
    const projId = env[`GEMINI_PROJECT_ID_${i}`]?.trim() || env.GEMINI_PROJECT_ID?.trim();
    if (!projId) continue;
    const rpm = env[`GEMINI_PROJECT_${i}_RPM`];
    const tpm = env[`GEMINI_PROJECT_${i}_TPM`];
    const rpd = env[`GEMINI_PROJECT_${i}_RPD`];
    if (rpm || tpm || rpd) {
      projectQuotas[projId] = {
        ...(rpm ? { rpm: parseInt(rpm, 10) } : {}),
        ...(tpm ? { tpm: parseInt(tpm, 10) } : {}),
        ...(rpd ? { rpd: parseInt(rpd, 10) } : {}),
      };
    }
  }

  return {
    defaultRpm: isNaN(defaultRpm) ? 15 : defaultRpm,
    defaultTpm: isNaN(defaultTpm) ? 1_000_000 : defaultTpm,
    defaultRpd: isNaN(defaultRpd) ? 1500 : defaultRpd,
    interactiveReservedPercent: isNaN(interactiveReservedPercent) ? 10 : interactiveReservedPercent,
    projectQuotas,
    failClosed,
  };
}

function parseSocksProxyUrl(val?: string): string | undefined {
  if (!val) return undefined;
  const trimmed = val.trim();
  if (trimmed.length === 0) return undefined;
  try {
    const parsed = new URL(trimmed);
    const validProtocols = ["socks5:", "socks5h:", "socks4:", "socks4a:", "socks:"];
    if (!validProtocols.includes(parsed.protocol.toLowerCase())) {
      throw new Error(
        `Invalid SOCKS proxy protocol: ${parsed.protocol}. Supported protocols: socks5, socks5h, socks4, socks4a, socks.`,
      );
    }
    return trimmed;
  } catch (err) {
    if (err instanceof TypeError) {
      throw new Error("Invalid GEMINI_SOCKS_PROXY_URL: malformed URL");
    }
    throw err;
  }
}

function getOptionalString(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: string,
): string {
  const v = env[name];
  return v !== undefined && v !== "" ? v : fallback;
}

function parseCookieSecure(env: NodeJS.ProcessEnv, fallback: boolean): boolean {
  const v = env.AVANA_COOKIE_SECURE;
  if (v !== undefined && v.trim() !== "") {
    return v.trim().toLowerCase() === "true";
  }
  return fallback;
}

function parseCookieDomain(
  env: NodeJS.ProcessEnv,
  fallback: string | undefined,
): string | undefined {
  const v = env.AVANA_COOKIE_DOMAIN;
  if (v !== undefined) {
    const trimmed = v.trim();
    if (trimmed !== "") {
      return trimmed.startsWith(".") ? trimmed.replace(/^\.+/, "") : trimmed;
    }
    return undefined;
  }
  if (fallback) {
    return fallback.startsWith(".") ? fallback.replace(/^\.+/, "") : fallback;
  }
  return fallback;
}

function parseSessionMaxAge(env: NodeJS.ProcessEnv, fallback: number): number {
  const raw = env.AVANA_SESSION_MAX_AGE_MS;
  if (raw !== undefined && raw.trim() !== "") {
    const val = Number(raw.trim());
    if (Number.isInteger(val) && val > 0) {
      return val;
    }
    throw new Error(
      `Invalid AVANA_SESSION_MAX_AGE_MS value: ${raw}. Must be a positive integer.`,
    );
  }
  return fallback;
}

function parsePort(raw: string): number {
  const n = Number(raw);

  // Allow `0` in tests (Fastify inject doesn't use actual listening ports).
  if (n === 0) return 0;

  if (!Number.isInteger(n) || n <= 0 || n > 65535) {
    throw new Error(`Invalid port value: ${raw}`);
  }
  return n;
}

function validateAppUrl(rawUrl: string, isProd: boolean): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid application URL format: ${rawUrl}`);
  }

  const protocol = parsed.protocol.toLowerCase();
  const rawHostname = parsed.hostname.toLowerCase();
  const cleanHostname = rawHostname.replace(/^\[|\]$/g, "");

  if (protocol !== "http:" && protocol !== "https:") {
    throw new Error(
      `Application URL must use http or https protocol: ${rawUrl}`,
    );
  }

  if (isProd) {
    if (protocol !== "https:") {
      throw new Error(
        `Production application URL must use HTTPS protocol: ${rawUrl}`,
      );
    }
    if (
      cleanHostname === "localhost" ||
      cleanHostname.endsWith(".localhost") ||
      cleanHostname === "0.0.0.0"
    ) {
      throw new Error(
        `Production application URL cannot be localhost or 0.0.0.0: ${rawUrl}`,
      );
    }
    if (
      isIP(cleanHostname) !== 0 ||
      (rawHostname.startsWith("[") && rawHostname.endsWith("]"))
    ) {
      throw new Error(
        `Production application URL cannot be an IP address: ${rawUrl}`,
      );
    }
  }

  const pathname =
    parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
  return `${parsed.protocol}//${parsed.host}${pathname}`;
}

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  loadMonorepoEnv();

  const nodeEnvRaw = env.NODE_ENV;
  const nodeEnv = (
    nodeEnvRaw === "production" ||
    nodeEnvRaw === "development" ||
    nodeEnvRaw === "test"
      ? nodeEnvRaw
      : null
  ) as ApiConfig["nodeEnv"] | null;

  if (!nodeEnv) {
    throw new Error(
      `Invalid or missing NODE_ENV. Expected one of: development, test, production`,
    );
  }

  const host = getOptionalString(env, "AVANA_API_HOST", "127.0.0.1");
  const portRaw = getOptionalString(env, "AVANA_API_PORT", "3000");
  const port = parsePort(portRaw);

  const jsonBodyLimitRaw = getOptionalString(
    env,
    "AVANA_HTTP_JSON_BODY_LIMIT",
    "1mb",
  );

  // Fastify v5 expects `bodyLimit` to be an integer (bytes), not a human-readable string.
  const jsonBodyLimitBytes = jsonBodyLimitRaw.endsWith("mb")
    ? Math.floor(Number(jsonBodyLimitRaw.slice(0, -2)) * 1024 * 1024)
    : jsonBodyLimitRaw.endsWith("kb")
      ? Math.floor(Number(jsonBodyLimitRaw.slice(0, -2)) * 1024)
      : Number(jsonBodyLimitRaw);

  if (!Number.isInteger(jsonBodyLimitBytes) || jsonBodyLimitBytes <= 0) {
    throw new Error(
      `Invalid AVANA_HTTP_JSON_BODY_LIMIT value: ${jsonBodyLimitRaw}`,
    );
  }

  const jsonBodyLimit = String(jsonBodyLimitBytes);

  const isProd = nodeEnv === "production";
  const cookieSecure = parseCookieSecure(env, isProd);
  const cookieDomain = parseCookieDomain(env, isProd ? "aavana.ir" : undefined);
  const defaultCorsOrigins = isProd
    ? "https://aavana.ir,https://www.aavana.ir"
    : "http://localhost:5173,http://localhost:5174,http://127.0.0.1:5173,http://127.0.0.1:5174";

  const rawCorsOrigins = getOptionalString(
    env,
    "AVANA_CORS_ORIGIN",
    defaultCorsOrigins,
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  // Wildcard '*' is disallowed when credentials: true
  const corsOrigins = rawCorsOrigins.filter((origin) => origin !== "*");
  if (corsOrigins.length === 0) {
    corsOrigins.push(isProd ? "https://aavana.ir" : "http://localhost:5173");
  }

  // Canonical Public Frontend Application URL (strictly decoupled from CORS)
  const defaultAppUrl = isProd ? "https://aavana.ir" : "http://localhost:5173";
  const rawAppUrl = getOptionalString(
    env,
    "AVANA_APP_URL",
    getOptionalString(
      env,
      "APP_URL",
      getOptionalString(env, "FRONTEND_URL", defaultAppUrl),
    ),
  );
  const appUrl = validateAppUrl(rawAppUrl, isProd);

  function localDatabaseUrl(): string {
    const user = "avana";
    const password = "avana";
    const host = "localhost";
    const port = "5432";
    const db = "avana";
    return `postgres://${user}:${password}@${host}:${port}/${db}?sslmode=disable`;
  }

  const databaseUrl =
    getOptionalString(env, "RUNTIME_DATABASE_URL", "") ||
    getOptionalString(env, "DATABASE_URL", localDatabaseUrl());

  // Fail-closed Worker safety guard: Worker mode MUST NEVER connect to remote/production database
  if (env.WORKER_MODE === "true" || Boolean(env.WORKER_ID)) {
    try {
      const parsed = new URL(databaseUrl);
      const allowedHosts = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0", "postgres", "host.docker.internal"]);
      if (!allowedHosts.has(parsed.hostname.toLowerCase()) && !/^127\.\d+\.\d+\.\d+$/.test(parsed.hostname)) {
        throw new Error(`Worker mode cannot connect to non-local database host: ${parsed.hostname}`);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`[SECURITY] Worker database safety check failed: ${message}`);
    }
  }

  return {
    nodeEnv,
    server: { host, port },
    http: { jsonBodyLimit },
    logging: {
      redactHeaders: ["authorization", "cookie", "set-cookie"],
      level: nodeEnv === "test" ? "silent" : "info",
    },
    appUrl,
    security: {
      cors: {
        origin: corsOrigins,
        credentials: true,
      },
      rateLimit: {
        max: nodeEnv === "test" ? 1000 : 100,
        timeWindowMs: 60_000, // 1 minute
      },
    },
    session: {
      cookieName: getOptionalString(env, "AVANA_SESSION_COOKIE", "avana_session"),
      secure: cookieSecure,
      sameSite: "lax",
      maxAgeMs: parseSessionMaxAge(env, 14 * 24 * 60 * 60 * 1000), // 14 days default
      path: "/",
      domain: cookieDomain,
    },
    csrf: {
      cookieName: getOptionalString(env, "AVANA_CSRF_COOKIE", "avana_csrf"),
      headerName: "x-csrf-token",
      tokenExpiryMs: 24 * 60 * 60 * 1000, // 24 hours
      secure: cookieSecure,
      sameSite: isProd ? "strict" : "lax",
      path: "/",
      domain: cookieDomain,
    },
    database: {
      url: databaseUrl,
    },
    storage: {
      local: {
        directory: resolveStorageDirectory(
          getOptionalString(
            env,
            "AVANA_STORAGE_LOCAL_DIRECTORY",
            "./storage/uploads",
          ),
        ),
      },
    },
    redis: {
      url: getOptionalString(env, "REDIS_URL", "redis://localhost:6379"),
    },
    email: {
      provider: getOptionalString(
        env,
        "EMAIL_PROVIDER",
        env.RESEND_API_KEY ? "resend" : "mock",
      ),
      resendApiKey: env.RESEND_API_KEY,
      from: getOptionalString(env, "EMAIL_FROM", "AVANA <onboarding@resend.dev>"),
    },
    sms: {
      provider: getOptionalString(
        env,
        "SMS_PROVIDER",
        nodeEnv === "test" ? "mock" : "console",
      ).toLowerCase(),
      apiUrl:
        env.MEDIANA_API_URL ||
        env.SMS_API_URL ||
        "https://api.mediana.ir",
      apiKey: env.MEDIANA_API_KEY || env.SMS_API_KEY,
      patternCode:
        env.MEDIANA_PATTERN_CODE ||
        env.SMS_PATTERN_CODE,
      timeoutMs:
        env.MEDIANA_TIMEOUT_MS || env.SMS_TIMEOUT_MS
          ? Number(env.MEDIANA_TIMEOUT_MS || env.SMS_TIMEOUT_MS)
          : 10_000,
      username: env.SMS_USERNAME,
      password: env.SMS_PASSWORD,
      sender: getOptionalString(env, "SMS_SENDER", "AVANA"),
    },
    auth: {
      verificationSecret: getOptionalString(
        env,
        "VERIFICATION_SECRET",
        // eslint-disable-next-line no-secrets/no-secrets
        "avana_verification_hmac_secret_2026_dev_key",
      ),
    },
    systemOrganizationId: getOptionalString(
      env,
      "SYSTEM_ORGANIZATION_ID",
      "b4a0b464-16db-4087-92b7-163a1e6f6776",
    ),
    generation: {
      aiProvider: getOptionalString(
        env,
        "AI_PRIMARY_PROVIDER",
        getOptionalString(
          env,
          "AI_CONTENT_PROVIDER",
          getOptionalString(env, "AI_PROVIDER", "gemini"),
        ),
      ),
      enableFallback: env.AI_ENABLE_FALLBACK === "true",
      queueName: getOptionalString(env, "AI_GENERATION_QUEUE", "content_generate"),
      geminiApiKey: env.GEMINI_API_KEY,
      geminiApiKeys: parseGeminiApiKeys(env),
      geminiKeyConfigs: parseGeminiKeyConfigs(env),
      geminiQuotas: parseGeminiQuotas(env),
      geminiModel: parseGeminiModel(env),
      geminiSocksProxyUrl: parseSocksProxyUrl(env.GEMINI_SOCKS_PROXY_URL),
      cloudflareAccountId: env.CLOUDFLARE_ACCOUNT_ID,
      cloudflareApiToken: env.CLOUDFLARE_API_TOKEN,
      cloudflareAiModel: getOptionalString(
        env,
        "CLOUDFLARE_AI_MODEL",
        "@cf/zai-org/glm-4.7-flash",
      ),
      groqApiKey: env.GROQ_API_KEY,
      groqModel: getOptionalString(
        env,
        "GROQ_MODEL",
        "openai/gpt-oss-120b",
      ),
      gapgptApiKey: env.GAPGPT_API_KEY,
      gapgptBaseUrl: env.GAPGPT_BASE_URL,
      gapgptModel: getOptionalString(env, "GAPGPT_MODEL", "gpt-5.6-luna"),
      arvancloudApiKey: env.ARVANCLOUD_API_KEY,
      arvancloudApiToken: env.ARVANCLOUD_API_TOKEN || env.ARVANCLOUD_API_KEY,
      arvancloudBaseUrl: getOptionalString(
        env,
        "ARVANCLOUD_BASE_URL",
        "https://arvancloudai.ir/gateway/models/DeepSeek-R1-qwen-7b-awq",
      ),
      arvancloudModel: getOptionalString(
        env,
        "ARVANCLOUD_MODEL",
        "DeepSeek-R1-qwen-7b-awq",
      ),
      arvancloudAuthScheme: env.ARVANCLOUD_AUTH_SCHEME,
      pricing: {
        inputPricePerMillionUsd: Number(
          getOptionalString(
            env,
            "AI_INPUT_TOKEN_PRICE_PER_MILLION_USD",
            getOptionalString(
              env,
              "GENERATION_INPUT_PRICE_PER_M_USD",
              "0.14",
            ),
          ),
        ),
        outputPricePerMillionUsd: Number(
          getOptionalString(
            env,
            "AI_OUTPUT_TOKEN_PRICE_PER_MILLION_USD",
            getOptionalString(
              env,
              "GENERATION_OUTPUT_PRICE_PER_M_USD",
              "0.28",
            ),
          ),
        ),
        usdToTomanRate: Number(
          getOptionalString(env, "USD_TO_TOMAN_RATE", "100000"),
        ),
      },
    },
    userAi: {
      provider: getOptionalString(env, "USER_AI_PROVIDER", "gapgpt"),
      gapgptApiKey: env.GAPGPT_API_KEY,
      gapgptBaseUrl: getOptionalString(
        env,
        "GAPGPT_BASE_URL",
        "https://api.gapgpt.app/v1",
      ),
      gapgptModel: getOptionalString(
        env,
        "GAPGPT_USER_AI_MODEL",
        getOptionalString(env, "GAPGPT_MODEL", "deepseek-v4-flash"),
      ),
      openrouterApiKey: env.OPENROUTER_API_KEY,
      openrouterModel: getOptionalString(
        env,
        "OPENROUTER_USER_AI_MODEL",
        getOptionalString(env, "OPENROUTER_MODEL", "deepseek/deepseek-v4-flash-0731"),
      ),
      httpReferer: env.OPENROUTER_HTTP_REFERER,
      appTitle: getOptionalString(env, "OPENROUTER_TITLE", "AVANA"),
    },
    commerce: {
      provider: getOptionalString(env, "PAYMENT_PROVIDER", "disabled"),
      onlinePaymentEnabled: env.ONLINE_PAYMENT_ENABLED === "true",
      mockPaymentEnabled: env.MOCK_PAYMENT_ENABLED === "true",
      zarinpalMerchantId: env.ZARINPAL_MERCHANT_ID,
      zarinpalSandbox: env.ZARINPAL_SANDBOX !== "false",
      cardToCard: {
        enabled: env.CARD_TO_CARD_ENABLED !== "false",
        destinationCardNumber:
          env.CARD_TO_CARD_DESTINATION_NUMBER || "5894631131738239",
        cardholderName:
          env.CARD_TO_CARD_CARDHOLDER_NAME || "",
        instructions:
          env.CARD_TO_CARD_INSTRUCTIONS ||
          "لطفاً مبلغ دقیق را به شماره کارت فوق واریز کرده و سپس اطلاعات پرداخت را ثبت نمایید. سفارش شما پس از بررسی و تأیید نهایی فعال خواهد شد.",
      },
    },
    telegram: {
      enabled: env.TELEGRAM_ALERTS_ENABLED === "true",
      botToken: env.TELEGRAM_BOT_TOKEN?.trim() || undefined,
      adminChatId: env.TELEGRAM_ADMIN_CHAT_ID?.trim() || undefined,
      botUsername: getOptionalString(
        env,
        "TELEGRAM_BOT_USERNAME",
        "avana_alerts_bot",
      ).replace(/^@/, "").trim(),
      timeoutMs:
        env.TELEGRAM_TIMEOUT_MS && Number(env.TELEGRAM_TIMEOUT_MS) > 0
          ? Number(env.TELEGRAM_TIMEOUT_MS)
          : 5_000,
      apiBaseUrl: env.TELEGRAM_API_BASE_URL?.trim() || undefined,
      socksProxyUrl: env.TELEGRAM_SOCKS_PROXY_URL?.trim() || undefined,
    },
    analytics: {
      ga4MeasurementId: env.GA4_MEASUREMENT_ID?.trim() || undefined,
      ga4ApiSecret: env.GA4_API_SECRET?.trim() || undefined,
      debugMode: env.GA4_DEBUG_MODE === "true",
    },
  };
}
