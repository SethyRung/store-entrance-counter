import type { CountingConfigSummary } from "#shared/types/counter";
import type { TableDiaryConfig, TableZone } from "#shared/types/tables";
import { countingConfigSchema, type CameraCountingMetadata } from "#shared/utils/settings";
import { tableDiaryConfigSchema } from "#shared/utils/tables";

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

export function estimateTableTokens(
  config: TableDiaryConfig,
  cameras: readonly {
    tableZones: readonly Pick<TableZone, "kind">[];
    tableReferenceImage: string | null;
  }[],
) {
  if (!cameras.length) return { requestsPerHour: 0, perHour: 0 };
  if (!tableDiaryConfigSchema.safeParse(config).success) return null;

  const checksPerHour = 3600 / config.checkIntervalSec;
  const perCheck = cameras.reduce((total, camera) => {
    // Gemini uses 1,120 tokens for a High image and 560 for a Medium one.
    const imageTokens = 1120 + (camera.tableReferenceImage ? 560 : 0);
    // A table asks two questions with long criteria; a queue asks one.
    const zoneTokens = camera.tableZones.reduce(
      (sum, zone) => sum + (zone.kind === "table" ? 250 : 150),
      0,
    );
    return total + imageTokens + 300 + zoneTokens;
  }, 0);

  return {
    requestsPerHour: Math.round(checksPerHour * cameras.length),
    perHour: Math.round(checksPerHour * perCheck),
  };
}
