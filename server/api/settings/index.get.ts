import { getAdminSettings } from "../../utils/app-settings";
import { defineAdminApiHandler } from "../../utils/response";

export default defineAdminApiHandler(() => getAdminSettings());
