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
  hairColor: string;
  stridePhase: number;
  hasBag: boolean;
  prevSide: "inside" | "outside";
  counted: boolean;
  pulseAge: number | null;
}

const COAT_COLORS = [
  "#334155",
  "#475569",
  "#3f4f44",
  "#6b5344",
  "#5b3a46",
  "#2e4057",
  "#52525b",
];

const HAIR_COLORS = ["#18181b", "#3f2e21", "#6b4f3a", "#9ca3af", "#27272a"];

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
    const w = canvas.width;
    const h = canvas.height;
    const cfg = getEntranceConfig();
    const dir = forceDirection ?? (Math.random() < 0.65 ? "in" : "out");
    const laneX = w * 0.5 + (Math.random() * (w * 0.22) - w * 0.11) + xOffset;
    const clampedX = Math.max(w * 0.34, Math.min(w * 0.66, laneX));
    const startY = dir === "in" ? h - 24 : 24;
    const speed = 92 + Math.random() * 40;

    shoppers.push({
      id: nextId++,
      x: clampedX,
      y: startY,
      vx: (Math.random() - 0.5) * 14,
      vy: dir === "in" ? -speed : speed,
      radius: 15 + Math.random() * 3,
      coatColor: COAT_COLORS[nextId % COAT_COLORS.length]!,
      hairColor: HAIR_COLORS[(nextId * 3) % HAIR_COLORS.length]!,
      stridePhase: Math.random() * Math.PI * 2,
      hasBag: dir === "out" && Math.random() < 0.55,
      prevSide: classifySide(clampedX / w, startY / h, cfg),
      counted: false,
      pulseAge: null,
    });
  };

  const drawEnvironment = (w: number, h: number) => {
    if (!ctx) return;
    const doorY = h * 0.5;
    const doorLeft = w * 0.3;
    const doorRight = w * 0.7;
    const doorWidth = doorRight - doorLeft;

    // Store interior floor (top half)
    ctx.fillStyle = "#141920";
    ctx.fillRect(0, 0, w, doorY);

    // Interior architectural tile grid
    ctx.strokeStyle = "rgba(148, 163, 184, 0.06)";
    ctx.lineWidth = 1;
    const tile = 54;
    for (let x = 0; x <= w; x += tile) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, doorY);
      ctx.stroke();
    }
    for (let y = 0; y <= doorY; y += tile) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Soft overhead interior vestibule spotlights
    const vestGlow = ctx.createRadialGradient(w * 0.5, doorY * 0.52, 16, w * 0.5, doorY * 0.52, w * 0.36);
    vestGlow.addColorStop(0, "rgba(226, 232, 240, 0.11)");
    vestGlow.addColorStop(0.6, "rgba(148, 163, 184, 0.04)");
    vestGlow.addColorStop(1, "rgba(20, 25, 32, 0)");
    ctx.fillStyle = vestGlow;
    ctx.fillRect(0, 0, w, doorY);

    // Exterior concrete sidewalk (bottom half)
    ctx.fillStyle = "#1f2329";
    ctx.fillRect(0, doorY, w, h - doorY);

    // Sidewalk concrete pavers
    ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= w; x += 96) {
      ctx.beginPath();
      ctx.moveTo(x, doorY);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = doorY; y <= h; y += 68) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Curb line near bottom edge
    ctx.fillStyle = "#171a1f";
    ctx.fillRect(0, h - 18, w, 18);
    ctx.fillStyle = "rgba(250, 204, 21, 0.18)";
    ctx.fillRect(0, h - 20, w, 2);

    // Warm interior light spill onto exterior pavement
    const spill = ctx.createLinearGradient(0, doorY, 0, doorY + 135);
    spill.addColorStop(0, "rgba(226, 232, 240, 0.12)");
    spill.addColorStop(1, "rgba(31, 35, 41, 0)");
    ctx.fillStyle = spill;
    ctx.beginPath();
    ctx.moveTo(doorLeft, doorY);
    ctx.lineTo(doorRight, doorY);
    ctx.lineTo(doorRight + 55, doorY + 135);
    ctx.lineTo(doorLeft - 55, doorY + 135);
    ctx.closePath();
    ctx.fill();

    // Ribbed entrance mat spanning doorway threshold
    const matX = doorLeft + 24;
    const matW = doorWidth - 48;
    const matY = doorY - 46;
    const matH = 92;
    ctx.fillStyle = "#181d25";
    ctx.beginPath();
    ctx.roundRect(matX, matY, matW, matH, 4);
    ctx.fill();
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 2;
    ctx.strokeRect(matX, matY, matW, matH);

    ctx.strokeStyle = "rgba(255, 255, 255, 0.035)";
    ctx.lineWidth = 1;
    for (let ry = matY + 8; ry < matY + matH - 4; ry += 6) {
      ctx.beginPath();
      ctx.moveTo(matX + 8, ry);
      ctx.lineTo(matX + matW - 8, ry);
      ctx.stroke();
    }

    // Interior retail display tables flanking the vestibule
    const drawDisplayTable = (x: number, y: number, tw: number, th: number) => {
      ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
      ctx.fillRect(x + 4, y + 6, tw, th);
      ctx.fillStyle = "#242b35";
      ctx.fillRect(x, y, tw, th);
      ctx.strokeStyle = "#3b4554";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, y, tw, th);
      ctx.fillStyle = "#313a47";
      ctx.fillRect(x + 12, y + 10, tw * 0.36, th - 20);
      ctx.fillRect(x + tw * 0.56, y + 10, tw * 0.32, th - 20);
    };
    drawDisplayTable(38, 46, 150, 74);
    drawDisplayTable(w - 188, 46, 150, 74);

    // EAS security pedestals inside doorway edges
    const drawEasGate = (gx: number) => {
      ctx.fillStyle = "#475569";
      ctx.beginPath();
      ctx.roundRect(gx - 5, doorY - 58, 10, 42, 4);
      ctx.fill();
      ctx.fillStyle = "rgba(56, 189, 248, 0.65)";
      ctx.fillRect(gx - 1.5, doorY - 50, 3, 24);
    };
    drawEasGate(doorLeft + 10);
    drawEasGate(doorRight - 10);

    // Exterior storefront planter boxes
    const drawPlanter = (px: number) => {
      ctx.fillStyle = "rgba(0, 0, 0, 0.32)";
      ctx.fillRect(px + 3, doorY + 18, 86, 32);
      ctx.fillStyle = "#2d333b";
      ctx.fillRect(px, doorY + 14, 86, 32);
      ctx.strokeStyle = "#444c56";
      ctx.lineWidth = 1;
      ctx.strokeRect(px, doorY + 14, 86, 32);
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = i % 2 === 0 ? "#244336" : "#2e5444";
        ctx.beginPath();
        ctx.arc(px + 18 + i * 25, doorY + 30, 10, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    drawPlanter(doorLeft - 110);
    drawPlanter(doorRight + 24);

    // Storefront glass walls + sliding door frames
    const wallY = doorY - 7;
    const wallH = 14;
    ctx.fillStyle = "#334155";
    ctx.fillRect(0, wallY, doorLeft, wallH);
    ctx.fillRect(doorRight, wallY, w - doorRight, wallH);

    // Glass panel tint & aluminum mullions
    ctx.fillStyle = "rgba(125, 211, 252, 0.16)";
    ctx.fillRect(0, wallY + 3, doorLeft - 6, wallH - 6);
    ctx.fillRect(doorRight + 6, wallY + 3, w - doorRight - 6, wallH - 6);

    ctx.fillStyle = "#64748b";
    ctx.fillRect(doorLeft - 6, wallY - 2, 6, wallH + 4);
    ctx.fillRect(doorRight, wallY - 2, 6, wallH + 4);

    // Open sliding glass door leaves parked on the sides
    ctx.fillStyle = "rgba(148, 163, 184, 0.25)";
    ctx.fillRect(doorLeft - 88, wallY - 4, 82, 4);
    ctx.fillRect(doorRight + 6, wallY - 4, 82, 4);
  };

  const drawShopper = (s: Shopper) => {
    if (!ctx) return;
    const heading = Math.atan2(s.vy, s.vx) + Math.PI / 2;
    const sway = Math.sin(s.stridePhase) * 2.2;

    if (s.pulseAge !== null) {
      const alpha = Math.max(0, 1 - s.pulseAge / 0.55);
      const ringR = s.radius + 6 + s.pulseAge * 38;
      ctx.strokeStyle = `rgba(16, 185, 129, ${(alpha * 0.7).toFixed(2)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(s.x, s.y, ringR, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(heading);

    // Grounded contact shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
    ctx.beginPath();
    ctx.ellipse(2, 4, s.radius + 4, s.radius * 0.75, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle arms / stride swing
    ctx.fillStyle = s.coatColor;
    ctx.beginPath();
    ctx.ellipse(-s.radius * 0.85, sway, 4.5, 7, 0, 0, Math.PI * 2);
    ctx.ellipse(s.radius * 0.85, -sway, 4.5, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    // Optional shopping bag held on right hand
    if (s.hasBag) {
      ctx.fillStyle = "#cbd5e1";
      ctx.fillRect(s.radius * 0.72, -sway - 5, 8, 10);
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 1;
      ctx.strokeRect(s.radius * 0.72, -sway - 5, 8, 10);
    }

    // Shoulders / jacket silhouette
    ctx.fillStyle = s.coatColor;
    ctx.beginPath();
    ctx.ellipse(0, 0, s.radius + 1, s.radius * 0.66, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
    ctx.lineWidth = 1;
    ctx.stroke();

    // Neck / collar
    ctx.fillStyle = "#e2e8f0";
    ctx.beginPath();
    ctx.arc(0, -1, s.radius * 0.46, 0, Math.PI * 2);
    ctx.fill();

    // Head crown / hair
    ctx.fillStyle = s.hairColor;
    ctx.beginPath();
    ctx.arc(0, 0, s.radius * 0.43, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  };

  const drawCameraChrome = (w: number, h: number, obstructed: boolean) => {
    if (!ctx) return;

    if (obstructed) {
      ctx.fillStyle = "rgba(9, 9, 11, 0.86)";
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 8) {
        ctx.fillStyle = y % 16 === 0 ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.08)";
        ctx.fillRect(0, y, w, 4);
      }
      ctx.fillStyle = "rgba(24, 24, 27, 0.92)";
      ctx.strokeStyle = "rgba(248, 113, 113, 0.55)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(w / 2 - 140, h / 2 - 26, 280, 52, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#fca5a5";
      ctx.font = "600 14px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("CAM-01 · SIGNAL OBSTRUCTED", w / 2, h / 2);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
    }

    // Subtle lens vignette
    const vignette = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.3, w * 0.5, h * 0.5, w * 0.72);
    vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
    vignette.addColorStop(1, "rgba(0, 0, 0, 0.36)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);

    // Top-left CCTV OSD pill
    ctx.fillStyle = "rgba(9, 9, 11, 0.72)";
    ctx.beginPath();
    ctx.roundRect(14, 14, 294, 28, 6);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
    ctx.lineWidth = 1;
    ctx.stroke();

    const recPulse = Math.floor(elapsedSec * 2) % 2 === 0;
    ctx.fillStyle = recPulse ? "#ef4444" : "rgba(239, 68, 68, 0.35)";
    ctx.beginPath();
    ctx.arc(28, 28, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#e4e4e7";
    ctx.font = "500 12px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textBaseline = "middle";
    ctx.fillText(`CAM-01 MAIN DOOR · ${formatTimestamp(elapsedSec)} · 24FPS`, 39, 28.5);
    ctx.textBaseline = "alphabetic";
  };

  const drawFrame = (dt: number) => {
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const cfg = getEntranceConfig();

    if (dt > 0) {
      elapsedSec += dt;
      spawnTimer -= dt;

      if (spawnTimer <= 0) {
        if (Math.random() < 0.22) {
          spawnShopper("in", -58);
          spawnShopper("in", 0);
          spawnShopper("in", 58);
          spawnTimer = 3.2;
        } else {
          spawnShopper();
          spawnTimer = 1.05 + Math.random() * 1.1;
        }
      }
    }

    const obstructed = elapsedSec >= 16 && elapsedSec % 28 < 2.5;
    if (dt > 0 && obstructed) {
      pendingObstructed = true;
    }

    drawEnvironment(w, h);

    shoppers = shoppers.filter((s) => s.y >= -34 && s.y <= h + 34);
    for (const s of shoppers) {
      if (dt > 0) {
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.stridePhase += dt * 8.5;
        if (s.x < w * 0.33 || s.x > w * 0.67) s.vx *= -1;
        if (s.pulseAge !== null) {
          s.pulseAge += dt;
          if (s.pulseAge > 0.55) s.pulseAge = null;
        }

        const normX = s.x / w;
        const normY = s.y / h;
        const currentSide = classifySide(normX, normY, cfg);
        if (!s.counted && currentSide !== s.prevSide && isWithinSpan(normX, normY, cfg)) {
          if (s.prevSide === "outside" && currentSide === "inside") {
            pendingEntries += 1;
          } else if (s.prevSide === "inside" && currentSide === "outside") {
            pendingExits += 1;
          }
          s.counted = true;
          s.pulseAge = 0;
        }
        s.prevSide = currentSide;
      }

      drawShopper(s);
    }

    drawCameraChrome(w, h, obstructed);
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
