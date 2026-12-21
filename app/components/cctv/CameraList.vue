<script setup lang="ts">
import type { CctvStatus } from "#shared/types/counter";

interface TileSnapshotState {
  blobUrl: string | null;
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

const MAX_CONCURRENT = 3;
const CYCLE_INTERVAL_MS = 1500;

const gridLive = ref(true);
const mounted = ref(false);
const tiles = reactive<Record<string, TileSnapshotState>>({});
const inFlightControllers = new Map<string, AbortController>();
let loopToken = 0;

const visibility = useDocumentVisibility();
const cameras = computed(() => props.status?.cameras ?? []);
const cameraSignature = computed(() => cameras.value.map((cam) => cam.id).join("\0"));
const shouldPoll = computed(
  () =>
    import.meta.client &&
    mounted.value &&
    gridLive.value &&
    cameras.value.length > 0 &&
    visibility.value === "visible",
);

function badgeColor(cameraStatus: string) {
  if (cameraStatus === "live") return "success" as const;
  if (cameraStatus === "connecting" || cameraStatus === "retrying") return "warning" as const;
  return "neutral" as const;
}

function revokeTile(id: string) {
  inFlightControllers.get(id)?.abort();
  inFlightControllers.delete(id);
  const url = tiles[id]?.blobUrl;
  if (url) URL.revokeObjectURL(url);
  delete tiles[id];
}

function abortAllInFlight() {
  for (const controller of inFlightControllers.values()) {
    controller.abort();
  }
  inFlightControllers.clear();
}

function syncTileMap() {
  const activeIds = new Set(cameras.value.map((cam) => cam.id));
  for (const id of Object.keys(tiles)) {
    if (!activeIds.has(id)) {
      revokeTile(id);
    }
  }
  for (const cam of cameras.value) {
    if (!tiles[cam.id]) {
      tiles[cam.id] = { blobUrl: null, loading: true, noVideo: false };
    }
  }
}

async function fetchTileSnapshot(id: string, token: number) {
  const tile = tiles[id];
  if (!tile) return;

  inFlightControllers.get(id)?.abort();
  const controller = new AbortController();
  inFlightControllers.set(id, controller);

  if (!tile.blobUrl && !tile.noVideo) {
    tile.loading = true;
  }

  try {
    const res = await fetch(`/api/cctv/snapshot?cameraId=${encodeURIComponent(id)}`, {
      signal: controller.signal,
      cache: "no-store",
    });
    if (token !== loopToken || !mounted.value || !tiles[id]) return;

    if (!res.ok) {
      if (tiles[id].blobUrl) {
        URL.revokeObjectURL(tiles[id].blobUrl);
        tiles[id].blobUrl = null;
      }
      tiles[id].loading = false;
      tiles[id].noVideo = true;
      return;
    }

    const blob = await res.blob();
    if (token !== loopToken || !mounted.value || !tiles[id]) return;

    const nextUrl = URL.createObjectURL(blob);
    const prevUrl = tiles[id].blobUrl;
    tiles[id].blobUrl = nextUrl;
    tiles[id].loading = false;
    tiles[id].noVideo = false;
    if (prevUrl) URL.revokeObjectURL(prevUrl);
  } catch {
    if (controller.signal.aborted || token !== loopToken || !mounted.value || !tiles[id]) return;
    if (tiles[id].blobUrl) {
      URL.revokeObjectURL(tiles[id].blobUrl);
      tiles[id].blobUrl = null;
    }
    tiles[id].loading = false;
    tiles[id].noVideo = true;
  } finally {
    if (inFlightControllers.get(id) === controller) {
      inFlightControllers.delete(id);
    }
  }
}

async function runSnapshotLoop(token: number) {
  while (token === loopToken && shouldPoll.value) {
    const cycleStart = Date.now();
    const ids = cameras.value.map((cam) => cam.id);
    let cursor = 0;

    const worker = async () => {
      while (token === loopToken && shouldPoll.value) {
        const idx = cursor++;
        if (idx >= ids.length) return;
        await fetchTileSnapshot(ids[idx]!, token);
      }
    };

    await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT, ids.length) }, () => worker()));

    if (token !== loopToken || !shouldPoll.value) return;
    const waitMs = CYCLE_INTERVAL_MS - (Date.now() - cycleStart);
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

watch([shouldPoll, cameraSignature], ([polling]) => {
  loopToken++;
  if (!mounted.value) return;
  syncTileMap();
  if (!polling) {
    abortAllInFlight();
    return;
  }
  void runSnapshotLoop(loopToken);
});

onMounted(() => {
  mounted.value = true;
  syncTileMap();
  if (shouldPoll.value) {
    loopToken++;
    void runSnapshotLoop(loopToken);
  }
});

onBeforeUnmount(() => {
  mounted.value = false;
  loopToken++;
  abortAllInFlight();
  for (const id of Object.keys(tiles)) {
    revokeTile(id);
  }
});
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-highlighted">Configured Cameras</h2>
          <p class="text-xs text-muted">
            Live multi-camera previews from <code class="font-mono">app_settings</code>. Click a
            tile to inspect its stream above.
          </p>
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

    <div v-else class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <button
        v-for="cam in cameras"
        :key="cam.id"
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
          v-if="tiles[cam.id]?.blobUrl"
          :src="tiles[cam.id]!.blobUrl!"
          :alt="`Snapshot preview for ${cam.label}`"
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
              :color="badgeColor(cam.status)"
              variant="subtle"
              size="xs"
              :label="cam.status"
              class="backdrop-blur-xs"
            />
            <UBadge
              v-if="status?.cameraId === cam.id && status.state !== 'stopped'"
              :color="status.state === 'running' ? 'primary' : 'warning'"
              variant="solid"
              size="xs"
              :label="status.state === 'running' ? 'Counting' : 'Paused'"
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
          class="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 border-t border-default/80 bg-default/90 px-3 py-2 backdrop-blur-xs"
        >
          <span class="min-w-0 truncate text-sm font-medium text-highlighted">{{ cam.label }}</span>

          <UIcon
            name="i-lucide-maximize-2"
            class="size-3.5 shrink-0 text-muted transition-colors group-hover:text-primary"
          />
        </div>
      </button>
    </div>
  </UCard>
</template>
