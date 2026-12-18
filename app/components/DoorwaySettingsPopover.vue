<script setup lang="ts">
const counter = useEntranceCounter();

const insideOptions = computed(() =>
  counter.entranceConfig.value.orientation === "horizontal"
    ? [
        { label: "Top is INSIDE", value: "top" },
        { label: "Bottom is INSIDE", value: "bottom" },
      ]
    : [
        { label: "Left is INSIDE", value: "left" },
        { label: "Right is INSIDE", value: "right" },
      ],
);

const setOrientation = (orientation: "horizontal" | "vertical") => {
  counter.entranceConfig.value = {
    ...counter.entranceConfig.value,
    orientation,
    insideSide: orientation === "horizontal" ? "top" : "left",
  };
};
</script>

<template>
  <UPopover>
    <UButton
      size="xs"
      color="neutral"
      variant="outline"
      icon="i-lucide-sliders-horizontal"
      label="Doorway Line"
    />
    <template #content>
      <div class="w-72 space-y-3 p-4">
        <p class="text-xs font-semibold uppercase tracking-wide text-muted">
          Entrance Threshold Setup
        </p>

        <div class="flex gap-2">
          <UButton
            size="xs"
            class="flex-1"
            :color="
              counter.entranceConfig.value.orientation === 'horizontal' ? 'primary' : 'neutral'
            "
            :variant="
              counter.entranceConfig.value.orientation === 'horizontal' ? 'soft' : 'outline'
            "
            label="Horizontal"
            @click="setOrientation('horizontal')"
          />
          <UButton
            size="xs"
            class="flex-1"
            :color="counter.entranceConfig.value.orientation === 'vertical' ? 'primary' : 'neutral'"
            :variant="counter.entranceConfig.value.orientation === 'vertical' ? 'soft' : 'outline'"
            label="Vertical"
            @click="setOrientation('vertical')"
          />
        </div>

        <div class="space-y-1">
          <div class="flex justify-between text-xs">
            <span class="text-muted">Line Position</span>
            <span class="font-mono text-default"
              >{{ Math.round(counter.entranceConfig.value.position * 100) }}%</span
            >
          </div>
          <input
            v-model.number="counter.entranceConfig.value.position"
            type="range"
            min="0.1"
            max="0.9"
            step="0.02"
            class="w-full accent-primary"
          />
        </div>

        <div class="space-y-1">
          <div class="flex justify-between text-xs">
            <span class="text-muted">Doorway Span Start</span>
            <span class="font-mono text-default"
              >{{ Math.round(counter.entranceConfig.value.spanStart * 100) }}%</span
            >
          </div>
          <input
            v-model.number="counter.entranceConfig.value.spanStart"
            type="range"
            min="0"
            max="0.6"
            step="0.02"
            class="w-full accent-primary"
          />
        </div>

        <div class="space-y-1">
          <div class="flex justify-between text-xs">
            <span class="text-muted">Doorway Span End</span>
            <span class="font-mono text-default"
              >{{ Math.round(counter.entranceConfig.value.spanEnd * 100) }}%</span
            >
          </div>
          <input
            v-model.number="counter.entranceConfig.value.spanEnd"
            type="range"
            min="0.4"
            max="1"
            step="0.02"
            class="w-full accent-primary"
          />
        </div>

        <USelect
          v-model="counter.entranceConfig.value.insideSide"
          :items="insideOptions"
          size="xs"
        />

        <div class="flex items-center justify-between pt-1">
          <span class="text-xs text-default">Draw guide on AI frames</span>
          <USwitch v-model="counter.entranceConfig.value.burnOverlayOnFrames" size="xs" />
        </div>

        <div class="flex items-center justify-between">
          <span class="text-xs text-default">Motion gate (skip idle)</span>
          <USwitch v-model="counter.motionGateEnabled.value" size="xs" />
        </div>
      </div>
    </template>
  </UPopover>
</template>
