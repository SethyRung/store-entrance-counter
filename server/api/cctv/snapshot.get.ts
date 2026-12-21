import {
  createError,
  defineEventHandler,
  getQuery,
  setResponseHeader,
  setResponseHeaders,
} from "h3";
import { useCctvWorker } from "../../plugins/cctv";
import { createErrorResponse, requireAdminSession } from "../../utils/response";

export default defineEventHandler(async (event) => {
  setResponseHeader(event, "Cache-Control", "no-store");
  const connection = new AbortController();
  event.node.res.once("close", () => connection.abort());

  try {
    await requireAdminSession(event);
    const { cameraId } = getQuery(event);
    if (cameraId !== undefined && (typeof cameraId !== "string" || !cameraId)) {
      throw createError({ statusCode: 400, statusMessage: "Specify one camera ID." });
    }
    const camera = useCctvWorker().getCamera(cameraId);
    const frame = await camera.snapshot(connection.signal);
    if (connection.signal.aborted) return;
    if (!frame) {
      throw createError({ statusCode: 503, statusMessage: "No video frame available." });
    }

    setResponseHeaders(event, {
      "Content-Type": "image/jpeg",
      "Cross-Origin-Resource-Policy": "same-origin",
    });
    return frame;
  } catch (error) {
    if (!connection.signal.aborted) {
      return createErrorResponse(event, error);
    }
  }
});
