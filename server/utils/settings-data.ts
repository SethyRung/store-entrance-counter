import { z } from "zod";
import type { CountingConfigSummary } from "#shared/types/counter";
import type { TableDiaryConfig } from "#shared/types/tables";
import { rtspChannelSchema, rtspConnectionSchema } from "#shared/utils/rtsp-url";
import {
  DEFAULT_COUNTING_CONFIG,
  cameraIdSchema,
  cameraLabelSchema,
  countingConfigSchema,
  normalizeCameraMetadata,
  rtspUrlSchema,
  storedCameraMetadataSchema,
  type CameraCountingMetadata,
} from "#shared/utils/settings";
import { DEFAULT_TABLE_DIARY_CONFIG, tableDiaryConfigSchema } from "#shared/utils/tables";
import type { appSettings } from "#server/db/schema";
import { decryptSettingSecret, encryptSettingSecret } from "#server/utils/cctv-secrets";

const geminiKeyName = "gemini:api-key";
export const GLOBAL_RTSP_KEY = "cameras:global-rtsp";
const cameraChannelsSchema = z.record(cameraIdSchema, rtspChannelSchema);

export const settingsInput = z.strictObject({
  cameras: z.record(cameraIdSchema, rtspUrlSchema).default({}),
  geminiApiKey: z.string().trim().min(1).optional(),
  globalRtsp: rtspConnectionSchema.optional(),
  cameraChannels: cameraChannelsSchema.optional(),
  cameraMetadata: z.record(cameraIdSchema, storedCameraMetadataSchema).optional(),
  counting: countingConfigSchema.optional(),
  tableDiary: tableDiaryConfigSchema.optional(),
});

// Non-strict so legacy rows that still include geminiMode continue to parse cleanly.
export const storedSettingsSchema = z.object({
  cameraIds: z.array(cameraIdSchema),
  cameraLabels: z.record(cameraIdSchema, cameraLabelSchema).optional(),
  cameraChannels: cameraChannelsSchema.optional(),
  cameraMetadata: z.record(cameraIdSchema, storedCameraMetadataSchema).optional(),
  counting: countingConfigSchema.optional(),
  tableDiary: tableDiaryConfigSchema.optional(),
});
type SettingsRecord = Pick<typeof appSettings.$inferSelect, "value" | "secrets">;

export function protectSettings(
  input: z.infer<typeof settingsInput>,
  key: Buffer,
  options?: {
    cameraOrder?: readonly string[];
    cameraLabels?: Readonly<Record<string, string>>;
    cameraMetadata?: Readonly<Record<string, CameraCountingMetadata>>;
    counting?: CountingConfigSummary;
    tableDiary?: TableDiaryConfig;
  },
): SettingsRecord {
  const secrets = Object.fromEntries(
    Object.entries(input.cameras).map(([id, url]) => [id, encryptSettingSecret(url, id, key)]),
  );
  if (input.geminiApiKey) {
    secrets[geminiKeyName] = encryptSettingSecret(input.geminiApiKey, geminiKeyName, key);
  }
  if (input.globalRtsp) {
    secrets[GLOBAL_RTSP_KEY] = encryptSettingSecret(
      JSON.stringify(input.globalRtsp),
      GLOBAL_RTSP_KEY,
      key,
    );
  }
  const cameraIds = options?.cameraOrder ? [...options.cameraOrder] : Object.keys(input.cameras);
  const hasLabels = options?.cameraLabels && Object.keys(options.cameraLabels).length > 0;
  const rawMetadata = options?.cameraMetadata ?? input.cameraMetadata;
  const hasMetadata = Boolean(rawMetadata && Object.keys(rawMetadata).length > 0);
  const counting = options?.counting ?? input.counting ?? { ...DEFAULT_COUNTING_CONFIG };

  return {
    value: {
      cameraIds,
      ...(hasLabels ? { cameraLabels: { ...options?.cameraLabels } } : {}),
      ...(input.cameraChannels && Object.keys(input.cameraChannels).length
        ? { cameraChannels: input.cameraChannels }
        : {}),
      ...(hasMetadata
        ? {
            cameraMetadata: Object.fromEntries(
              cameraIds
                .filter((id) => rawMetadata?.[id])
                .map((id) => [id, normalizeCameraMetadata(rawMetadata?.[id])]),
            ),
          }
        : {}),
      counting,
      tableDiary: options?.tableDiary ?? input.tableDiary ?? { ...DEFAULT_TABLE_DIARY_CONFIG },
    },
    secrets,
  };
}

export function revealSettings(record: SettingsRecord, key: Buffer) {
  const parsed = storedSettingsSchema.parse(record.value);
  const credentials = record.secrets;
  const cameras = Object.fromEntries(
    parsed.cameraIds.map((id) => [
      id,
      rtspUrlSchema.parse(decryptSettingSecret(credentials[id] ?? "", id, key)),
    ]),
  );
  const cameraMetadata = Object.fromEntries(
    parsed.cameraIds.map((id) => [id, normalizeCameraMetadata(parsed.cameraMetadata?.[id])]),
  );
  const geminiApiKey = credentials[geminiKeyName]
    ? decryptSettingSecret(credentials[geminiKeyName], geminiKeyName, key)
    : undefined;
  const globalRtsp = credentials[GLOBAL_RTSP_KEY]
    ? rtspConnectionSchema.parse(
        JSON.parse(decryptSettingSecret(credentials[GLOBAL_RTSP_KEY], GLOBAL_RTSP_KEY, key)),
      )
    : undefined;
  return {
    cameras,
    cameraMetadata,
    counting: parsed.counting ?? { ...DEFAULT_COUNTING_CONFIG },
    tableDiary: parsed.tableDiary ?? { ...DEFAULT_TABLE_DIARY_CONFIG },
    geminiApiKey,
    globalRtsp,
    cameraChannels: parsed.cameraChannels,
  };
}
