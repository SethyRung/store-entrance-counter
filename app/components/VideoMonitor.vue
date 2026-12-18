<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import type { DemoGroundTruth, QueuedVideo } from "~~/shared/types/counter";
import { formatTimestamp } from "~~/shared/utils/export";
import { createDemoCctvPlayer } from "~/utils/demo-cctv-generator";

interface MediaAdapter {
  getFrameSource: () => HTMLVideoElement | HTMLCanvasElement | null;
  getCurrentTime: () => number;
  isRunning: () => boolean;
  play: () => Promise<boolean>;
  pause: () => void;
  setSpeed: (rate: number) => void;
  consumeGroundTruth?: () => DemoGroundTruth | undefined;
  dispose: () => void;
}

const counter = useEntranceCounter();
const queueStore = useVideoQueue();
const automation = useAutomationRules();
const sampler = useFrameSampler();

const stageRef = ref<HTMLElement | null>(null);
const videoRef = ref<HTMLVideoElement | null>(null);
const demoCanvasRef = ref<HTMLCanvasElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const { width: stageWidth, height: stageHeight } = useElementSize(stageRef);

let adapter: MediaAdapter | null = null;

const isPlaying = ref(false);
const isDraggingFile = ref(false);
const autoCountEnabled = ref(true);
const playbackRate = ref<number>(1);
const currentTimeSec = ref(0);
const durationSec = ref(0);
const mediaWidth = ref(0);
const mediaHeight = ref(0);

const speedOptions = [
  { label: "0.5x", value: 0.5 },
  { label: "1.0x", value: 1 },
  { label: "1.5x", value: 1.5 },
  { label: "2.0x", value: 2 },
];

const intervalOptions = [
  { label: "1.5s window", value: 1.5 },
  { label: "2.0s window", value: 2.0 },
  { label: "3.0s window", value: 3.0 },
];

const lastEvent = computed(() => counter.events.value[0] ?? null);

const buildSamplerTarget = (active: QueuedVideo) => {
  const el = adapter?.getFrameSource();
  if (!el || !adapter?.isRunning()) return null;
  const ts = adapter.getCurrentTime();
  if (active.source === "demo") {
    currentTimeSec.value = ts;
  }
  return {
    videoId: active.id,
    videoName: active.name,
    element: el,
    timestampSec: ts,
    consumeGroundTruth: adapter.consumeGroundTruth,
  };
};

const syncSampler = () => {
  if (!isPlaying.value || !autoCountEnabled.value) {
    sampler.stopSampler();
    return;
  }
  sampler.startSampler(playbackRate.value, async () => {
    const active = queueStore.activeVideo.value;
    if (!active) return;
    const target = buildSamplerTarget(active);
    if (!target) return;
    await sampler.captureFrame(target);
  });
};

watch(
  [
    isPlaying,
    autoCountEnabled,
    playbackRate,
    () => counter.windowDurationSec.value,
    () => counter.framesPerWindow.value,
  ],
  syncSampler,
);

watch(playbackRate, (rate) => {
  adapter?.setSpeed(rate);
});

const clearVideoElement = (el: HTMLVideoElement | null) => {
  if (!el) return;
  el.pause();
  el.removeAttribute("src");
  el.load();
};

const createAdapterForVideo = (
  videoItem: QueuedVideo,
  el: HTMLVideoElement | null,
): MediaAdapter | null => {
  if (videoItem.source === "demo") {
    clearVideoElement(el);
    const canvas = demoCanvasRef.value;
    if (!canvas) return null;
    mediaWidth.value = canvas.width;
    mediaHeight.value = canvas.height;
    const player = createDemoCctvPlayer(canvas, () => counter.entranceConfig.value);
    return {
      getFrameSource: () => demoCanvasRef.value,
      getCurrentTime: () => player.getElapsedSec(),
      isRunning: () => player.isRunning(),
      play: async () => {
        player.start();
        return true;
      },
      pause: () => player.pause(),
      setSpeed: (rate) => player.setSpeed(rate),
      consumeGroundTruth: () => player.consumeGroundTruthCrossings(),
      dispose: () => player.stop(),
    };
  }

  if (videoItem.source === "file" && videoItem.url && el) {
    el.src = videoItem.url;
    return {
      getFrameSource: () => videoRef.value,
      getCurrentTime: () => videoRef.value?.currentTime ?? 0,
      isRunning: () =>
        Boolean(
          videoRef.value &&
          !videoRef.value.paused &&
          !videoRef.value.ended &&
          videoRef.value.readyState >= 2,
        ),
      play: async () => {
        if (!videoRef.value) return false;
        try {
          await videoRef.value.play();
          return true;
        } catch {
          return false;
        }
      },
      pause: () => videoRef.value?.pause(),
      setSpeed: (rate) => {
        if (videoRef.value) videoRef.value.playbackRate = rate;
      },
      dispose: () => clearVideoElement(videoRef.value),
    };
  }

  return null;
};

watch(
  () => queueStore.activeVideoId.value,
  async (videoId) => {
    const videoItem = videoId ? queueStore.activeVideo.value : null;
    sampler.clearBuffer();
    adapter?.dispose();
    adapter = null;
    currentTimeSec.value = 0;
    durationSec.value = 0;
    mediaWidth.value = 0;
    mediaHeight.value = 0;
    isPlaying.value = false;

    await nextTick();
    if (!videoItem) {
      clearVideoElement(videoRef.value);
      return;
    }

    adapter = createAdapterForVideo(videoItem, videoRef.value);
    if (!adapter) return;
    adapter.setSpeed(playbackRate.value);
    isPlaying.value = await adapter.play();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  sampler.stopSampler();
  adapter?.dispose();
  adapter = null;
});

const togglePlay = async () => {
  if (!adapter) return;
  if (isPlaying.value) {
    adapter.pause();
    isPlaying.value = false;
  } else {
    isPlaying.value = await adapter.play();
  }
};

const onLoadedMetadata = () => {
  const el = videoRef.value;
  if (!el) return;
  const dur = Number.isFinite(el.duration) ? el.duration : 0;
  durationSec.value = dur;
  mediaWidth.value = el.videoWidth;
  mediaHeight.value = el.videoHeight;
  queueStore.updateActiveMetadata(dur || null);
};

const onTimeUpdate = () => {
  const el = videoRef.value;
  if (!el || queueStore.activeVideo.value?.source === "demo") return;
  currentTimeSec.value = el.currentTime;
};

const onVideoEnded = async () => {
  isPlaying.value = false;
  const active = queueStore.activeVideo.value;
  if (active) {
    await sampler.flushBuffer(
      {
        videoId: active.id,
        videoName: active.name,
        timestampSec: adapter?.getCurrentTime() ?? currentTimeSec.value,
        consumeGroundTruth: adapter?.consumeGroundTruth,
      },
      true,
    );
    await counter.flushPendingWindows();

    const videoEvents = counter.events.value.filter((e) => e.videoId === active.id);
    automation.triggerVideoFinished(counter.buildSummary(active.name, videoEvents), videoEvents);
  }
  const autoAdvance = automation.isRuleEnabled("auto_advance_queue");
  queueStore.markActiveCompletedAndAdvance(autoAdvance);
};

const onFileDrop = (e: DragEvent) => {
  isDraggingFile.value = false;
  if (e.dataTransfer?.files?.length) {
    queueStore.addFiles(e.dataTransfer.files);
  }
};

const onFileSelected = (e: Event) => {
  const input = e.target as HTMLInputElement;
  if (input.files?.length) {
    queueStore.addFiles(input.files);
    input.value = "";
  }
};
</script>

<template>
  <UCard :ui="{ body: 'p-0', header: 'py-3 px-4', footer: 'py-3 px-4' }">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <UIcon name="i-lucide-cctv" class="size-4 shrink-0 text-primary" />
          <span class="truncate text-sm font-medium text-highlighted">
            {{ queueStore.activeVideo.value?.name ?? "No CCTV Clip Loaded" }}
          </span>
          <UBadge
            v-if="counter.isAnalyzingWindow.value"
            color="primary"
            variant="subtle"
            size="sm"
            icon="i-lucide-loader-2"
            label="Analyzing"
          />
          <UBadge
            v-else-if="isPlaying && autoCountEnabled"
            color="success"
            variant="subtle"
            size="sm"
            label="Live Counting"
          />
        </div>

        <div class="flex items-center gap-2">
          <input
            ref="fileInputRef"
            type="file"
            accept=".mp4,.webm,.mov,video/mp4,video/webm,video/quicktime"
            multiple
            class="hidden"
            @change="onFileSelected"
          />
          <UButton
            size="xs"
            color="neutral"
            variant="outline"
            icon="i-lucide-upload"
            label="Upload Video"
            @click="fileInputRef?.click()"
          />
          <UButton
            size="xs"
            color="primary"
            variant="soft"
            icon="i-lucide-play-circle"
            label="Load Demo CCTV"
            @click="queueStore.loadDemoStream()"
          />
        </div>
      </div>
    </template>

    <div
      ref="stageRef"
      class="relative aspect-video w-full overflow-hidden bg-muted select-none"
      @dragover.prevent="isDraggingFile = true"
      @dragleave.prevent="isDraggingFile = false"
      @drop.prevent="onFileDrop"
    >
      <video
        v-show="queueStore.activeVideo.value?.source === 'file'"
        ref="videoRef"
        class="h-full w-full object-contain"
        playsinline
        muted
        @loadedmetadata="onLoadedMetadata"
        @timeupdate="onTimeUpdate"
        @ended="onVideoEnded"
        @play="isPlaying = true"
        @pause="isPlaying = false"
      />

      <canvas
        v-show="queueStore.activeVideo.value?.source === 'demo'"
        ref="demoCanvasRef"
        width="720"
        height="420"
        class="h-full w-full object-contain"
      />

      <DoorwayOverlay
        v-if="queueStore.activeVideo.value"
        :container-width="stageWidth"
        :container-height="stageHeight"
        :media-width="mediaWidth"
        :media-height="mediaHeight"
        :last-event="lastEvent"
        :last-motion-score="counter.lastMotionScore.value"
      />

      <div
        v-if="!queueStore.activeVideo.value"
        class="flex h-full flex-col items-center justify-center gap-4 p-6 text-center"
        :class="isDraggingFile ? 'bg-primary/10' : 'bg-muted/30'"
      >
        <div
          class="flex size-12 items-center justify-center rounded-full bg-elevated border border-default"
        >
          <UIcon name="i-lucide-file-video" class="size-6 text-primary" />
        </div>
        <div class="max-w-sm space-y-1">
          <p class="text-sm font-medium text-highlighted">Drop pre-downloaded CCTV video here</p>
          <p class="text-xs text-muted">
            Supports MP4, WebM, MOV. Frames are sampled in sliding windows and evaluated by
            <span class="font-medium text-default">gemini-decision-2</span>.
          </p>
        </div>
        <div class="flex flex-wrap items-center justify-center gap-2">
          <UButton
            size="sm"
            color="primary"
            icon="i-lucide-upload"
            label="Select Video File(s)"
            @click="fileInputRef?.click()"
          />
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            icon="i-lucide-sparkles"
            label="Run Synthetic Demo CCTV"
            @click="queueStore.loadDemoStream()"
          />
        </div>
      </div>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <UButton
            size="sm"
            :color="isPlaying ? 'neutral' : 'primary'"
            :variant="isPlaying ? 'outline' : 'solid'"
            :icon="isPlaying ? 'i-lucide-pause' : 'i-lucide-play'"
            :label="isPlaying ? 'Pause' : 'Play'"
            :disabled="!queueStore.activeVideo.value"
            @click="togglePlay"
          />

          <span class="font-mono text-xs text-muted">
            {{ formatTimestamp(currentTimeSec) }}
            <template v-if="durationSec > 0"> / {{ formatTimestamp(durationSec) }}</template>
          </span>

          <div class="flex items-center gap-1.5 pl-2">
            <USwitch v-model="autoCountEnabled" size="sm" />
            <span class="text-xs text-default">Auto-count</span>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <USelect v-model="playbackRate" :items="speedOptions" size="xs" class="w-20" />

          <USelect
            v-model="counter.windowDurationSec.value"
            :items="intervalOptions"
            size="xs"
            class="w-32"
          />

          <DoorwaySettingsPopover />
        </div>
      </div>
    </template>
  </UCard>
</template>
