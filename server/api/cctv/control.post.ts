import { createError, getRequestHeader, readValidatedBody } from "h3";
import { z } from "zod";
import { useCctvWorker } from "../../plugins/cctv";
import { defineAdminApiHandler } from "../../utils/response";

const controlSchema = z.union([
  z.object({ action: z.literal("start"), cameraId: z.string().min(1).optional() }),
  z.object({ action: z.enum(["pause", "resume", "stop"]), cameraId: z.undefined().optional() }),
]);

export default defineAdminApiHandler(async (event) => {
  const type = getRequestHeader(event, "content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") {
    throw createError({
      statusCode: 415,
      statusMessage: "Send an application/json control command.",
    });
  }
  const { action, cameraId } = await readValidatedBody(event, (body) => controlSchema.parse(body));
  return useCctvWorker().control(action, cameraId);
});
