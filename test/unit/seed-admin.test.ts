import { PGlite } from "@electric-sql/pglite";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/pglite";
import { boolean, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import createServerAuth from "#server/auth.config";
import { seedDefaultAdmin } from "#server/utils/seed-admin";

const authUser = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  role: text("role"),
  banned: boolean("banned").default(false),
  banReason: text("ban_reason"),
  banExpires: timestamp("ban_expires"),
});

const authSession = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => authUser.id, { onDelete: "cascade" }),
  impersonatedBy: text("impersonated_by"),
});

const authAccount = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => authUser.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").notNull(),
});

const authVerification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

const client = new PGlite();
const db = drizzle({ client });
const authDb = drizzle({
  client,
  schema: {
    user: authUser,
    session: authSession,
    account: authAccount,
    verification: authVerification,
  },
});

async function applyUserSchema(targetClient: PGlite) {
  const path = new URL(
    "../../server/db/migrations/postgresql/0000_better-auth.sql",
    import.meta.url,
  );
  const content = await readFile(path, "utf8");
  for (const statement of content.split("--> statement-breakpoint")) {
    if (statement.trim()) await targetClient.exec(statement);
  }
}

function createMockLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
  };
}

beforeAll(async () => {
  await applyUserSchema(client);
});

beforeEach(async () => {
  await client.exec(`DELETE FROM "user"`);
});

afterAll(async () => {
  await client.close();
});

describe("seedDefaultAdmin", () => {
  it("creates default admin when no admin exists and normalizes email and name", async () => {
    const createUser = vi.fn(async () => ({ user: { id: "admin-1" } }));
    const logger = createMockLogger();

    const result = await seedDefaultAdmin({
      db,
      createUser,
      logger,
      credentials: {
        email: "  Admin@Example.COM ",
        password: "strong-password-123",
        name: "   ",
      },
    });

    expect(result).toEqual({ status: "created", email: "admin@example.com" });
    expect(createUser).toHaveBeenCalledTimes(1);
    expect(createUser).toHaveBeenCalledWith({
      email: "admin@example.com",
      password: "strong-password-123",
      name: "Administrator",
      role: "admin",
    });
    expect(logger.info).toHaveBeenCalledWith(
      "[seed-admin] Created default administrator account for admin@example.com.",
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("skips silently when an admin exists regardless of comma-separated spacing or ban state", async () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    const cases = [
      `INSERT INTO "user" (id, name, email, role) VALUES ('u1', 'Ops', 'ops@example.com', 'admin')`,
      `INSERT INTO "user" (id, name, email, role) VALUES ('u2', 'Ops', 'ops@example.com', 'user, admin')`,
      `INSERT INTO "user" (id, name, email, role, banned, ban_expires) VALUES ('u3', 'Banned', 'banned@example.com', 'admin', true, '${future}')`,
    ];

    for (const statement of cases) {
      await client.exec(`DELETE FROM "user"`);
      await client.exec(statement);

      const createUser = vi.fn();
      const logger = createMockLogger();
      const result = await seedDefaultAdmin({
        db,
        createUser,
        logger,
        credentials: {
          email: "new-admin@example.com",
          password: "strong-password-123",
        },
      });

      expect(result).toEqual({ status: "skipped", reason: "admin_exists" });
      expect(createUser).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    }
  });

  it("does not treat substring role names like superadmin as an existing admin", async () => {
    await client.exec(
      `INSERT INTO "user" (id, name, email, role) VALUES ('u1', 'Other', 'other@example.com', 'superadmin')`,
    );

    const createUser = vi.fn(async () => ({}));
    const result = await seedDefaultAdmin({
      db,
      createUser,
      logger: createMockLogger(),
      credentials: {
        email: "admin@example.com",
        password: "strong-password-123",
      },
    });

    expect(result).toEqual({ status: "created", email: "admin@example.com" });
    expect(createUser).toHaveBeenCalledTimes(1);
  });

  it("normalizes non-string values coerced by runtime config parsing", async () => {
    const createUser = vi.fn(async () => ({}));
    const result = await seedDefaultAdmin({
      db,
      createUser,
      logger: createMockLogger(),
      credentials: {
        email: "admin@example.com",
        password: 12345678 as unknown as string,
        name: 42 as unknown as string,
      },
    });

    expect(result).toEqual({ status: "created", email: "admin@example.com" });
    expect(createUser).toHaveBeenCalledWith({
      email: "admin@example.com",
      password: "12345678",
      name: "42",
      role: "admin",
    });

    await client.exec(`DELETE FROM "user"`);
    const badEmailResult = await seedDefaultAdmin({
      db,
      createUser: vi.fn(),
      logger: createMockLogger(),
      credentials: {
        email: 12345 as unknown as string,
        password: "strong-password-123",
      },
    });
    expect(badEmailResult).toEqual({ status: "skipped", reason: "invalid_credentials" });
  });

  it("skips and warns when email or password is missing", async () => {
    const createUser = vi.fn();
    const logger = createMockLogger();

    const missingPassword = await seedDefaultAdmin({
      db,
      createUser,
      logger,
      credentials: { email: "admin@example.com", password: "" },
    });
    const missingEmail = await seedDefaultAdmin({
      db,
      createUser,
      logger,
      credentials: { email: "   ", password: "strong-password-123" },
    });

    expect(missingPassword).toEqual({ status: "skipped", reason: "missing_credentials" });
    expect(missingEmail).toEqual({ status: "skipped", reason: "missing_credentials" });
    expect(createUser).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it("skips and warns without logging the password when credentials are invalid", async () => {
    const createUser = vi.fn();
    const logger = createMockLogger();
    const secretShort = "1234567";

    const badEmail = await seedDefaultAdmin({
      db,
      createUser,
      logger,
      credentials: { email: "not-an-email", password: "strong-password-123" },
    });
    const shortPassword = await seedDefaultAdmin({
      db,
      createUser,
      logger,
      credentials: { email: "admin@example.com", password: secretShort },
    });

    expect(badEmail).toEqual({ status: "skipped", reason: "invalid_credentials" });
    expect(shortPassword).toEqual({ status: "skipped", reason: "invalid_credentials" });
    expect(createUser).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(2);
    const warnings = logger.warn.mock.calls.flat().join("\n");
    expect(warnings).not.toContain(secretShort);
  });

  it("handles duplicate email silently if another process seeded an admin, and warns if held by non-admin", async () => {
    const logger = createMockLogger();
    const duplicateErr = Object.assign(new Error("User already exists. Use another email."), {
      body: { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" },
    });

    const raceResult = await seedDefaultAdmin({
      db,
      logger,
      credentials: { email: "admin@example.com", password: "strong-password-123" },
      createUser: async () => {
        await client.exec(
          `INSERT INTO "user" (id, name, email, role) VALUES ('u-race', 'Race Admin', 'admin@example.com', 'admin')`,
        );
        throw duplicateErr;
      },
    });

    expect(raceResult).toEqual({ status: "skipped", reason: "admin_exists" });
    expect(logger.warn).not.toHaveBeenCalled();

    await client.exec(`DELETE FROM "user"`);
    await client.exec(
      `INSERT INTO "user" (id, name, email, role) VALUES ('u-std', 'Standard', 'admin@example.com', 'user')`,
    );

    const takenResult = await seedDefaultAdmin({
      db,
      logger,
      credentials: { email: "admin@example.com", password: "strong-password-123" },
      createUser: async () => {
        throw duplicateErr;
      },
    });

    expect(takenResult).toEqual({ status: "skipped", reason: "email_taken_non_admin" });
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("retries when user table is missing (42P01), succeeds once created, and supports AbortSignal", async () => {
    const retryClient = new PGlite();
    const retryDb = drizzle({ client: retryClient });

    try {
      const logger = createMockLogger();
      const missingResult = await seedDefaultAdmin({
        db: retryDb,
        logger,
        retryDelaysMs: [1],
        credentials: { email: "admin@example.com", password: "strong-password-123" },
        createUser: vi.fn(),
      });
      expect(missingResult).toEqual({ status: "skipped", reason: "table_missing" });
      expect(logger.warn).toHaveBeenCalledTimes(1);

      let selectCalls = 0;
      const wrappedDb = {
        select: (...args: Parameters<typeof retryDb.select>) => {
          selectCalls++;
          if (selectCalls === 2) {
            return {
              from: (...fromArgs: unknown[]) => ({
                where: () => ({
                  limit: async () => {
                    await applyUserSchema(retryClient);
                    const builder = retryDb.select(...args) as unknown as {
                      from: (...a: unknown[]) => {
                        where: (...b: unknown[]) => { limit: (n: number) => Promise<unknown[]> };
                      };
                    };
                    return builder
                      .from(...fromArgs)
                      .where(undefined)
                      .limit(1);
                  },
                }),
              }),
            };
          }
          return retryDb.select(...args);
        },
      } as typeof retryDb;

      const createUser = vi.fn(async () => ({}));
      const recovered = await seedDefaultAdmin({
        db: wrappedDb,
        logger: createMockLogger(),
        retryDelaysMs: [5, 5],
        credentials: { email: "admin@example.com", password: "strong-password-123" },
        createUser,
      });

      expect(recovered).toEqual({ status: "created", email: "admin@example.com" });
      expect(selectCalls).toBe(2);
      expect(createUser).toHaveBeenCalledTimes(1);
    } finally {
      await retryClient.close();
    }

    const abortClient = new PGlite();
    const abortDb = drizzle({ client: abortClient });
    try {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 5);
      const aborted = await seedDefaultAdmin({
        db: abortDb,
        logger: createMockLogger(),
        retryDelaysMs: [5000],
        signal: controller.signal,
        credentials: { email: "admin@example.com", password: "strong-password-123" },
        createUser: vi.fn(),
      });
      expect(aborted).toEqual({ status: "skipped", reason: "aborted" });
    } finally {
      await abortClient.close();
    }
    // Starting a second PGlite instance takes several seconds on a busy machine.
  }, 20_000);

  it("blocks public sign-up and seeds a working admin through Better Auth", async () => {
    const serverConfig = createServerAuth({} as never);
    const auth = betterAuth({
      ...serverConfig,
      secret: "s".repeat(32),
      baseURL: "http://localhost:3000",
      database: drizzleAdapter(authDb, { provider: "pg" }),
    });

    await expect(
      auth.api.signUpEmail({
        body: {
          name: "Public User",
          email: "public@example.com",
          password: "strong-password-123",
        },
      }),
    ).rejects.toMatchObject({
      body: { code: "EMAIL_PASSWORD_SIGN_UP_DISABLED" },
    });

    const logger = createMockLogger();
    const first = await seedDefaultAdmin({
      db,
      logger,
      credentials: {
        email: "admin@example.com",
        password: "strong-password-123",
        name: "Store Admin",
      },
      createUser: (body) => auth.api.createUser({ body }),
    });
    expect(first).toEqual({ status: "created", email: "admin@example.com" });

    const signedIn = await auth.api.signInEmail({
      body: {
        email: "admin@example.com",
        password: "strong-password-123",
      },
    });
    expect(signedIn.user.email).toBe("admin@example.com");
    expect(signedIn.user.role).toBe("admin");

    const createUserSpy = vi.fn((body) => auth.api.createUser({ body }));
    const second = await seedDefaultAdmin({
      db,
      logger,
      credentials: {
        email: "other-admin@example.com",
        password: "another-password-123",
      },
      createUser: createUserSpy,
    });
    expect(second).toEqual({ status: "skipped", reason: "admin_exists" });
    expect(createUserSpy).not.toHaveBeenCalled();
  });
});
