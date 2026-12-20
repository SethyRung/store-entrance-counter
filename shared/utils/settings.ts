import { z } from "zod";

export const CAMERA_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
export const MAX_CAMERAS = 16;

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

export const geminiModeSchema = z.enum(["mock", "live"]);
export type GeminiMode = z.infer<typeof geminiModeSchema>;

export interface AdminSettingsCamera {
  id: string;
  label: string;
  hasUrl: boolean;
}

export interface AdminSettingsResponse {
  geminiMode: GeminiMode;
  hasGeminiApiKey: boolean;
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
});

export const settingsUpdateSchema = z
  .strictObject({
    version: z.number().int().min(0),
    geminiMode: geminiModeSchema,
    geminiApiKey: z.string().trim().optional(),
    clearGeminiApiKey: z.boolean().optional(),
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
