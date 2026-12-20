import { createError, defineEventHandler, setResponseHeader } from "h3";
import { countPeople } from "../../utils/count-people";
import { getImageMimeType, readImage } from "../../utils/read-image";
import { createErrorResponse, createResponse } from "../../utils/response";

export default defineEventHandler(async (event) => {
  setResponseHeader(event, "Cache-Control", "no-store");
  try {
    await requireUserSession(event, { user: { role: "admin" } });
    const mimeType = getImageMimeType(event);
    const apiKey = useRuntimeConfig(event).geminiApiKey?.trim();
    if (!apiKey) {
      throw createError({ statusCode: 503, statusMessage: "Gemini API key is not configured." });
    }

    const image = await readImage(event, mimeType);
    return createResponse(await countPeople(image, apiKey));
  } catch (error) {
    return createErrorResponse(event, error);
  }
});
