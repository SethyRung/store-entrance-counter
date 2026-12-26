import type { FrameArea } from "#shared/types/frame-shape";
import { z } from "zod";
import type { CameraViewSide, CountingConfigSummary, DoorwayGeometry } from "#shared/types/counter";
import type { TableDiaryConfig, TableZone } from "#shared/types/tables";
import {
  frameAreaFields,
  frameArrowSchema,
  frameAreaSchema,
  matchesShapeBounds,
  shapeBoundsError,
} from "#shared/utils/frame-shape";
import { rtspChannelSchema, rtspConnectionSchema } from "#shared/utils/rtsp-url";
import { tableDiaryConfigSchema, tableZonesSchema } from "#shared/utils/tables";

export const CAMERA_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
export const MAX_CAMERAS = 16;
export const MAX_REFERENCE_IMAGE_CHARS = 350_000;
export const MAX_ENTRANCE_WINDOW_COUNT = 30;
export const MIN_CLIP_DURATION_SEC = 5;
export const MAX_CLIP_DURATION_SEC = 60;

export const DEFAULT_COUNTING_CONFIG: CountingConfigSummary = {
  storeTimezone: "UTC",
  storeCapacity: null,
  clipDurationSec: 30,
  clipOverlapSec: 1.5,
  clipFps: 3,
  videoResolution: "low",
  videoProcessing: "auto",
  minEntryConfidence: 0.7,
};

export const cameraIdSchema = z
  .string()
  .trim()
  .regex(CAMERA_ID_PATTERN, "Use 1–64 letters, numbers, hyphens, or underscores.");

export const cameraLabelSchema = z
  .string()
  .trim()
  .min(1, "Enter a camera label.")
  .max(100, "Use 100 characters or fewer.");

export const rtspUrlSchema = z
  .string()
  .trim()
  .refine(
    (url) => /^rtsps?:\/\//i.test(url) && URL.canParse(url),
    "Enter a valid rtsp:// or rtsps:// URL.",
  );

export const cameraViewSideSchema = z.enum(["outside", "inside", "overhead"]);
export const videoResolutionSchema = z.enum(["low", "medium"]);
export const videoProcessingSchema = z.enum(["static", "agentic", "auto"]);

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone.trim()) return false;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const storeTimezoneSchema = z
  .string()
  .trim()
  .min(1, "Enter a store timezone.")
  .max(100, "Timezone name is too long.")
  .refine(isValidTimeZone, "Enter a valid IANA timezone (e.g. Asia/Bangkok or UTC).");

export const doorwayGeometrySchema = z
  .strictObject({
    ...frameAreaFields,
    arrow: frameArrowSchema.optional(),
    inArea: frameAreaSchema.optional(),
  })
  .refine(matchesShapeBounds, shapeBoundsError)
  .refine(({ arrow, inArea }) => Boolean(arrow) !== Boolean(inArea), {
    message: "Mark IN with either an arrow or an area.",
    path: ["arrow"],
  });

export const referenceImageSchema = z
  .string()
  .max(MAX_REFERENCE_IMAGE_CHARS, "Reference snapshot is too large.")
  .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/, "Reference snapshot must be a JPEG data URL.")
  .nullable()
  .optional();

export const countingConfigSchema = z
  .strictObject({
    storeTimezone: storeTimezoneSchema,
    storeCapacity: z.int32().positive("Enter a capacity of at least 1.").nullable().default(null),
    clipDurationSec: z
      .number()
      .int("Clip duration must be a whole number.")
      .min(MIN_CLIP_DURATION_SEC)
      .max(MAX_CLIP_DURATION_SEC),
    clipOverlapSec: z.number().min(0).max(5),
    clipFps: z.number().int("Clip FPS must be a whole number.").min(2).max(5),
    videoResolution: videoResolutionSchema,
    videoProcessing: videoProcessingSchema,
    minEntryConfidence: z
      .number()
      .min(0.5)
      .max(0.99)
      .default(DEFAULT_COUNTING_CONFIG.minEntryConfidence),
  })
  .refine((cfg) => cfg.clipOverlapSec < cfg.clipDurationSec, {
    message: "Overlap duration must be shorter than clip duration.",
    path: ["clipOverlapSec"],
  });

export interface CameraCountingMetadata {
  viewSide: CameraViewSide;
  doorNotes: string;
  doorGeometry: DoorwayGeometry | null;
  referenceImage: string | null;
  tableZones: TableZone[];
  tableReferenceImage: string | null;
  counterArea: FrameArea | null;
  counterReferenceImage: string | null;
}

export const storedCameraMetadataSchema = z
  .object({
    /** Saved by older versions; a drawn doorway now decides whether a camera counts. */
    enabledForCounting: z.boolean().optional(),
    viewSide: cameraViewSideSchema.default("outside"),
    doorNotes: z.string().trim().max(300).default(""),
    doorGeometry: doorwayGeometrySchema.nullable().optional(),
    referenceImage: referenceImageSchema,
    tableZones: tableZonesSchema.optional(),
    tableReferenceImage: referenceImageSchema,
    counterArea: frameAreaSchema.nullable().optional(),
    counterReferenceImage: referenceImageSchema,
  })
  .transform(({ enabledForCounting, ...metadata }) =>
    // Keeping the doorway would make a camera that was switched off start counting.
    enabledForCounting === false
      ? { ...metadata, doorGeometry: null, referenceImage: null }
      : metadata,
  );

export function defaultCameraMetadata(): CameraCountingMetadata {
  return {
    viewSide: "outside",
    doorNotes: "",
    doorGeometry: null,
    referenceImage: null,
    tableZones: [],
    tableReferenceImage: null,
    counterArea: null,
    counterReferenceImage: null,
  };
}

export function normalizeCameraMetadata(
  input?: Partial<CameraCountingMetadata> | null,
): CameraCountingMetadata {
  const defaults = defaultCameraMetadata();
  if (!input) return defaults;
  return {
    viewSide: input.viewSide ?? defaults.viewSide,
    doorNotes: input.doorNotes ?? defaults.doorNotes,
    doorGeometry: input.doorGeometry ?? null,
    referenceImage: input.referenceImage ?? null,
    tableZones: input.tableZones ?? [],
    tableReferenceImage: input.tableReferenceImage ?? null,
    counterArea: input.counterArea ?? null,
    counterReferenceImage: input.counterReferenceImage ?? null,
  };
}

export interface AdminSettingsCamera {
  id: string;
  label: string;
  hasUrl: boolean;
  globalChannel?: number;
  viewSide: CameraViewSide;
  doorNotes: string;
  doorGeometry: DoorwayGeometry | null;
  hasReferenceImage: boolean;
  referenceImage: string | null;
  tableZones: TableZone[];
  tableReferenceImage: string | null;
  counterArea: FrameArea | null;
  counterReferenceImage: string | null;
}

export interface AdminSettingsResponse {
  hasGeminiApiKey: boolean;
  hasGlobalRtsp: boolean;
  counting: CountingConfigSummary;
  tableDiary: TableDiaryConfig;
  cameras: AdminSettingsCamera[];
  version: number;
  encryptionReady: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export const settingsCameraInputSchema = z.strictObject({
  id: cameraIdSchema.optional(),
  label: cameraLabelSchema,
  rtspUrl: z.string().trim().optional(),
  useGlobalChannel: rtspChannelSchema.optional(),
  viewSide: cameraViewSideSchema.default("outside"),
  doorNotes: z.string().trim().max(300, "Use 300 characters or fewer.").default(""),
  doorGeometry: doorwayGeometrySchema.nullable().optional(),
  referenceImage: referenceImageSchema,
  clearReferenceImage: z.boolean().optional(),
  tableZones: tableZonesSchema.optional(),
  tableReferenceImage: referenceImageSchema,
  counterArea: frameAreaSchema.nullable().optional(),
  counterReferenceImage: referenceImageSchema,
});

export const settingsUpdateSchema = z
  .strictObject({
    version: z.number().int().min(0),
    geminiApiKey: z.string().trim().optional(),
    clearGeminiApiKey: z.boolean().optional(),
    globalRtsp: rtspConnectionSchema.optional(),
    counting: countingConfigSchema.default(DEFAULT_COUNTING_CONFIG),
    tableDiary: tableDiaryConfigSchema.optional(),
    cameras: z
      .array(settingsCameraInputSchema)
      .max(MAX_CAMERAS, `Configure at most ${MAX_CAMERAS} cameras.`),
  })
  .superRefine((input, ctx) => {
    if (input.clearGeminiApiKey && input.geminiApiKey) {
      ctx.addIssue({
        code: "custom",
        path: ["geminiApiKey"],
        message: "Clear or enter a new Gemini API key, not both.",
      });
    }

    const seen = new Set<string>();
    input.cameras.forEach((camera, index) => {
      if (camera.rtspUrl && camera.useGlobalChannel !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["cameras", index, "rtspUrl"],
          message: "Choose a custom RTSP URL or use the global connection.",
        });
      }
      if (camera.clearReferenceImage && camera.referenceImage) {
        ctx.addIssue({
          code: "custom",
          path: ["cameras", index, "referenceImage"],
          message: "Clear or upload a reference image, not both.",
        });
      }
      if (!camera.id) return;
      if (seen.has(camera.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["cameras", index, "id"],
          message: `Duplicate camera ID "${camera.id}".`,
        });
      }
      seen.add(camera.id);
    });
  });

export type SettingsUpdateInput = z.infer<typeof settingsUpdateSchema>;
