import { db } from "hub:db";
import { eq } from "drizzle-orm";
import { createError } from "h3";
import { appSettings } from "../db/schema";

export async function loadAppSettings() {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.id, 1));
  if (!row) return { cameras: {}, geminiMode: "mock" as const };

  try {
    const appSecret =
      import.meta.dev && process.env.NUXT_APP_SECRET_GENERATED === "1"
        ? ""
        : useRuntimeConfig().appSecret;
    return revealSettings(row, settingsEncryptionKey(appSecret));
  } catch {
    throw createError({
      statusCode: 503,
      statusMessage: "Could not read saved settings. Check NUXT_APP_SECRET.",
    });
  }
}
