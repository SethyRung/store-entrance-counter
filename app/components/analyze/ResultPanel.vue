<script setup lang="ts">
import type { ImageAnalysisEntry } from "#shared/types/counter";

const props = defineProps<{
  active: ImageAnalysisEntry | null;
}>();

const confidenceBars = computed(() => {
  const res = props.active?.result;
  if (!res) return [];
  return [
    { label: "Count confidence", value: res.countConfidence },
    { label: "Range confidence", value: res.rangeConfidence },
    { label: "Limit confidence", value: res.overLimitConfidence },
  ];
});
</script>

<template>
  <UCard class="flex h-full flex-col" :ui="{ body: 'flex flex-1 flex-col' }">
    <template #header>
      <div class="flex items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Estimation Result</h2>
          <p class="text-xs text-muted">Range-first people count via Gemini Decisions</p>
        </div>
        <UBadge
          v-if="active?.mode"
          :color="active.mode === 'live' ? 'primary' : 'neutral'"
          variant="subtle"
          :label="`Mode: ${active.mode}`"
        />
      </div>
    </template>

    <UEmpty
      v-if="!active"
      icon="i-lucide-scan-eye"
      variant="naked"
      title="No analysis run yet"
      description="Upload a frame and click Analyze Image to view headcount and confidence metrics."
      class="my-auto"
    />

    <div v-else-if="active.safetyDetails" class="space-y-3">
      <UAlert
        color="warning"
        variant="subtle"
        icon="i-lucide-shield-alert"
        :title="`Safety block (${active.safetyDetails.code})`"
        :description="active.safetyDetails.message"
      />
      <p class="text-xs text-muted">{{ active.fileName }} · {{ formatBytes(active.bytes) }}</p>
    </div>

    <div v-else-if="active.errorMessage" class="space-y-3">
      <UAlert
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :title="active.errorMessage"
      />
    </div>

    <div v-else-if="active.result" class="space-y-5">
      <div
        class="flex items-center justify-between gap-4 rounded-lg border border-default bg-muted/30 p-4"
      >
        <div>
          <p class="text-xs font-medium uppercase tracking-wider text-muted">Estimated People</p>
          <p class="mt-1 text-4xl font-semibold tabular-nums text-highlighted sm:text-5xl">
            {{ active.result.overLimit ? ">100" : (active.result.count ?? 0) }}
          </p>
        </div>
        <UBadge
          :color="active.result.overLimit ? 'warning' : 'success'"
          variant="subtle"
          :label="active.result.overLimit ? 'Over 100 limit' : 'Within 0–100 range'"
        />
      </div>

      <div class="space-y-3">
        <div v-for="bar in confidenceBars" :key="bar.label" class="space-y-1.5">
          <div class="flex items-center justify-between text-xs">
            <span class="text-muted">{{ bar.label }}</span>
            <span class="font-medium tabular-nums text-highlighted">
              {{ bar.value === null ? "—" : formatPercent(bar.value) }}
            </span>
          </div>
          <UProgress
            :model-value="bar.value === null ? 0 : Math.round(bar.value * 100)"
            :color="bar.value !== null && bar.value >= 0.7 ? 'primary' : 'neutral'"
            size="sm"
          />
        </div>
      </div>

      <p class="text-xs text-muted">
        {{ active.fileName }} · {{ formatDateTime(active.analyzedAt) }}
      </p>
    </div>
  </UCard>
</template>
