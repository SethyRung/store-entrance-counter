import type { CctvStatus, CountingAction } from "#shared/types/counter";
import { isSuccessResponse, type ApiResponse } from "#shared/types/response";

let pollTimer: ReturnType<typeof setInterval> | null = null;
let pollConsumers = 0;

export function useCctvStatus() {
  const { user } = useUserSession();
  const status = useState<CctvStatus | null>("cctv-status", () => null);
  const loading = useState("cctv-status-loading", () => false);
  const controlling = useState("cctv-control-pending", () => false);
  const forbidden = useState("cctv-status-forbidden", () => false);
  const error = useState<string | null>("cctv-status-error", () => null);

  async function fetchStatus() {
    if (!isAdminUser(user.value)) {
      forbidden.value = true;
      status.value = null;
      error.value = null;
      return null;
    }

    loading.value = true;
    try {
      const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
      const res = await $fetch<ApiResponse<CctvStatus>>("/api/cctv/status", { headers });
      if (!isSuccessResponse(res)) {
        error.value = res.status.message || "Could not load CCTV status.";
        return null;
      }
      status.value = res.data;
      forbidden.value = false;
      error.value = null;
      return res.data;
    } catch (err) {
      const parsed = extractApiError(err, "Could not load CCTV status.");
      if (parsed.statusCode === 403) {
        forbidden.value = true;
        status.value = null;
      }
      error.value = parsed.message;
      return null;
    } finally {
      loading.value = false;
    }
  }

  async function sendControl(action: CountingAction, cameraId?: string) {
    if (!isAdminUser(user.value)) {
      forbidden.value = true;
      return { ok: false as const, error: { message: "Administrator access required." } };
    }

    controlling.value = true;
    try {
      const body = action === "start" && cameraId ? { action, cameraId } : { action };
      const res = await $fetch<ApiResponse<CctvStatus>>("/api/cctv/control", {
        method: "POST",
        body,
      });
      if (!isSuccessResponse(res)) {
        return {
          ok: false as const,
          error: {
            message: res.status.message || "Control command failed.",
            code: res.status.code,
          },
        };
      }
      status.value = res.data;
      error.value = null;
      return { ok: true as const, data: res.data };
    } catch (err) {
      const parsed = extractApiError(err, "Control command failed.");
      if (parsed.statusCode === 403) forbidden.value = true;
      return { ok: false as const, error: parsed };
    } finally {
      controlling.value = false;
    }
  }

  function startPolling(intervalMs = 2000) {
    if (!import.meta.client) return;
    pollConsumers++;
    if (pollTimer) return;

    const visibility = useDocumentVisibility();
    watch(visibility, (next) => {
      if (next === "visible" && isAdminUser(user.value)) {
        void fetchStatus();
      }
    });

    pollTimer = setInterval(() => {
      if (visibility.value === "visible" && isAdminUser(user.value) && !loading.value) {
        void fetchStatus();
      }
    }, intervalMs);
  }

  function stopPolling() {
    pollConsumers = Math.max(0, pollConsumers - 1);
    if (pollConsumers === 0 && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  return {
    status,
    loading,
    controlling,
    forbidden,
    error,
    fetchStatus,
    sendControl,
    startPolling,
    stopPolling,
  };
}
