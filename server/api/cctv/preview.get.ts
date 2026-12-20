import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  createError,
  defineEventHandler,
  getQuery,
  setResponseHeader,
  setResponseHeaders,
} from "h3";
import { useCctvWorker } from "../../plugins/cctv";
import { createErrorResponse } from "../../utils/response";

export default defineEventHandler(async (event) => {
  setResponseHeader(event, "Cache-Control", "no-store");
  let camera: ReturnType<CctvWorker["getCamera"]>;
  try {
    await requireUserSession(event, { user: { role: "admin" } });
    const { cameraId } = getQuery(event);
    if (cameraId !== undefined && (typeof cameraId !== "string" || !cameraId)) {
      throw createError({ statusCode: 400, statusMessage: "Specify one camera ID." });
    }
    camera = useCctvWorker().getCamera(cameraId);
  } catch (error) {
    return createErrorResponse(event, error);
  }

  const response = event.node.res;
  const connection = new AbortController();
  response.once("close", () => connection.abort());
  setResponseHeaders(event, {
    "Content-Type": "multipart/x-mixed-replace; boundary=frame",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Accel-Buffering": "no",
  });
  response.flushHeaders();
  await pipeline(Readable.from(camera.preview(connection.signal)), response, {
    signal: connection.signal,
  }).catch((error) => {
    if (!connection.signal.aborted) throw error;
  });
});
