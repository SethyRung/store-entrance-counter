<script setup lang="ts">
import type { TableZoneStatus } from "#shared/types/tables";

const props = defineProps<{
  zones: readonly TableZoneStatus[];
  lastCheckAt: number | null;
  timeZone: string;
}>();

const now = useNow({ scheduler: (cb) => useIntervalFn(cb, 1000) });

const clock = computed(() =>
  now.value.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: props.timeZone,
  }),
);
const lastCheck = computed(() => {
  if (props.lastCheckAt === null) return "No checks yet today";
  const seconds = Math.max(0, Math.round((now.value.getTime() - props.lastCheckAt) / 1000));
  return seconds < 60
    ? `Checked ${seconds}s ago`
    : `Checked ${formatDurationMs(seconds * 1000)} ago`;
});
const sortedZones = computed(() =>
  // The queue goes last, after the tables.
  props.zones.toSorted(
    (a, b) =>
      Number(a.kind === "queue") - Number(b.kind === "queue") ||
      a.name.localeCompare(b.name, "en", { numeric: true }),
  ),
);
const rows = computed(() =>
  sortedZones.value.map((zone) => ({
    zone,
    tone: tableZoneTone(zone),
    text: tableZoneText(zone),
    age: tableZoneAge(zone, now.value.getTime()),
  })),
);
const alert = computed(() => tableAlert(sortedZones.value));

const DOT_CLASSES: Record<TableTone, string> = {
  dirty: "bg-orange-400",
  occupied: "bg-blue-400",
  queue: "bg-lime-400",
  clean: "bg-zinc-300 dark:bg-zinc-500",
  unknown: "border border-dashed border-zinc-400",
};
const TEXT_CLASSES: Record<TableTone, string> = {
  dirty: "text-orange-700 dark:text-orange-400",
  occupied: "text-blue-700 dark:text-blue-400",
  queue: "text-lime-700 dark:text-lime-400",
  clean: "text-highlighted",
  unknown: "text-muted",
};
</script>

<template>
  <UCard>
    <ClientOnly>
      <p class="text-5xl font-semibold tracking-tight tabular-nums text-highlighted">{{ clock }}</p>
      <p class="mt-1 text-xs text-muted">{{ lastCheck }}</p>
      <template #fallback>
        <div class="h-17" />
      </template>
    </ClientOnly>

    <ul class="mt-4 divide-y divide-default border-t border-default">
      <li v-for="{ zone, tone, text, age } in rows" :key="zone.id" class="flex gap-3 py-2.5">
        <span class="mt-1.5 size-3 shrink-0 rounded-sm" :class="DOT_CLASSES[tone]" />
        <span class="min-w-0 flex-1 truncate font-medium text-highlighted">{{ zone.name }}</span>
        <span class="shrink-0 text-right font-medium tabular-nums" :class="TEXT_CLASSES[tone]">
          {{ text }}
          <ClientOnly>
            <span v-if="age" class="font-normal text-muted"> · {{ age }}</span>
          </ClientOnly>
        </span>
      </li>
    </ul>

    <div role="status">
      <UAlert
        v-if="alert"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        :title="alert.title"
        :description="alert.description"
        :ui="{
          title: 'text-base font-semibold text-highlighted',
          description: 'text-sm text-default',
        }"
        class="mt-4"
      />
    </div>
  </UCard>
</template>
