import type { QueuedVideo } from "~~/shared/types/counter";

export function useVideoQueue() {
  const queue = useState<QueuedVideo[]>("video-queue", () => []);
  const activeVideoId = useState<string | null>("active-video-id", () => null);

  const activeVideo = computed(() => queue.value.find((v) => v.id === activeVideoId.value) ?? null);

  const selectVideo = (id: string) => {
    const target = queue.value.find((v) => v.id === id);
    if (!target) return;

    queue.value = queue.value.map((v) => {
      if (v.id === id) return { ...v, status: "active" };
      if (v.status === "active") return { ...v, status: "queued" };
      return v;
    });
    activeVideoId.value = id;
  };

  const addFiles = (files: FileList | File[]) => {
    if (!import.meta.client) return;
    const allowedMime = new Set(["video/mp4", "video/webm", "video/quicktime"]);
    const list = Array.from(files).filter(
      (f) => allowedMime.has(f.type) || /\.(mp4|mov|webm)$/i.test(f.name),
    );
    if (list.length === 0) return;

    const added: QueuedVideo[] = list.map((file) => ({
      id: `vid_${crypto.randomUUID().slice(0, 8)}`,
      name: file.name,
      sizeBytes: file.size,
      durationSec: null,
      url: URL.createObjectURL(file),
      status: "queued",
      source: "file",
      entries: 0,
      exits: 0,
    }));

    queue.value = [...queue.value, ...added];
    if (!activeVideoId.value && added[0]) {
      selectVideo(added[0].id);
    }
  };

  const loadDemoStream = () => {
    if (!import.meta.client) return;

    const existing = queue.value.find((v) => v.source === "demo");
    if (existing) {
      selectVideo(existing.id);
      return;
    }

    const demoItem: QueuedVideo = {
      id: "vid_demo_cctv",
      name: "CAM-01 Synthetic Store Entrance (Live Loop)",
      sizeBytes: 0,
      durationSec: null,
      url: "",
      status: "queued",
      source: "demo",
      entries: 0,
      exits: 0,
    };

    queue.value = [demoItem, ...queue.value];
    selectVideo(demoItem.id);
  };

  const updateActiveMetadata = (durationSec: number | null) => {
    if (!activeVideoId.value) return;
    queue.value = queue.value.map((v) =>
      v.id === activeVideoId.value ? { ...v, durationSec } : v,
    );
  };

  const recordVideoDelta = (videoId: string, entries: number, exits: number) => {
    queue.value = queue.value.map((v) =>
      v.id === videoId ? { ...v, entries: v.entries + entries, exits: v.exits + exits } : v,
    );
  };

  const markActiveCompletedAndAdvance = (autoAdvance: boolean): QueuedVideo | null => {
    const currentId = activeVideoId.value;
    if (!currentId) return null;

    queue.value = queue.value.map((v) => (v.id === currentId ? { ...v, status: "completed" } : v));

    if (!autoAdvance) return null;
    const next = queue.value.find((v) => v.status === "queued");
    if (next) {
      selectVideo(next.id);
      return next;
    }
    return null;
  };

  const removeVideo = (id: string) => {
    const target = queue.value.find((v) => v.id === id);
    if (!target) return;
    if (target.url && import.meta.client) URL.revokeObjectURL(target.url);

    queue.value = queue.value.filter((v) => v.id !== id);
    if (activeVideoId.value === id) {
      activeVideoId.value = null;
      const next = queue.value[0];
      if (next) selectVideo(next.id);
    }
  };

  const clearQueue = () => {
    if (import.meta.client) {
      for (const v of queue.value) {
        if (v.url) URL.revokeObjectURL(v.url);
      }
    }
    queue.value = [];
    activeVideoId.value = null;
  };

  return {
    queue,
    activeVideo,
    activeVideoId,
    addFiles,
    loadDemoStream,
    selectVideo,
    updateActiveMetadata,
    recordVideoDelta,
    markActiveCompletedAndAdvance,
    removeVideo,
    clearQueue,
  };
}
