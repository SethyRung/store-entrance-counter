import { createError, setResponseHeader } from "h3";
import { defineAdminApiHandler } from "../../utils/response";

export default defineAdminApiHandler(async (event) => {
  const mimeType = getImageMimeType(event);
  const { mode, count } = createPeopleCounter(await loadAppSettings());
  if (!count) {
    throw createError({ statusCode: 503, statusMessage: "Gemini API key is not configured." });
  }

  const image = await readImage(event, mimeType);
  setResponseHeader(event, "X-Count-Mode", mode);
  return count(image);
});
