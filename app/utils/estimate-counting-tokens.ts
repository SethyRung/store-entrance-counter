import type { CountingConfigSummary } from "#shared/types/counter";
import { countingConfigSchema, type CameraCountingMetadata } from "#shared/utils/settings";

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 6,
});

export function formatEstimatedCountingCost(inputTokens: number): string {
  return usdFormatter.format((inputTokens / 1_000_000) * 0.1);
}

export function estimateCountingTokens(
  config: CountingConfigSummary,
  cameras: readonly Pick<CameraCountingMetadata, "referenceImage">[],
) {
  if (!cameras.length) return { perWindow: 0, perHour: 0 };
  if (!countingConfigSchema.safeParse(config).success) return null;

  const { clipDurationSec, clipOverlapSec } = config;
  const framesPerClip = Math.ceil(clipDurationSec + clipOverlapSec);
  // Gemini's static baseline samples at 1 FPS with 70 tokens per Low or Medium frame.
  const videoTokens = cameras.length * framesPerClip * 70;
  const referenceTokens = cameras.filter((camera) => camera.referenceImage).length * 280;
  const estimatedTextTokens = 600 + cameras.length * 100;
  const perWindow = videoTokens + referenceTokens + estimatedTextTokens;

  return { perWindow, perHour: Math.round((perWindow * 3600) / clipDurationSec) };
}
