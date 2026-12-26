<script setup lang="ts">
import type { FrameArea } from "#shared/types/frame-shape";

const props = defineProps<{
  cameraId: string;
  cameraLabel: string;
  persisted: boolean;
  initialArea: FrameArea | null;
  initialReferenceImage: string | null;
}>();

const open = defineModel<boolean>("open", { default: false });

const emit = defineEmits<{
  apply: [payload: { counterArea: FrameArea; counterReferenceImage: string }];
}>();

const initialDrawing = computed<FrameDrawing>(() => ({ counter: props.initialArea }));

function onApply({ drawing, image }: { drawing: FrameDrawing; image: string }) {
  const area = drawing.counter;
  if (area && !isFrameArrow(area)) {
    emit("apply", { counterArea: area, counterReferenceImage: image });
  }
}
</script>

<template>
  <FrameCameraShapeModal
    v-model:open="open"
    :title="`Set Up Counter — ${cameraLabel || 'Camera'}`"
    apply-label="Apply Counter"
    :camera-id="cameraId"
    :persisted="persisted"
    :layers="COUNTER_LAYERS"
    :initial-drawing="initialDrawing"
    :fallback-image="initialReferenceImage"
    @apply="onApply"
  />
</template>
