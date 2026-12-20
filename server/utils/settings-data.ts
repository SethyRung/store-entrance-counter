import { z } from "zod";
import type { appSettings } from "../db/schema";
import { decryptSettingSecret, encryptSettingSecret } from "./cctv-secrets";

const cameraId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const cameraUrl = z
  .string()
  .trim()
  .refine((url) => /^rtsps?:\/\//i.test(url) && URL.canParse(url));
const geminiMode = z.enum(["mock", "live"]).default("mock");
const geminiKeyName = "gemini:api-key";

export const settingsInput = z
  .strictObject({
    cameras: z.record(cameraId, cameraUrl).default({}),
    geminiMode,
    geminiApiKey: z.string().trim().min(1).optional(),
  })
  .refine((input) => input.geminiMode !== "live" || Boolean(input.geminiApiKey));

const cameraLabel = z.string().trim().min(1).max(100);

export const storedSettingsSchema = z.object({
  cameraIds: z.array(cameraId),
  cameraLabels: z.record(cameraId, cameraLabel).optional(),
  geminiMode,
});
type SettingsRecord = Pick<typeof appSettings.$inferSelect, "value" | "secrets">;

export function protectSettings(
  input: z.infer<typeof settingsInput>,
  key: Buffer,
  options?: {
    cameraOrder?: readonly string[];
    cameraLabels?: Readonly<Record<string, string>>;
  },
): SettingsRecord {
  const secrets = Object.fromEntries(
    Object.entries(input.cameras).map(([id, url]) => [id, encryptSettingSecret(url, id, key)]),
  );
  if (input.geminiApiKey) {
    secrets[geminiKeyName] = encryptSettingSecret(input.geminiApiKey, geminiKeyName, key);
  }
  const cameraIds = options?.cameraOrder ? [...options.cameraOrder] : Object.keys(input.cameras);
  const hasLabels = options?.cameraLabels && Object.keys(options.cameraLabels).length > 0;
  return {
    value: {
      cameraIds,
      ...(hasLabels ? { cameraLabels: { ...options.cameraLabels } } : {}),
      geminiMode: input.geminiMode,
    },
    secrets,
  };
}

export function revealSettings(record: SettingsRecord, key: Buffer) {
  const { cameraIds, geminiMode } = storedSettingsSchema.parse(record.value);
  const credentials = record.secrets;
  const cameras = Object.fromEntries(
    cameraIds.map((id) => [
      id,
      cameraUrl.parse(decryptSettingSecret(credentials[id] ?? "", id, key)),
    ]),
  );
  const geminiApiKey = credentials[geminiKeyName]
    ? decryptSettingSecret(credentials[geminiKeyName], geminiKeyName, key)
    : undefined;
  return { cameras, geminiMode, geminiApiKey };
}
