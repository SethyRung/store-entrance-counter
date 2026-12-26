import { randomUUID } from "node:crypto";
import { db } from "hub:db";
import { and, eq } from "drizzle-orm";
import { createError } from "h3";
import type { CountingConfigSummary } from "#shared/types/counter";
import type { TableDiaryConfig } from "#shared/types/tables";
import { buildChannelRtspUrl } from "#shared/utils/rtsp-url";
import {
  DEFAULT_COUNTING_CONFIG,
  normalizeCameraMetadata,
  rtspUrlSchema,
  type AdminSettingsResponse,
  type CameraCountingMetadata,
  type SettingsUpdateInput,
} from "#shared/utils/settings";
import { DEFAULT_TABLE_DIARY_CONFIG, findTableZoneConflict } from "#shared/utils/tables";
import { appSettings } from "#server/db/schema";
import { settingsEncryptionKey } from "#server/utils/cctv-secrets";
import {
  GLOBAL_RTSP_KEY,
  protectSettings,
  revealSettings,
  storedSettingsSchema,
} from "#server/utils/settings-data";

export interface RuntimeAppSettings {
  cameras: Record<string, string>;
  cameraIds?: string[];
  cameraLabels?: Record<string, string>;
  cameraMetadata: Record<string, CameraCountingMetadata>;
  counting: CountingConfigSummary;
  tableDiary: TableDiaryConfig;
  geminiApiKey?: string;
}

type SettingsReloader = (settings: RuntimeAppSettings) => unknown | Promise<unknown>;

let reloader: SettingsReloader | undefined;

export function registerSettingsReloader(handler?: SettingsReloader) {
  reloader = handler;
}

function getAppSecret() {
  return import.meta.dev && process.env.NUXT_APP_SECRET_GENERATED === "1"
    ? ""
    : (useRuntimeConfig().appSecret ?? "");
}

export function trySettingsEncryptionKey() {
  const secret = getAppSecret();
  if (secret.length < 32) return null;
  return settingsEncryptionKey(secret);
}

export async function loadAppSettings(): Promise<RuntimeAppSettings> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.id, 1));
  if (!row) {
    return {
      cameras: {},
      cameraIds: [],
      cameraLabels: {},
      cameraMetadata: {},
      counting: { ...DEFAULT_COUNTING_CONFIG },
      tableDiary: { ...DEFAULT_TABLE_DIARY_CONFIG },
    };
  }

  try {
    const { cameras, cameraMetadata, counting, tableDiary, geminiApiKey } = revealSettings(
      row,
      settingsEncryptionKey(getAppSecret()),
    );
    const { cameraIds, cameraLabels } = storedSettingsSchema.parse(row.value);
    return {
      cameras,
      cameraMetadata,
      counting,
      tableDiary,
      geminiApiKey,
      cameraIds,
      cameraLabels: cameraLabels ?? {},
    };
  } catch {
    throw createError({
      statusCode: 503,
      statusMessage: "Could not read saved settings. Check NUXT_APP_SECRET.",
    });
  }
}

function formatAdminSettings(
  row: typeof appSettings.$inferSelect | undefined,
  encryptionReady: boolean,
): AdminSettingsResponse {
  if (!row) {
    return {
      hasGeminiApiKey: false,
      hasGlobalRtsp: false,
      counting: { ...DEFAULT_COUNTING_CONFIG },
      tableDiary: { ...DEFAULT_TABLE_DIARY_CONFIG },
      cameras: [],
      version: 0,
      encryptionReady,
      updatedAt: null,
      updatedBy: null,
    };
  }

  const parsed = storedSettingsSchema.safeParse(row.value);
  if (!parsed.success) {
    throw createError({
      statusCode: 503,
      statusMessage: "Could not read saved settings format.",
    });
  }

  const labels = parsed.data.cameraLabels ?? {};
  const metadataMap = parsed.data.cameraMetadata ?? {};
  return {
    hasGeminiApiKey: Boolean(row.secrets["gemini:api-key"]),
    hasGlobalRtsp: Boolean(row.secrets[GLOBAL_RTSP_KEY]),
    counting: parsed.data.counting ?? { ...DEFAULT_COUNTING_CONFIG },
    tableDiary: parsed.data.tableDiary ?? { ...DEFAULT_TABLE_DIARY_CONFIG },
    cameras: parsed.data.cameraIds.map((id) => {
      const meta = normalizeCameraMetadata(metadataMap[id]);
      const channel = parsed.data.cameraChannels?.[id];
      return {
        id,
        label: labels[id] ?? id,
        hasUrl: Boolean(row.secrets[id]),
        globalChannel: typeof channel === "number" ? channel : undefined,
        viewSide: meta.viewSide,
        doorNotes: meta.doorNotes,
        doorGeometry: meta.doorGeometry,
        hasReferenceImage: Boolean(meta.referenceImage),
        referenceImage: meta.referenceImage,
        tableZones: meta.tableZones,
        tableReferenceImage: meta.tableReferenceImage,
        counterArea: meta.counterArea,
        counterReferenceImage: meta.counterReferenceImage,
      };
    }),
    version: row.version,
    encryptionReady,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy ?? null,
  };
}

export async function getAdminSettings(): Promise<AdminSettingsResponse> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1);
  return formatAdminSettings(row, Boolean(trySettingsEncryptionKey()));
}

export async function saveAdminSettings(
  input: SettingsUpdateInput,
  userId: string | null,
): Promise<AdminSettingsResponse> {
  const key = trySettingsEncryptionKey();
  if (!key) {
    throw createError({
      statusCode: 503,
      statusMessage:
        "Set a persistent NUXT_APP_SECRET of at least 32 characters before saving settings.",
    });
  }

  const [existingRow] = await db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1);
  const currentVersion = existingRow?.version ?? 0;
  if (currentVersion !== input.version) {
    throw createError({
      statusCode: 409,
      statusMessage: "Settings changed elsewhere. Reload before saving.",
    });
  }

  let existing: ReturnType<typeof revealSettings> | undefined;
  if (existingRow) {
    try {
      existing = revealSettings(existingRow, key);
    } catch {
      throw createError({
        statusCode: 503,
        statusMessage: "Could not read saved settings. Check NUXT_APP_SECRET.",
      });
    }
  }

  const nextGeminiApiKey = input.clearGeminiApiKey
    ? undefined
    : input.geminiApiKey || existing?.geminiApiKey;
  const globalRtsp = input.globalRtsp ?? existing?.globalRtsp;

  const usedIds = new Set(
    input.cameras.map((cam) => cam.id).filter((id): id is string => Boolean(id)),
  );
  const nextCameraId = () => {
    let id: string;
    do {
      id = `cam_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    } while (usedIds.has(id));
    usedIds.add(id);
    return id;
  };

  const cameraIds: string[] = [];
  const cameraLabels: Record<string, string> = {};
  const cameraChannels = new Map<string, number>();
  const cameraMetadata: Record<string, CameraCountingMetadata> = {};
  const mergedCameras: Record<string, string> = {};

  for (const cam of input.cameras) {
    const id = cam.id ?? nextCameraId();
    cameraIds.push(id);
    cameraLabels[id] = cam.label;

    // Keep the assigned channel available for a later reset after a custom URL is saved.
    const globalChannel = cam.useGlobalChannel ?? existing?.cameraChannels?.[id];
    if (typeof globalChannel === "number") cameraChannels.set(id, globalChannel);

    let rtspUrl = cam.rtspUrl;
    if (cam.useGlobalChannel !== undefined) {
      if (!globalRtsp) {
        throw createError({
          statusCode: 400,
          statusMessage: "Set up the recorder connection first.",
        });
      }
      rtspUrl = buildChannelRtspUrl(globalRtsp, cam.useGlobalChannel);
    }

    if (rtspUrl) {
      const urlCheck = rtspUrlSchema.safeParse(rtspUrl);
      if (!urlCheck.success) {
        throw createError({
          statusCode: 400,
          statusMessage: `Camera "${cam.label}": ${urlCheck.error.issues[0]?.message ?? "Invalid RTSP URL."}`,
        });
      }
      mergedCameras[id] = urlCheck.data;
    } else if (existing?.cameras[id]) {
      mergedCameras[id] = existing.cameras[id]!;
    } else {
      throw createError({
        statusCode: 400,
        statusMessage: `Enter an RTSP URL for new camera "${cam.label}".`,
      });
    }

    const prevMeta = existing?.cameraMetadata[id];
    const nextReferenceImage = cam.clearReferenceImage
      ? null
      : cam.referenceImage !== undefined
        ? cam.referenceImage
        : (prevMeta?.referenceImage ?? null);
    const nextDoorGeometry =
      cam.clearReferenceImage && cam.doorGeometry === undefined
        ? null
        : cam.doorGeometry !== undefined
          ? cam.doorGeometry
          : (prevMeta?.doorGeometry ?? null);

    const counterArea =
      cam.counterArea === undefined ? (prevMeta?.counterArea ?? null) : cam.counterArea;
    const tableZones = cam.tableZones ?? prevMeta?.tableZones ?? [];

    cameraMetadata[id] = {
      viewSide: cam.viewSide,
      doorNotes: cam.doorNotes,
      doorGeometry: nextDoorGeometry,
      referenceImage: nextReferenceImage,
      tableZones,
      tableReferenceImage: tableZones.length
        ? (cam.tableReferenceImage ?? prevMeta?.tableReferenceImage ?? null)
        : null,
      counterArea,
      counterReferenceImage: counterArea
        ? (cam.counterReferenceImage ?? prevMeta?.counterReferenceImage ?? null)
        : null,
    };
  }

  // Checked here because zones omitted from the request are kept from the saved row.
  const zoneConflict = findTableZoneConflict(
    Object.values(cameraMetadata).flatMap((meta) => meta.tableZones),
  );
  if (zoneConflict) throw createError({ statusCode: 400, statusMessage: zoneConflict });

  const tableDiary = input.tableDiary ?? existing?.tableDiary ?? { ...DEFAULT_TABLE_DIARY_CONFIG };

  const nextRuntimeSettings: RuntimeAppSettings = {
    cameras: mergedCameras,
    cameraIds,
    cameraLabels,
    cameraMetadata,
    counting: input.counting,
    tableDiary,
    geminiApiKey: nextGeminiApiKey,
  };
  const protectedRecord = protectSettings(
    { ...nextRuntimeSettings, globalRtsp, cameraChannels: Object.fromEntries(cameraChannels) },
    key,
    { cameraOrder: cameraIds, cameraLabels, cameraMetadata, counting: input.counting, tableDiary },
  );

  const [saved] =
    input.version === 0
      ? await db
          .insert(appSettings)
          .values({
            id: 1,
            ...protectedRecord,
            version: 1,
            updatedBy: userId,
          })
          .onConflictDoNothing({ target: appSettings.id })
          .returning()
      : await db
          .update(appSettings)
          .set({
            ...protectedRecord,
            version: input.version + 1,
            updatedAt: new Date(),
            updatedBy: userId,
          })
          .where(and(eq(appSettings.id, 1), eq(appSettings.version, input.version)))
          .returning();

  if (!saved) {
    throw createError({
      statusCode: 409,
      statusMessage: "Settings changed elsewhere. Reload before saving.",
    });
  }

  await reloader?.(nextRuntimeSettings);
  return formatAdminSettings(saved, true);
}
