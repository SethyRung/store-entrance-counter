import { useCctvWorker } from "../../plugins/cctv";
import { defineAdminApiHandler } from "../../utils/response";

export default defineAdminApiHandler(() => useCctvWorker().status());
