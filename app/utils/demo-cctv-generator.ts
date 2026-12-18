import type { DemoGroundTruth, EntranceLineConfig } from "~~/shared/types/counter";
import { formatTimestamp } from "~~/shared/utils/export";

export interface DemoCctvPlayerHandle {
  start: () => void;
  pause: () => void;
  stop: () => void;
  isRunning: () => boolean;
  getElapsedSec: () => number;
  setSpeed: (rate: number) => void;
  consumeGroundTruthCrossings: () => DemoGroundTruth;
}

interface Shopper {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  coatColor: string;
  prevSide: "inside" | "outside";
  counted: boolean;
}

const COAT_COLORS = ["#38bdf8", "#f59e0b", "#a78bfa", "#f472b6", "#34d399", "#fb7185"];

function classifySide(normX: number, normY: number, cfg: EntranceLineConfig): "inside" | "outside" {
  if (cfg.orientation === "horizontal") {
    const isTop = normY < cfg.position;
    if (cfg.insideSide === "top") return isTop ? "inside" : "outside";
    return isTop ? "outside" : "inside";
  }
  const isLeft = normX < cfg.position;
  if (cfg.insideSide === "left") return isLeft ? "inside" : "outside";
  return isLeft ? "outside" : "inside";
}

function isWithinSpan(normX: number, normY: number, cfg: EntranceLineConfig): boolean {
  const coord = cfg.orientation === "horizontal" ? normX : normY;
  return coord >= cfg.spanStart && coord <= cfg.spanEnd;
}

export function createDemoCctvPlayer(
  canvas: HTMLCanvasElement,
  getEntranceConfig: () => EntranceLineConfig,
): DemoCctvPlayerHandle {
  const ctx = canvas.getContext("2d");

  let shoppers: Shopper[] = [];
  let nextId = 1;
  let elapsedSec = 0;
  let lastTick = performance.now();
  let spawnTimer = 0.15;
  let speedMultiplier = 1;
  let rafId = 0;
  let running = false;
  let destroyed = false;

  let pendingEntries = 0;
  let pendingExits = 0;
  let pendingObstructed = false;

  const spawnShopper = (forceDirection?: "in" | "out", xOffset = 0) => {
    const cfg = getEntranceConfig();
    const dir = forceDirection ?? (Math.random() < 0.65 ? "in" : "out");
    const laneX = 360 + (Math.random() * 140 - 70) + xOffset;
    const clampedX = Math.max(220, Math.min(500, laneX));
    const startY = dir === "in" ? 390 : 30;
    const speed = 78 + Math.random() * 34;

    shoppers.push({
      id: nextId++,
      x: clampedX,
      y: startY,
      vx: (Math.random() - 0.5) * 10,
      vy: dir === "in" ? -speed : speed,
      radius: 14 + Math.random() * 3,
      coatColor: COAT_COLORS[nextId % COAT_COLORS.length]!,
      prevSide: classifySide(clampedX / canvas.width, startY / canvas.height, cfg),
      counted: false,
    });
  };

  const drawFrame = (dt: number) => {
    if (!ctx) return;
    const cfg = getEntranceConfig();

    if (dt > 0) {
      elapsedSec += dt;
      spawnTimer -= dt;

      if (spawnTimer <= 0) {
        if (Math.random() < 0.22) {
          spawnShopper("in", -55);
          spawnShopper("in", 0);
          spawnShopper("in", 55);
          spawnTimer = 3.2;
        } else {
          spawnShopper();
          spawnTimer = 1.1 + Math.random() * 1.1;
        }
      }
    }

    const obstructed = elapsedSec >= 16 && elapsedSec % 28 < 2.5;
    if (dt > 0 && obstructed) {
      pendingObstructed = true;
    }

    // Store interior (top half) vs exterior pavement (bottom half)
    ctx.fillStyle = "#18181b";
    ctx.fillRect(0, 0, canvas.width, 210);
    ctx.fillStyle = "#27272a";
    ctx.fillRect(0, 210, canvas.width, 210);

    // Tile grid inside store
    ctx.strokeStyle = "#27272a";
    ctx.lineWidth = 1;
    for (let x = 0; x < canvas.width; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 210);
      ctx.stroke();
    }
    for (let y = 0; y < 210; y += 42) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    // Storefront walls leaving a central entrance doorway (x: 190..530)
    ctx.fillStyle = "#3f3f46";
    ctx.fillRect(0, 198, 190, 24);
    ctx.fillRect(530, 198, 190, 24);

    // Entrance welcome mat
    ctx.fillStyle = "#1f2937";
    ctx.fillRect(215, 165, 290, 88);
    ctx.strokeStyle = "#374151";
    ctx.lineWidth = 2;
    ctx.strokeRect(215, 165, 290, 88);

    shoppers = shoppers.filter((s) => s.y >= -30 && s.y <= canvas.height + 30);
    for (const s of shoppers) {
      if (dt > 0) {
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        if (s.x < 215 || s.x > 505) s.vx *= -1;

        const normX = s.x / canvas.width;
        const normY = s.y / canvas.height;
        const currentSide = classifySide(normX, normY, cfg);
        if (!s.counted && currentSide !== s.prevSide && isWithinSpan(normX, normY, cfg)) {
          if (s.prevSide === "outside" && currentSide === "inside") {
            pendingEntries += 1;
          } else if (s.prevSide === "inside" && currentSide === "outside") {
            pendingExits += 1;
          }
          s.counted = true;
        }
        s.prevSide = currentSide;
      }

      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.beginPath();
      ctx.ellipse(s.x + 3, s.y + 4, s.radius + 3, s.radius, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = s.coatColor;
      ctx.beginPath();
      ctx.ellipse(s.x, s.y, s.radius + 2, s.radius * 0.78, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#e4e4e7";
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }

    if (obstructed) {
      ctx.fillStyle = "rgba(9, 9, 11, 0.88)";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#f87171";
      ctx.font = "bold 18px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("SIGNAL OBSTRUCTED", canvas.width / 2, canvas.height / 2);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
    }

    // Subtle CCTV camera HUD
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.fillRect(14, 12, 236, 26);
    ctx.fillStyle = "#f4f4f5";
    ctx.font = "12px monospace";
    ctx.fillText(`CAM-01 ENTRANCE  ${formatTimestamp(elapsedSec)}  24FPS`, 22, 29);
  };

  const loop = (now: number) => {
    if (destroyed || !running) return;
    const dt = Math.min(0.1, (now - lastTick) / 1000) * speedMultiplier;
    lastTick = now;
    drawFrame(dt);
    rafId = requestAnimationFrame(loop);
  };

  drawFrame(0);

  return {
    start: () => {
      if (destroyed || running) return;
      running = true;
      lastTick = performance.now();
      rafId = requestAnimationFrame(loop);
    },
    pause: () => {
      running = false;
      cancelAnimationFrame(rafId);
    },
    stop: () => {
      destroyed = true;
      running = false;
      cancelAnimationFrame(rafId);
    },
    isRunning: () => running,
    getElapsedSec: () => elapsedSec,
    setSpeed: (rate: number) => {
      speedMultiplier = Math.max(0.25, rate || 1);
    },
    consumeGroundTruthCrossings: () => {
      const result: DemoGroundTruth = {
        entries: pendingEntries,
        exits: pendingExits,
        surgeDetected: pendingEntries >= 3,
        cameraObstructed: pendingObstructed,
      };
      pendingEntries = 0;
      pendingExits = 0;
      pendingObstructed = false;
      return result;
    },
  };
}
