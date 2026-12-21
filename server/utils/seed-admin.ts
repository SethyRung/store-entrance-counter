import { sql } from "drizzle-orm";
import { type PgDatabase, pgTable, text } from "drizzle-orm/pg-core";
import { z } from "zod";

// Local table reference avoids duplicating Better Auth's generated `user` schema in server/db/schema.ts.
const authUsers = pgTable("user", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  role: text("role"),
});

export interface SeedAdminCredentials {
  email?: string;
  password?: string;
  name?: string;
}

export interface CreateAdminUserBody {
  email: string;
  password: string;
  name: string;
  role: "admin";
}

export type SeedAdminResult =
  | { status: "created"; email: string }
  | {
      status: "skipped";
      reason:
        | "admin_exists"
        | "missing_credentials"
        | "invalid_credentials"
        | "table_missing"
        | "email_taken_non_admin"
        | "aborted";
    };

export interface SeedAdminOptions {
  db: PgDatabase<any, any, any>;
  createUser: (body: CreateAdminUserBody) => Promise<unknown>;
  credentials: SeedAdminCredentials;
  logger?: Pick<Console, "info" | "warn">;
  retryDelaysMs?: number[];
  signal?: AbortSignal;
}

const PG_UNIQUE_VIOLATION = "23505";
const PG_UNDEFINED_TABLE = "42P01";
const DEFAULT_RETRY_DELAYS_MS = [250, 500, 1000, 2000];
const DUPLICATE_USER_CODES = new Set([
  "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
  "USER_ALREADY_EXISTS",
]);

function toStringValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  return String(value);
}

function hasPgCode(error: unknown, targetCode: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    const record = current as { code?: unknown; cause?: unknown };
    if (record.code === targetCode) return true;
    current = record.cause;
  }
  return false;
}

function isDuplicateUserError(error: unknown): boolean {
  if (hasPgCode(error, PG_UNIQUE_VIOLATION)) return true;
  if (!error || typeof error !== "object") return false;

  const record = error as {
    code?: unknown;
    message?: unknown;
    body?: { code?: unknown; message?: unknown };
  };
  if (typeof record.code === "string" && DUPLICATE_USER_CODES.has(record.code)) return true;
  if (typeof record.body?.code === "string" && DUPLICATE_USER_CODES.has(record.body.code)) {
    return true;
  }

  const message =
    typeof record.body?.message === "string"
      ? record.body.message
      : typeof record.message === "string"
        ? record.message
        : "";
  return message.toLowerCase().includes("already exists");
}

function waitForDelay(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(!signal?.aborted);
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function hasExistingAdmin(db: PgDatabase<any, any, any>): Promise<boolean> {
  const rows = await db
    .select({ id: authUsers.id })
    .from(authUsers)
    .where(
      sql`EXISTS (SELECT 1 FROM unnest(string_to_array(${authUsers.role}, ',')) AS r WHERE btrim(r) = 'admin')`,
    )
    .limit(1);
  return rows.length > 0;
}

export async function seedDefaultAdmin(options: SeedAdminOptions): Promise<SeedAdminResult> {
  const {
    db,
    createUser,
    credentials,
    logger = console,
    retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
    signal,
  } = options;

  // Nitro does not await async plugins, so retry briefly while dev migrations create the `user` table.
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) return { status: "skipped", reason: "aborted" };
    try {
      if (await hasExistingAdmin(db)) {
        return { status: "skipped", reason: "admin_exists" };
      }
      break;
    } catch (err) {
      if (!hasPgCode(err, PG_UNDEFINED_TABLE)) throw err;
      const delay = retryDelaysMs[attempt];
      if (delay === undefined) {
        logger.warn("[seed-admin] user table not found; run migrations before seeding.");
        return { status: "skipped", reason: "table_missing" };
      }
      const completed = await waitForDelay(delay, signal);
      if (!completed) return { status: "skipped", reason: "aborted" };
    }
  }

  if (signal?.aborted) return { status: "skipped", reason: "aborted" };

  const email = toStringValue(credentials.email).trim().toLowerCase();
  const password = toStringValue(credentials.password);
  const name = toStringValue(credentials.name).trim() || "Administrator";

  if (!email || !password) {
    logger.warn(
      "[seed-admin] No administrator account exists and NUXT_ADMIN_EMAIL/NUXT_ADMIN_PASSWORD are not set. Set them and restart to create the default admin.",
    );
    return { status: "skipped", reason: "missing_credentials" };
  }

  if (!z.email().safeParse(email).success) {
    logger.warn(`[seed-admin] Invalid NUXT_ADMIN_EMAIL "${email}"; skipping admin creation.`);
    return { status: "skipped", reason: "invalid_credentials" };
  }

  if (password.length < 8 || password.length > 128) {
    logger.warn(
      "[seed-admin] NUXT_ADMIN_PASSWORD must be between 8 and 128 characters; skipping admin creation.",
    );
    return { status: "skipped", reason: "invalid_credentials" };
  }

  try {
    await createUser({
      email,
      password,
      name,
      role: "admin",
    });
    logger.info(`[seed-admin] Created default administrator account for ${email}.`);
    return { status: "created", email };
  } catch (err) {
    if (!isDuplicateUserError(err)) throw err;
    if (await hasExistingAdmin(db)) {
      return { status: "skipped", reason: "admin_exists" };
    }
    logger.warn(
      `[seed-admin] User ${email} already exists without admin role. Promote the account or set a different NUXT_ADMIN_EMAIL.`,
    );
    return { status: "skipped", reason: "email_taken_non_admin" };
  }
}
