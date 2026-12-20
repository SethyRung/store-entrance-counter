import { createError, getRequestHeader, readValidatedBody } from "h3";
import { settingsUpdateSchema } from "../../../shared/utils/settings";
import { saveAdminSettings } from "../../utils/app-settings";
import { defineAdminApiHandler } from "../../utils/response";

export default defineAdminApiHandler(async (event, session) => {
  const contentType = getRequestHeader(event, "content-type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    throw createError({ statusCode: 415, statusMessage: "Send settings as JSON." });
  }

  const body = await readValidatedBody(event, (input) => settingsUpdateSchema.parse(input));
  return saveAdminSettings(body, session?.user?.id ?? null);
});
