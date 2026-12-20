import { db } from "hub:db";
import { cctvSession } from "../db/schema";
import {
  loadAppSettings,
  registerSettingsReloader,
  type RuntimeAppSettings,
} from "../utils/app-settings";
import { CctvCamera } from "../utils/cctv-camera";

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
  const cameras = new Map<string, CctvCamera>();
  const cameraUrls = new Map<string, string>();
  const cameraLabels = new Map<string, string>();
  let counter = createPeopleCounter({});

  syncRuntime = (settings: RuntimeAppSettings) => {
    counter = createPeopleCounter(settings);
    const orderedIds = settings.cameraIds ?? Object.keys(settings.cameras);
    const nextCameras = new Map<string, CctvCamera>();
    const nextUrls = new Map<string, string>();
    const nextLabels = new Map<string, string>();

    for (const id of orderedIds) {
      const url = settings.cameras[id];
      if (!url) continue;
      const existing = cameras.get(id);
      if (existing && cameraUrls.get(id) === url) {
        nextCameras.set(id, existing);
      } else {
        nextCameras.set(id, new CctvCamera((signal) => openCamera(url, signal)));
      }
      nextUrls.set(id, url);
      nextLabels.set(id, settings.cameraLabels?.[id] ?? id);
    }

    for (const [id, cam] of cameras) {
      if (nextCameras.get(id) !== cam) {
        cam.close();
      }
    }

    cameras.clear();
    cameraUrls.clear();
    cameraLabels.clear();
    for (const [id, cam] of nextCameras) {
      cameras.set(id, cam);
      cameraUrls.set(id, nextUrls.get(id)!);
      cameraLabels.set(id, nextLabels.get(id)!);
    }
  };

  worker = new CctvWorker({
    cameras,
    cameraLabels,
    get counter() {
      return counter;
    },
    load: async () => {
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

  registerSettingsReloader(reloadCctvWorker);

  nitro.hooks.hook("close", () => {
    registerSettingsReloader(undefined);
    worker.close();
  });
});
