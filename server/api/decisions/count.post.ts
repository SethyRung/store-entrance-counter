import { createError, defineEventHandler } from "h3";
import { countPeople } from "../../utils/count-people";
import { getImageMimeType, readImage } from "../../utils/read-image";

export default defineEventHandler(async (event) => {
  const mimeType = getImageMimeType(event);
  const apiKey = useRuntimeConfig(event).geminiApiKey?.trim();
  if (!apiKey) {
    throw createError({ statusCode: 503, statusMessage: "Gemini API key is not configured." });
  }

  const image = await readImage(event, mimeType);
  return countPeople(image, apiKey);
});
