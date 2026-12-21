import { createError } from "h3";
import { defineAdminApiHandler } from "../../utils/response";

export default defineAdminApiHandler(async (event) => {
  const mimeType = getImageMimeType(event);
  const { count } = createPeopleCounter(await loadAppSettings());
  if (!count) {
    throw createError({ statusCode: 503, statusMessage: "Gemini API key is not configured." });
  }

  const image = await readImage(event, mimeType);
  return count(image);
});
