import { db } from "hub:db";
import { cctvSession } from "../db/schema";
import { CctvCamera } from "../utils/cctv-camera";

let worker: CctvWorker;

export function useCctvWorker() {
  return worker;
}

export default defineNitroPlugin((nitro) => {
  const cameras = new Map<string, CctvCamera>();
  let counter = createPeopleCounter({});
  worker = new CctvWorker({
    cameras,
    get counter() {
      return counter;
    },
    load: async () => {
      const [session] = await db.select().from(cctvSession).limit(1);
      const settings = await loadAppSettings();
      counter = createPeopleCounter(settings);
      for (const [id, url] of Object.entries(settings.cameras)) {
        cameras.set(id, new CctvCamera((signal) => openCamera(url, signal)));
      }
      return session ?? { state: "stopped", cameraId: null };
    },
    save: async (session) => {
      await db
        .insert(cctvSession)
        .values({ id: 1, ...session })
        .onConflictDoUpdate({ target: cctvSession.id, set: session });
    },
  });
  nitro.hooks.hook("close", () => worker.close());
});
