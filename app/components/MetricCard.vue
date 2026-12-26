<script setup lang="ts">
defineProps<{
  label: string;
  value: string;
  hint?: string;
  icon: string;
  badge?: {
    label: string;
    color?: "primary" | "secondary" | "success" | "info" | "warning" | "error" | "neutral";
  };
  warn?: boolean;
}>();
</script>

<template>
  <UCard :ui="{ body: 'p-4 sm:p-5' }">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0 space-y-1">
        <p class="text-xs font-medium tracking-wider text-muted uppercase">{{ label }}</p>
        <p class="text-2xl font-semibold tracking-tight text-highlighted tabular-nums sm:text-3xl">
          {{ value }}
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <UBadge
          v-if="badge"
          :label="badge.label"
          :color="badge.color ?? 'neutral'"
          variant="subtle"
          size="sm"
        />
        <div
          class="flex size-9 items-center justify-center rounded-lg"
          :class="warn ? 'bg-warning/15 text-warning' : 'bg-primary/10 text-primary'"
        >
          <UIcon :name="icon" class="size-4.5" />
        </div>
      </div>
    </div>

    <slot />

    <p v-if="hint" class="mt-3 text-xs" :class="warn ? 'text-warning' : 'text-muted'">
      {{ hint }}
    </p>
  </UCard>
</template>
