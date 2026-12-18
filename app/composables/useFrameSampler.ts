import type { CapturedFrame, DemoGroundTruth } from "~~/shared/types/counter";
import {
  captureVideoFrame,
  computeFrameMotionScore,
  computeFrameObstructedScore,
} from "~/utils/frame-capture";

export interface FrameSourceTarget {
  videoId: string;
  videoName: string;
  element: HTMLVideoElement | HTMLCanvasElement;
  timestampSec: number;
  consumeGroundTruth?: () => DemoGroundTruth | undefined;
}

interface WindowBuffer {
  frames: CapturedFrame[];
  thumbUrl: string | undefined;
  startSec: number;
  peakMotion: number;
  peakObstructed: number;
  prevFrameImageData: Uint8ClampedArray | null;
}

export function useFrameSampler() {
  const counter = useEntranceCounter();

  let sampleTimer: ReturnType<typeof setInterval> | null = null;
  const buffer: WindowBuffer = {
    frames: [],
    thumbUrl: undefined,
    startSec: 0,
    peakMotion: 0,
    peakObstructed: 0,
    prevFrameImageData: null,
  };

  const clearBuffer = () => {
    buffer.frames = [];
    buffer.thumbUrl = undefined;
    buffer.startSec = 0;
    buffer.peakMotion = 0;
    buffer.peakObstructed = 0;
    buffer.prevFrameImageData = null;
  };

  const flushBuffer = async (
    target: Pick<
      FrameSourceTarget,
      "videoId" | "videoName" | "timestampSec" | "consumeGroundTruth"
    >,
    force = false,
  ) => {
    if (buffer.frames.length < 2) return;
    if (!force && buffer.frames.length < counter.framesPerWindow.value) return;

    const snapshot = [...buffer.frames];
    const endSec = snapshot[snapshot.length - 1]?.timestampSec ?? target.timestampSec;
    const startSec = buffer.startSec;
    const thumb = buffer.thumbUrl;
    const motion = buffer.peakMotion;
    const cameraIssueProb = buffer.peakObstructed;
    const demoGroundTruth = target.consumeGroundTruth?.();

    clearBuffer();

    await counter.analyzeFrameWindow({
      frames: snapshot,
      thumbnailDataUrl: thumb,
      motionScore: motion,
      cameraIssueProb,
      videoId: target.videoId,
      videoName: target.videoName,
      windowStartSec: startSec,
      windowEndSec: endSec,
      demoGroundTruth,
    });
  };

  const captureFrame = async (target: FrameSourceTarget) => {
    const captured = captureVideoFrame(target.element, counter.entranceConfig.value, 640);
    if (!captured) return;

    if (buffer.frames.length === 0) {
      buffer.startSec = target.timestampSec;
      buffer.thumbUrl = captured.dataUrl;
    }

    if (buffer.prevFrameImageData) {
      const score = computeFrameMotionScore(
        buffer.prevFrameImageData,
        captured.imageData.data,
        captured.width,
        captured.height,
        counter.entranceConfig.value,
      );
      counter.lastMotionScore.value = score;
      if (score > buffer.peakMotion) {
        buffer.peakMotion = score;
      }
    }
    buffer.prevFrameImageData = captured.imageData.data;

    const obstructedProb = computeFrameObstructedScore(captured.imageData.data);
    if (obstructedProb > buffer.peakObstructed) {
      buffer.peakObstructed = obstructedProb;
    }

    // Replace thumbnail with mid-window frame so crossing person is visible in event card.
    if (buffer.frames.length === Math.floor(counter.framesPerWindow.value / 2)) {
      buffer.thumbUrl = captured.dataUrl;
    }

    buffer.frames.push({
      timestampSec: target.timestampSec,
      dataBase64: captured.dataBase64,
      mimeType: "image/jpeg",
    });

    if (buffer.frames.length >= counter.framesPerWindow.value) {
      await flushBuffer(target, false);
    }
  };

  const stopSampler = () => {
    if (sampleTimer) {
      clearInterval(sampleTimer);
      sampleTimer = null;
    }
  };

  const startSampler = (playbackRate: number, onTick: () => void | Promise<void>) => {
    stopSampler();
    const rate = playbackRate || 1;
    const stepMs = Math.max(
      180,
      Math.round((counter.windowDurationSec.value * 1000) / counter.framesPerWindow.value / rate),
    );
    sampleTimer = setInterval(() => {
      void onTick();
    }, stepMs);
  };

  return {
    clearBuffer,
    captureFrame,
    flushBuffer,
    startSampler,
    stopSampler,
  };
}
