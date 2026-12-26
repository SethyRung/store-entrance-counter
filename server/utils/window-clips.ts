import type { DoorwayGeometry } from "#shared/types/counter";
import type { FrameBox } from "#shared/types/frame-shape";
import type { CountingConfigSummary } from "#shared/types/counter";
import type { ClipOverlayMode, encodeAnnotatedClip } from "#server/utils/clip-encoder";
import { createDoorwayClipOverlay } from "#server/utils/doorway-clip-overlay";
import { cropDoorwayGeometry, getDoorwayCrop } from "#server/utils/doorway-crop";
import type {
  CameraRuntimeEntry,
  CapturedCameraFrames,
  MonitorWindow,
} from "#server/utils/monitor";

export interface WindowClip {
  entry: CameraRuntimeEntry;
  /** In the coordinates of the video, which may be cropped. */
  geometry: DoorwayGeometry | null;
  crop: FrameBox | null;
  overlayMode: ClipOverlayMode;
  videoMp4: Buffer;
}

/** Encodes one clip per camera, zoomed in on its marked area. Fails only if every camera does. */
export async function encodeWindowClips(
  { config, overlapSec, captureFromMs, endMs, signal }: MonitorWindow<CountingConfigSummary>,
  captured: CapturedCameraFrames[],
  encodeClip: typeof encodeAnnotatedClip,
  areaTag: string,
  getGeometry: (entry: CameraRuntimeEntry) => DoorwayGeometry | null | undefined,
): Promise<WindowClip[]> {
  const settled = await Promise.allSettled(
    captured.map(async ({ entry, frames }): Promise<WindowClip> => {
      const saved = getGeometry(entry) ?? null;
      const crop = saved && getDoorwayCrop(saved);
      const geometry = crop ? cropDoorwayGeometry(saved, crop) : saved;
      const clip = await encodeClip({
        frames,
        fps: config.clipFps,
        overlapSec,
        captureFromMs,
        windowEndMs: endMs,
        crop,
        overlay: geometry && createDoorwayClipOverlay(geometry, entry.label, areaTag),
        signal,
      });
      return { entry, geometry, crop, ...clip };
    }),
  );
  // Waiting on the model would otherwise pin every frame.
  captured.length = 0;
  signal.throwIfAborted();

  const clips = settled.flatMap((clip) => (clip.status === "fulfilled" ? clip.value : []));
  if (clips.length === 0) {
    const failure = settled.find((clip) => clip.status === "rejected");
    throw failure?.reason instanceof Error
      ? failure.reason
      : new Error("All camera clip encodings failed.");
  }
  return clips;
}
