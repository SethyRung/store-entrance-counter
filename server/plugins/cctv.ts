import { db } from "hub:db";
import { eq } from "drizzle-orm";
import type { CountingConfigSummary } from "../../shared/types/counter";
import { DEFAULT_COUNTING_CONFIG } from "../../shared/utils/settings";
import { cctvSession, countingWindows } from "../db/schema";
import {
  loadAppSettings,
  registerSettingsReloader,
  type RuntimeAppSettings,
} from "../utils/app-settings";
import { CctvCamera } from "../utils/cctv-camera";
import { createEntranceWindowCounter } from "../utils/count-entrance-window";
import {
  getDailyCustomerEntryCount,
  incrementDailyCustomerEntries,
} from "../utils/customer-entries";
import type { CameraRuntimeEntry } from "../utils/scoring-queue";

import { CctvWorker, registerActiveCctvWorker } from "../utils/cctv-worker";
let worker: CctvWorker;
let syncRuntime: ((settings: RuntimeAppSettings) => void) | undefined;

export function useCctvWorker() {
  return worker;
}

export function reloadCctvWorker(settings: RuntimeAppSettings) {
  if (!worker || !syncRuntime) return;
  return worker.reload(() => syncRuntime!(settings));
}

export default defineNitroPlugin((nitro) => {
  const cameras = new Map<string, CameraRuntimeEntry & { url: string }>();
  let countingConfig: CountingConfigSummary = { ...DEFAULT_COUNTING_CONFIG };
  let counter = createEntranceWindowCounter({});

  syncRuntime = (settings: RuntimeAppSettings) => {
    counter = createEntranceWindowCounter(settings);
    countingConfig = settings.counting;
    const orderedIds = settings.cameraIds ?? Object.keys(settings.cameras);
    const nextCameras = new Map<string, CameraRuntimeEntry & { url: string }>();

    for (const id of orderedIds) {
      const url = settings.cameras[id];
      if (!url) continue;
      const existing = cameras.get(id);
      const camera =
        existing && existing.url === url
          ? existing.camera
          : new CctvCamera((signal) => openCamera(url, signal));
      nextCameras.set(id, {
        id,
        url,
        label: settings.cameraLabels?.[id] ?? id,
        camera,
        metadata: settings.cameraMetadata?.[id],
      });
    }

    for (const [id, entry] of cameras) {
      if (nextCameras.get(id)?.camera !== entry.camera) {
        entry.camera.close();
      }
    }

    cameras.clear();
    for (const [id, entry] of nextCameras) {
      cameras.set(id, entry);
    }
  };

  worker = new CctvWorker({
    cameras,
    countingConfig: () => countingConfig,
    get counter() {
      return counter;
    },
    persistWindow: {
      create: async (row) => {
        await db.insert(countingWindows).values({
          ...row,
          windowStart: new Date(row.windowStart),
          windowEnd: new Date(row.windowEnd),
          createdAt: new Date(row.createdAt),
          completedAt: row.completedAt ? new Date(row.completedAt) : null,
        });
      },
      update: async (id, patch) => {
        await db
          .update(countingWindows)
          .set({
            ...patch,
            completedAt:
              patch.completedAt === undefined
                ? undefined
                : patch.completedAt
                  ? new Date(patch.completedAt)
                  : null,
          })
          .where(eq(countingWindows.id, id));
      },
      incrementDaily: async (storeDate, delta) => {
        const record = await incrementDailyCustomerEntries(storeDate, delta);
        return record.entries;
      },
      getDailyTotal: (storeDate) => getDailyCustomerEntryCount(storeDate),
    },
    load: async () => {
      await db
        .update(countingWindows)
        .set({
          status: "error",
          errorMessage: "Server restarted before scoring completed.",
          completedAt: new Date(),
        })
        .where(eq(countingWindows.status, "scoring"))
        .catch(() => {});

      const [session] = await db.select().from(cctvSession).limit(1);
      syncRuntime?.(await loadAppSettings());
      return session ?? { state: "stopped", cameraId: null };
    },
    save: async (session) => {
      await db
        .insert(cctvSession)
        .values({ id: 1, ...session })
        .onConflictDoUpdate({ target: cctvSession.id, set: session });
    },
  });

  registerActiveCctvWorker(worker);
  registerSettingsReloader(reloadCctvWorker);

  nitro.hooks.hook("close", () => {
    registerSettingsReloader(undefined);
    registerActiveCctvWorker(undefined);
    worker.close();
  });
});
