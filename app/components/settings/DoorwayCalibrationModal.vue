<script setup lang="ts">
import type { DoorwayGeometry } from "#shared/types/counter";

const props = defineProps<{
  cameraId: string;
  cameraLabel: string;
  persisted: boolean;
  initialGeometry: DoorwayGeometry | null;
  initialReferenceImage: string | null;
}>();

const open = defineModel<boolean>("open", { default: false });

const emit = defineEmits<{
  apply: [payload: { doorGeometry: DoorwayGeometry; referenceImage: string }];
}>();

const initialDrawing = computed(() => doorwayGeometryToDrawing(props.initialGeometry));

function onApply({ drawing, image }: { drawing: FrameDrawing; image: string }) {
  const doorGeometry = drawingToDoorwayGeometry(drawing);
  if (doorGeometry) emit("apply", { doorGeometry, referenceImage: image });
}
</script>

<template>
  <FrameCameraShapeModal
    v-model:open="open"
    :title="`Calibrate Doorway — ${cameraLabel || 'Camera'}`"
    apply-label="Apply Calibration"
    :camera-id="cameraId"
    :persisted="persisted"
    :layers="DOORWAY_LAYERS"
    :initial-drawing="initialDrawing"
    :fallback-image="initialReferenceImage"
    @apply="onApply"
  />
</template>
