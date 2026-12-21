import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  createError,
  defineEventHandler,
  getQuery,
  setResponseHeader,
  setResponseHeaders,
} from "h3";
import { CAMERA_ID_PATTERN, MAX_CAMERAS } from "../../../shared/utils/settings";
import { useCctvWorker } from "../../plugins/cctv";
import { createErrorResponse, requireAdminSession } from "../../utils/response";

export default defineEventHandler(async (event) => {
  setResponseHeader(event, "Cache-Control", "no-store");
  const worker = useCctvWorker();
  let options: Parameters<typeof worker.previewEvents>[1];
  try {
    await requireAdminSession(event);
    const { cameraId, cameraIds } = getQuery(event);
    const ids = typeof cameraIds === "string" ? cameraIds.split(",") : [];
    if (
      (cameraId !== undefined &&
        (cameraIds !== undefined || typeof cameraId !== "string" || !cameraId)) ||
      (cameraIds !== undefined &&
        (!ids.length || ids.length > MAX_CAMERAS || ids.some((id) => !CAMERA_ID_PATTERN.test(id))))
    ) {
      throw createError({ statusCode: 400, statusMessage: "Invalid preview camera selection." });
    }
    if (typeof cameraId === "string") {
      worker.getCamera(cameraId);
      options = { cameraId };
    } else if (cameraIds !== undefined) {
      options = { cameraIds: ids };
    }
  } catch (error) {
    return createErrorResponse(event, error);
  }

  const response = event.node.res;
  const connection = new AbortController();
  response.once("close", () => connection.abort());
  setResponseHeaders(event, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Accel-Buffering": "no",
  });
  response.flushHeaders();
  await pipeline(
    Readable.from(worker.previewEvents(connection.signal, options), { highWaterMark: 1 }),
    response,
    {
      signal: connection.signal,
    },
  ).catch((error) => {
    if (!connection.signal.aborted) throw error;
  });
});
