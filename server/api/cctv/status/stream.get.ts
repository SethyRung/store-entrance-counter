import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { defineEventHandler, setResponseHeader, setResponseHeaders } from "h3";
import { useCctvWorker } from "../../../plugins/cctv";
import { createErrorResponse, requireAdminSession } from "../../../utils/response";

export default defineEventHandler(async (event) => {
  setResponseHeader(event, "Cache-Control", "no-store");
  try {
    await requireAdminSession(event);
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
    Readable.from(useCctvWorker().statusEvents(connection.signal), { highWaterMark: 2 }),
    response,
    {
      signal: connection.signal,
    },
  ).catch((error) => {
    if (!connection.signal.aborted) throw error;
  });
});
