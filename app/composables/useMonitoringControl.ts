export function useMonitoringControl() {
  const toast = useToast();
  const { controlling, sendControl } = useCctvStatus();

  async function control(action: CountingAction) {
    const res = await sendControl(action);
    toast.add(
      res.ok
        ? {
            title: action === "start" ? "Monitoring started" : "Monitoring stopped",
            color: "success",
            icon: "i-lucide-check",
          }
        : {
            title: `Could not ${action} monitoring`,
            description: res.error.message,
            color: "error",
            icon: "i-lucide-circle-alert",
          },
    );
  }

  return { controlling, control };
}
