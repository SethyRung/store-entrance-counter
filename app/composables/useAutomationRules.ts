import type {
  AutomationLogEntry,
  AutomationRule,
  CrossingEvent,
  SessionSummary,
} from "~~/shared/types/counter";
import { DEFAULT_AUTOMATION_RULES, evaluateAutomations } from "~~/shared/utils/automation-engine";
import { exportEventsCsv, exportSessionReportJson } from "~/utils/download";

export function useAutomationRules() {
  const toast = useToast();

  const rules = useState<AutomationRule[]>("automation-rules", () =>
    DEFAULT_AUTOMATION_RULES.map((r) => ({ ...r })),
  );
  const logs = useState<AutomationLogEntry[]>("automation-logs", () => []);
  const lastTriggeredAtByRule = useState<Record<string, number>>(
    "automation-cooldowns",
    () => ({}),
  );

  const webhookEnabled = useState<boolean>("webhook-enabled", () => false);
  const webhookUrl = useState<string>("webhook-url", () => "");
  const webhookSecret = useState<string>("webhook-secret", () => "");
  const autoExportFormat = useState<"json" | "csv">("auto-export-format", () => "json");
  const toastAlertsEnabled = useState<boolean>("automation-toasts-enabled", () => true);

  const isRuleEnabled = (id: AutomationRule["id"]) =>
    rules.value.find((r) => r.id === id)?.enabled ?? false;

  const getRuleThreshold = (id: AutomationRule["id"], fallback: number) =>
    rules.value.find((r) => r.id === id)?.threshold ?? fallback;

  const updateLogEntry = (id: string, patch: Partial<AutomationLogEntry>) => {
    logs.value = logs.value.map((l) => (l.id === id ? { ...l, ...patch } : l));
  };

  const dispatchWebhook = async (
    entry: AutomationLogEntry,
    extraPayload: Record<string, unknown>,
    options: { force?: boolean } = {},
  ) => {
    if ((!options.force && !webhookEnabled.value) || !webhookUrl.value.trim()) {
      updateLogEntry(entry.id, { webhookStatus: "skipped" });
      return;
    }

    try {
      const res = await $fetch<{
        ok: boolean;
        status: number;
        latencyMs: number;
        error?: string;
      }>("/api/automations/webhook", {
        method: "POST",
        body: {
          url: webhookUrl.value.trim(),
          secretHeader: webhookSecret.value.trim() || undefined,
          payload: {
            event: entry.ruleId,
            ruleName: entry.ruleName,
            severity: entry.severity,
            message: entry.message,
            videoName: entry.videoName,
            videoTimestampSec: entry.videoTimestampSec,
            triggeredAt: entry.triggeredAt,
            ...extraPayload,
          },
        },
      });

      updateLogEntry(entry.id, {
        webhookStatus: res.ok ? "sent" : "failed",
        webhookHttpStatus: res.status,
        webhookError: res.error,
      });
    } catch (err: any) {
      updateLogEntry(entry.id, {
        webhookStatus: "failed",
        webhookError: err?.message || "Webhook dispatch error",
      });
    }
  };

  const processEvent = async (event: CrossingEvent, liveOccupancy: number, videoName: string) => {
    const nowMs = Date.now();
    const triggered = evaluateAutomations({
      rules: rules.value,
      event,
      liveOccupancy,
      lastTriggeredAtByRule: lastTriggeredAtByRule.value,
      nowMs,
    });

    for (const item of triggered) {
      lastTriggeredAtByRule.value = {
        ...lastTriggeredAtByRule.value,
        [item.ruleId]: nowMs,
      };

      const willAttemptWebhook =
        item.sendWebhook && webhookEnabled.value && Boolean(webhookUrl.value.trim());

      const logEntry: AutomationLogEntry = {
        id: `auto_${crypto.randomUUID().slice(0, 8)}`,
        ruleId: item.ruleId,
        ruleName: item.ruleName,
        severity: item.severity,
        message: item.message,
        videoName,
        videoTimestampSec: event.windowEndSec,
        triggeredAt: new Date().toISOString(),
        webhookStatus: willAttemptWebhook ? undefined : "skipped",
      };

      logs.value = [logEntry, ...logs.value].slice(0, 200);

      if (toastAlertsEnabled.value && item.ruleId !== "low_confidence_review") {
        toast.add({
          title: item.ruleName,
          description: item.message,
          color: item.severity,
          icon:
            item.severity === "error"
              ? "i-lucide-shield-alert"
              : item.severity === "warning"
                ? "i-lucide-alert-triangle"
                : "i-lucide-zap",
        });
      }

      if (willAttemptWebhook) {
        await dispatchWebhook(logEntry, {
          liveOccupancy,
          entries: event.entries,
          exits: event.exits,
        });
      }
    }
  };

  const triggerVideoFinished = (summary: SessionSummary, events: CrossingEvent[]) => {
    if (!isRuleEnabled("auto_export_finish") || events.length === 0) return;
    if (!import.meta.client) return;

    if (autoExportFormat.value === "csv") {
      exportEventsCsv(events);
    } else {
      exportSessionReportJson(summary, events, logs.value);
    }

    const logEntry: AutomationLogEntry = {
      id: `auto_${crypto.randomUUID().slice(0, 8)}`,
      ruleId: "auto_export_finish",
      ruleName: "Auto-Export on Video Finish",
      severity: "success",
      message: `Exported ${events.length} windows as ${autoExportFormat.value.toUpperCase()}.`,
      videoName: summary.videoName,
      videoTimestampSec: events[0]?.windowEndSec ?? 0,
      triggeredAt: new Date().toISOString(),
      webhookStatus: "skipped",
    };
    logs.value = [logEntry, ...logs.value].slice(0, 200);

    toast.add({
      title: "Auto-Export Complete",
      description: logEntry.message,
      color: "success",
      icon: "i-lucide-download",
    });
  };

  const sendTestWebhook = async () => {
    if (!webhookUrl.value.trim()) {
      toast.add({
        title: "Webhook URL required",
        description: "Enter an http(s) webhook endpoint before testing.",
        color: "warning",
      });
      return;
    }

    const testEntry: AutomationLogEntry = {
      id: `auto_${crypto.randomUUID().slice(0, 8)}`,
      ruleId: "high_occupancy",
      ruleName: "Webhook Connectivity Test",
      severity: "info",
      message: "Sent test webhook payload from Store Entrance Counter.",
      videoName: "manual-test",
      videoTimestampSec: 0,
      triggeredAt: new Date().toISOString(),
    };
    logs.value = [testEntry, ...logs.value].slice(0, 200);

    await dispatchWebhook(testEntry, { test: true, liveOccupancy: 0 }, { force: true });
    const updated = logs.value.find((l) => l.id === testEntry.id);
    if (updated?.webhookStatus === "sent") {
      toast.add({
        title: "Webhook Delivered",
        description: `HTTP ${updated.webhookHttpStatus}`,
        color: "success",
        icon: "i-lucide-check-circle",
      });
    } else {
      toast.add({
        title: "Webhook Failed",
        description: updated?.webhookError || "Delivery failed",
        color: "error",
        icon: "i-lucide-x-circle",
      });
    }
  };

  const clearLogs = () => {
    logs.value = [];
    lastTriggeredAtByRule.value = {};
  };

  return {
    rules,
    logs,
    webhookEnabled,
    webhookUrl,
    webhookSecret,
    autoExportFormat,
    toastAlertsEnabled,
    isRuleEnabled,
    getRuleThreshold,
    processEvent,
    triggerVideoFinished,
    sendTestWebhook,
    clearLogs,
  };
}
