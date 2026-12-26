<script setup lang="ts">
import type { CountingConfigSummary } from "#shared/types/counter";
import type { TableDiaryConfig } from "#shared/types/tables";
import type { CameraCountingMetadata } from "#shared/utils/settings";

const props = defineProps<{
  counting: CountingConfigSummary;
  tableDiary: TableDiaryConfig;
  cameras: readonly Pick<CameraCountingMetadata, "referenceImage">[];
  tableCameras: readonly Pick<CameraCountingMetadata, "tableZones" | "tableReferenceImage">[];
  orderCameras: readonly Pick<CameraCountingMetadata, "counterReferenceImage">[];
}>();

const usage = computed(() => {
  const entrance = estimateCountingTokens(props.counting, props.cameras);
  const tables = estimateTableTokens(props.tableDiary, props.tableCameras);
  const orders = estimateCountingTokens(
    props.counting,
    props.orderCameras.map((cam) => ({ referenceImage: cam.counterReferenceImage })),
  );
  if (!entrance || !tables || !orders) return null;

  const { cameras, tableCameras, orderCameras } = props;
  const rows = [];
  if (cameras.length) {
    rows.push({
      label: "Entrance counting",
      detail: `≈${formatCompact(entrance.perWindow)} tokens per window · ${formatCameras(cameras.length)}`,
      tokens: entrance.perHour,
    });
  }
  if (tableCameras.length) {
    rows.push({
      label: "Table Diary",
      detail: `≈${formatNumber(tables.requestsPerHour)} requests per hour · ${formatCameras(tableCameras.length)}`,
      tokens: tables.perHour,
    });
  }
  if (orderCameras.length) {
    rows.push({
      label: "Order counting",
      detail: `≈${formatCompact(orders.perWindow)} tokens per window · ${formatCameras(orderCameras.length)}`,
      tokens: orders.perHour,
    });
  }
  return { rows, total: entrance.perHour + tables.perHour + orders.perHour };
});

function formatCameras(count: number) {
  return `${count} ${count === 1 ? "camera" : "cameras"}`;
}
</script>

<template>
  <UCard>
    <template #header>
      <h2 class="text-base font-semibold text-highlighted">Estimated Gemini usage and cost</h2>
    </template>

    <div class="space-y-2">
      <p
        v-if="!cameras.length && !tableCameras.length && !orderCameras.length"
        class="text-sm text-muted"
      >
        Calibrate a doorway, or set up tables or a counter, on a camera to see an estimate.
      </p>
      <p v-else-if="!usage" class="text-sm text-muted">Enter valid settings to see an estimate.</p>
      <template v-else>
        <dl class="divide-y divide-default text-sm">
          <div
            v-for="row in usage.rows"
            :key="row.label"
            class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-2.5"
          >
            <dt>
              <span class="text-highlighted">{{ row.label }}</span>
              <span class="block text-xs text-muted">{{ row.detail }}</span>
            </dt>
            <dd class="tabular-nums text-muted">
              ≈{{ formatCompact(row.tokens) }} tokens · ≈{{
                formatEstimatedCountingCost(row.tokens)
              }}
            </dd>
          </div>
          <div class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-2.5">
            <dt class="font-semibold text-highlighted">Total per hour of monitoring</dt>
            <dd class="font-semibold tabular-nums text-highlighted">
              ≈{{ formatCompact(usage.total) }} tokens · ≈{{
                formatEstimatedCountingCost(usage.total)
              }}
            </dd>
          </div>
        </dl>
        <p class="text-xs text-muted">
          Gemini Decision 2 costs {{ formatEstimatedCountingCost(1_000_000) }} per 1M input tokens
          in USD on the paid tier.
          <a href="https://aistudio.google.com/docs/pricing#gemini-decision-2" class="underline"
            >Google pricing</a
          >
        </p>
        <p class="text-xs text-muted">
          Includes prompts and reference images. Entrance and order counting assume static sampling
          at 1 FPS with overlap; Auto and Agentic usage may vary.
        </p>
      </template>
    </div>
  </UCard>
</template>
