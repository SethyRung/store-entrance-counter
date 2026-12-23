import { useCctvWorker } from "#server/plugins/cctv";

export default defineAdminApiHandler(() => useCctvWorker().status());
