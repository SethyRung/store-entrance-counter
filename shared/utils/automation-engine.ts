import type { AutomationRule, AutomationRuleId, CrossingEvent } from "../types/counter";

export interface TriggeredAutomation {
  ruleId: AutomationRuleId;
  ruleName: string;
  severity: "info" | "warning" | "error" | "success";
  message: string;
  sendWebhook: boolean;
}

export interface AutomationRuleMeta {
  configurable: boolean;
  thresholdLabel?: string;
  thresholdMin?: number;
  thresholdMax?: number;
  thresholdStep?: number;
  evaluate?: (
    rule: AutomationRule,
    event: CrossingEvent,
    liveOccupancy: number,
  ) => Omit<TriggeredAutomation, "ruleId" | "ruleName" | "sendWebhook"> | null;
}

export const AUTOMATION_RULE_META: Record<AutomationRuleId, AutomationRuleMeta> = {
  high_occupancy: {
    configurable: true,
    thresholdLabel: "Occupancy limit",
    thresholdMin: 1,
    thresholdMax: 1000,
    thresholdStep: 1,
    evaluate: (rule, _event, liveOccupancy) => {
      if (rule.threshold === undefined || liveOccupancy < rule.threshold) return null;
      return {
        severity: "warning",
        message: `Live occupancy reached ${liveOccupancy} (limit ${rule.threshold}).`,
      };
    },
  },
  entry_surge: {
    configurable: true,
    thresholdLabel: "Prob threshold (0-1)",
    thresholdMin: 0.1,
    thresholdMax: 0.99,
    thresholdStep: 0.05,
    evaluate: (rule, event) => {
      if (rule.threshold === undefined || event.crowdSurgeProb < rule.threshold) return null;
      return {
        severity: "info",
        message: `Crowd surge detected (${Math.round(event.crowdSurgeProb * 100)}% probability, +${event.entries} entries).`,
      };
    },
  },
  camera_issue: {
    configurable: true,
    thresholdLabel: "Prob threshold (0-1)",
    thresholdMin: 0.1,
    thresholdMax: 0.99,
    thresholdStep: 0.05,
    evaluate: (rule, event) => {
      if (rule.threshold === undefined || event.cameraIssueProb < rule.threshold) return null;
      return {
        severity: "error",
        message: `Camera obstruction or low visibility detected (${Math.round(event.cameraIssueProb * 100)}%).`,
      };
    },
  },
  low_confidence_review: {
    configurable: true,
    thresholdLabel: "Prob threshold (0-1)",
    thresholdMin: 0.1,
    thresholdMax: 0.99,
    thresholdStep: 0.05,
    evaluate: (_rule, event) => {
      if (!event.needsReview) return null;
      return {
        severity: "warning",
        message: `Window flagged for review: ${event.reviewReasons.join("; ")}.`,
      };
    },
  },
  auto_export_finish: {
    configurable: false,
  },
  auto_advance_queue: {
    configurable: false,
  },
};

export const DEFAULT_AUTOMATION_RULES: AutomationRule[] = [
  {
    id: "high_occupancy",
    name: "Occupancy Threshold Alert",
    description: "Alert & optionally fire webhook when live store occupancy reaches limit.",
    enabled: true,
    threshold: 10,
    cooldownSec: 20,
    sendWebhook: true,
  },
  {
    id: "entry_surge",
    name: "Entry Crowd Surge",
    description: "Trigger when gemini-decision-2 detects 3+ people crowding the entrance.",
    enabled: true,
    threshold: 0.7,
    cooldownSec: 15,
    sendWebhook: true,
  },
  {
    id: "camera_issue",
    name: "Camera Obstruction / Blur",
    description: "Flag when entrance footage becomes obstructed, dark, or severely blurred.",
    enabled: true,
    threshold: 0.6,
    cooldownSec: 30,
    sendWebhook: true,
  },
  {
    id: "low_confidence_review",
    name: "Low-Confidence Review Flag",
    description: "Queue crossing events with confidence below threshold for human review.",
    enabled: true,
    threshold: 0.7,
    cooldownSec: 15,
    sendWebhook: false,
  },
  {
    id: "auto_export_finish",
    name: "Auto-Export on Video Finish",
    description: "Automatically download session report when pre-downloaded video ends.",
    enabled: false,
  },
  {
    id: "auto_advance_queue",
    name: "Auto-Advance Video Queue",
    description: "Automatically start counting the next queued video when current clip finishes.",
    enabled: true,
  },
];

export function evaluateAutomations(params: {
  rules: AutomationRule[];
  event: CrossingEvent;
  liveOccupancy: number;
  lastTriggeredAtByRule: Record<string, number>;
  nowMs: number;
}): TriggeredAutomation[] {
  const { rules, event, liveOccupancy, lastTriggeredAtByRule, nowMs } = params;
  const triggered: TriggeredAutomation[] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;
    const cooldownSec = rule.cooldownSec ?? 0;
    const lastMs = lastTriggeredAtByRule[rule.id] ?? 0;
    if (cooldownSec > 0 && nowMs - lastMs < cooldownSec * 1000) {
      continue;
    }

    const match = AUTOMATION_RULE_META[rule.id].evaluate?.(rule, event, liveOccupancy);
    if (!match) continue;

    triggered.push({
      ruleId: rule.id,
      ruleName: rule.name,
      sendWebhook: Boolean(rule.sendWebhook),
      ...match,
    });
  }

  return triggered;
}
