import { getAdminSettings } from "#server/utils/app-settings";
import { defineAdminApiHandler } from "#server/utils/response";

export default defineAdminApiHandler(() => getAdminSettings());
