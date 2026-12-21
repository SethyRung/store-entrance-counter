import type { CctvStatus, CountingAction } from "#shared/types/counter";
import { isSuccessResponse, type ApiResponse } from "#shared/types/response";

let streamConsumers = 0;
let statusEventSource: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let stopVisibilityWatch: (() => void) | null = null;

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

  function closeStream() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (statusEventSource) {
      statusEventSource.close();
      statusEventSource = null;
    }
  }

  function openStream() {
    if (!import.meta.client || streamConsumers === 0 || !isAdminUser(user.value)) return;
    closeStream();

    const source = new EventSource("/api/cctv/status/stream");
    statusEventSource = source;

    source.addEventListener("status", (event) => {
      if (statusEventSource !== source) return;
      try {
        status.value = JSON.parse((event as MessageEvent<string>).data) as CctvStatus;
        forbidden.value = false;
        error.value = null;
      } catch {
        // Ignore malformed status events.
      }
    });

    source.addEventListener("error", () => {
      if (statusEventSource !== source || source.readyState !== EventSource.CLOSED) return;
      closeStream();
      void fetchStatus().then((data) => {
        if (
          streamConsumers === 0 ||
          forbidden.value ||
          !isAdminUser(user.value) ||
          document.visibilityState !== "visible"
        ) {
          return;
        }
        if (data) {
          openStream();
        } else {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            openStream();
          }, 3000);
        }
      });
    });
  }

  function startStream() {
    if (!import.meta.client) return;
    streamConsumers++;
    if (streamConsumers > 1) return;

    const visibility = useDocumentVisibility();
    stopVisibilityWatch = watch(visibility, (next) => {
      if (next === "visible" && isAdminUser(user.value)) {
        openStream();
      } else {
        closeStream();
      }
    });

    if (visibility.value === "visible" && isAdminUser(user.value)) {
      openStream();
    }
  }

  function stopStream() {
    streamConsumers = Math.max(0, streamConsumers - 1);
    if (streamConsumers === 0) {
      closeStream();
      stopVisibilityWatch?.();
      stopVisibilityWatch = null;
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
    startStream,
    stopStream,
  };
}
