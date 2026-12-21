<script setup lang="ts">
import type { ComponentPublicInstance } from "vue";
import type {
  CctvCameraStatus,
  CctvCameraSummary,
  CctvPreviewFrameEvent,
  CctvPreviewStatusEvent,
  CctvStatus,
} from "#shared/types/counter";

interface TilePreviewState {
  hasFrame: boolean;
  status?: CctvCameraStatus;
  loading: boolean;
  noVideo: boolean;
}

const props = defineProps<{
  status: CctvStatus | null;
  selectedCameraId: string;
}>();

const emit = defineEmits<{
  select: [cameraId: string];
}>();

const RECONNECT_DELAY_MS = 3000;

const gridLive = ref(true);
const mounted = ref(false);
const tiles = reactive<Record<string, TilePreviewState>>({});
const tileButtons = shallowReactive(new Map<string, HTMLButtonElement>());
const visibleTiles = reactive(new Set<string>());
const tileImages = new Map<string, HTMLImageElement>();
const latestFrameUrls = new Map<string, string>();
const pendingFrameIds = new Set<string>();
let eventSource: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let rafId: number | null = null;

const visibility = useDocumentVisibility();
const cameras = computed(() => props.status?.cameras ?? []);
const cameraSignature = computed(() => cameras.value.map((cam) => cam.id).join("\0"));
const streamUrl = computed(() => {
  if (!mounted.value || !gridLive.value || visibility.value !== "visible") return "";
  const ids = cameras.value.filter((cam) => visibleTiles.has(cam.id)).map((cam) => cam.id);
  return ids.length ? `/api/cctv/previews?cameraIds=${encodeURIComponent(ids.join(","))}` : "";
});

useIntersectionObserver(
  () => [...tileButtons.values()],
  (entries) => {
    for (const { target, isIntersecting } of entries) {
      const id = (target as HTMLButtonElement).dataset.cameraId!;
      if (tileButtons.get(id) !== target) continue;
      if (isIntersecting) visibleTiles.add(id);
      else visibleTiles.delete(id);
    }
  },
);

function setTileButton(id: string, el: Element | ComponentPublicInstance | null) {
  if (el instanceof HTMLButtonElement) {
    tileButtons.set(id, el);
  } else {
    tileButtons.delete(id);
    visibleTiles.delete(id);
  }
}

function badgeColor(cameraStatus: string) {
  if (cameraStatus === "live") return "success" as const;
  if (cameraStatus === "connecting" || cameraStatus === "retrying") return "warning" as const;
  return "neutral" as const;
}

function tileStatus(cam: CctvCameraSummary) {
  return streamUrl.value && visibleTiles.has(cam.id)
    ? (tiles[cam.id]?.status ?? cam.status)
    : cam.status;
}

function ensureTile(id: string) {
  return (tiles[id] ??= { hasFrame: false, loading: true, noVideo: false });
}

function setTileImageRef(id: string, el: Element | ComponentPublicInstance | null) {
  if (el instanceof HTMLImageElement) {
    tileImages.set(id, el);
    const src = latestFrameUrls.get(id);
    if (src && el.src !== src) {
      el.src = src;
    }
  } else {
    tileImages.delete(id);
  }
}

function cancelScheduledRender() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  pendingFrameIds.clear();
}

function flushFrames() {
  rafId = null;
  for (const id of pendingFrameIds) {
    const img = tileImages.get(id);
    const src = latestFrameUrls.get(id);
    if (img && src) {
      img.src = src;
    }
  }
  pendingFrameIds.clear();
}

function scheduleFrameRender(id: string) {
  pendingFrameIds.add(id);
  if (rafId === null) {
    rafId = requestAnimationFrame(flushFrames);
  }
}

function syncTileMap() {
  const activeIds = new Set(cameras.value.map((cam) => cam.id));
  for (const id of Object.keys(tiles)) {
    if (!activeIds.has(id)) {
      delete tiles[id];
      latestFrameUrls.delete(id);
      pendingFrameIds.delete(id);
      tileImages.delete(id);
    }
  }
  for (const cam of cameras.value) {
    ensureTile(cam.id);
  }
}

function closeStream() {
  cancelScheduledRender();
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
}

function openStream() {
  if (!streamUrl.value) return;
  closeStream();

  const source = new EventSource(streamUrl.value);
  eventSource = source;

  source.addEventListener("frame", (event) => {
    if (eventSource !== source || !mounted.value) return;
    try {
      const payload = JSON.parse((event as MessageEvent<string>).data) as CctvPreviewFrameEvent;
      latestFrameUrls.set(payload.cameraId, `data:${payload.mimeType};base64,${payload.data}`);
      const tile = ensureTile(payload.cameraId);
      if (!tile.hasFrame) tile.hasFrame = true;
      if (tile.status !== "live") tile.status = "live";
      if (tile.loading) tile.loading = false;
      if (tile.noVideo) tile.noVideo = false;
      scheduleFrameRender(payload.cameraId);
    } catch {
      // Ignore malformed frames.
    }
  });

  source.addEventListener("status", (event) => {
    if (eventSource !== source || !mounted.value) return;
    try {
      const payload = JSON.parse((event as MessageEvent<string>).data) as CctvPreviewStatusEvent;
      const tile = ensureTile(payload.cameraId);
      if (tile.status !== payload.status) tile.status = payload.status;
      if (payload.status === "retrying") {
        latestFrameUrls.delete(payload.cameraId);
        pendingFrameIds.delete(payload.cameraId);
        tile.hasFrame = false;
        tile.loading = false;
        tile.noVideo = true;
      } else if (payload.status === "connecting" && !tile.hasFrame && !tile.noVideo) {
        tile.loading = true;
      }
    } catch {
      // Ignore malformed status events.
    }
  });

  source.addEventListener("error", () => {
    if (eventSource !== source || source.readyState !== EventSource.CLOSED) return;
    closeStream();
    if (streamUrl.value) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        openStream();
      }, RECONNECT_DELAY_MS);
    }
  });
}

watch(cameraSignature, () => {
  if (mounted.value) syncTileMap();
});

watch(streamUrl, (url) => {
  if (url) openStream();
  else closeStream();
});

onMounted(() => {
  syncTileMap();
  mounted.value = true;
});

onBeforeUnmount(() => {
  mounted.value = false;
  closeStream();
  latestFrameUrls.clear();
  tileImages.clear();
  for (const id of Object.keys(tiles)) {
    delete tiles[id];
  }
});
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Configured Cameras</h2>
        </div>

        <UToggle
          v-if="cameras.length > 0"
          v-model="gridLive"
          :icon="gridLive ? 'i-lucide-radio' : 'i-lucide-pause'"
          :label="gridLive ? 'Live Grid' : 'Grid Paused'"
          color="neutral"
          variant="outline"
          active-color="primary"
          active-variant="soft"
          size="sm"
        />
      </div>
    </template>

    <UEmpty
      v-if="cameras.length === 0"
      icon="i-lucide-camera-off"
      variant="naked"
      title="No cameras configured"
      description="Add RTSP cameras in Settings to preview and monitor store entrances."
    >
      <template #actions>
        <UButton
          icon="i-lucide-settings"
          label="Open Settings"
          color="primary"
          size="sm"
          to="/settings"
        />
      </template>
    </UEmpty>

    <div v-else class="grid gap-3 grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
      <button
        v-for="cam in cameras"
        :key="cam.id"
        :ref="(el) => setTileButton(cam.id, el)"
        :data-camera-id="cam.id"
        type="button"
        class="group relative aspect-video w-full overflow-hidden rounded-lg border bg-elevated text-left transition-all"
        :class="
          selectedCameraId === cam.id
            ? 'border-primary ring-2 ring-primary/30'
            : 'border-default hover:border-primary/60'
        "
        @click="emit('select', cam.id)"
      >
        <img
          v-if="tiles[cam.id]?.hasFrame"
          :ref="(el) => setTileImageRef(cam.id, el)"
          :alt="`Live preview for ${cam.label}`"
          decoding="async"
          class="h-full w-full object-cover"
        />

        <div
          v-else-if="tiles[cam.id]?.noVideo"
          class="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-muted/40 p-4 text-center"
        >
          <UIcon name="i-lucide-video-off" class="size-5 text-muted" />
          <span
            class="rounded border border-default bg-default/80 px-2 py-0.5 font-mono text-xs font-semibold tracking-wider text-toned"
          >
            NO VIDEO
          </span>
        </div>

        <div
          v-else-if="!gridLive"
          class="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-muted/30 p-4 text-center text-xs text-muted"
        >
          <UIcon name="i-lucide-pause" class="size-5" />
          <span>Grid paused</span>
        </div>

        <div
          v-else
          class="flex h-full w-full flex-col items-center justify-center gap-2 bg-muted/20 p-4 text-center text-xs text-muted"
        >
          <UIcon name="i-lucide-loader-circle" class="size-5 animate-spin text-primary" />
          <span>Connecting…</span>
        </div>

        <div
          class="pointer-events-none absolute top-2.5 right-2.5 left-2.5 flex items-start justify-between gap-2"
        >
          <div class="flex flex-wrap items-center gap-1.5">
            <UBadge
              :color="badgeColor(tileStatus(cam))"
              variant="subtle"
              size="xs"
              :label="tileStatus(cam)"
              class="backdrop-blur-xs"
            />
            <UBadge
              v-if="cam.enabledForCounting"
              :color="
                status?.state === 'running'
                  ? 'primary'
                  : status?.state === 'paused'
                    ? 'warning'
                    : 'neutral'
              "
              :variant="status?.state === 'stopped' || !status?.state ? 'subtle' : 'solid'"
              size="xs"
              :label="
                status?.state === 'running'
                  ? 'Counting'
                  : status?.state === 'paused'
                    ? 'Paused'
                    : 'Entrance'
              "
            />
            <UBadge
              color="neutral"
              variant="subtle"
              size="xs"
              :label="cam.viewSide"
              class="backdrop-blur-xs"
            />
          </div>

          <UBadge
            v-if="selectedCameraId === cam.id"
            color="primary"
            variant="solid"
            size="xs"
            label="Viewing"
          />
        </div>

        <div
          class="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 border-t border-default/80 bg-default/90 px-3 py-1 backdrop-blur-xs"
        >
          <span class="min-w-0 truncate text-xs font-medium text-highlighted">{{ cam.label }}</span>

          <UIcon
            name="i-lucide-maximize-2"
            class="size-2.5 shrink-0 text-muted transition-colors group-hover:text-primary"
          />
        </div>
      </button>
    </div>
  </UCard>
</template>
