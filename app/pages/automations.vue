<script setup lang="ts">
import type { TableColumn } from "@nuxt/ui";
import type { AutomationLogEntry } from "~~/shared/types/counter";
import { AUTOMATION_RULE_META } from "~~/shared/utils/automation-engine";
import { formatTimestamp } from "~~/shared/utils/export";

const automation = useAutomationRules();

const exportFormatOptions = [
  { label: "JSON Summary + Events", value: "json" },
  { label: "CSV Crossing Events", value: "csv" },
];

const logColumns: TableColumn<AutomationLogEntry>[] = [
  { accessorKey: "ruleName", header: "Rule" },
  { accessorKey: "severity", header: "Severity" },
  { accessorKey: "message", header: "Details" },
  { accessorKey: "videoTimestampSec", header: "Clip Time" },
  { accessorKey: "webhookStatus", header: "Webhook" },
];
</script>

<template>
  <UDashboardPanel id="automations">
    <template #header>
      <UDashboardNavbar title="Automations & Webhooks">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #right>
          <UButton
            size="sm"
            color="neutral"
            variant="ghost"
            icon="i-lucide-trash-2"
            label="Clear Logs"
            :disabled="automation.logs.value.length === 0"
            @click="automation.clearLogs()"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-4">
        <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <UCard>
            <template #header>
              <div class="flex items-center justify-between">
                <div class="flex items-center gap-2">
                  <UIcon name="i-lucide-webhook" class="size-4 text-primary" />
                  <h2 class="text-sm font-semibold text-highlighted">Webhook & Auto-Export</h2>
                </div>
                <USwitch
                  v-model="automation.webhookEnabled.value"
                  label="Enable webhook"
                  size="sm"
                />
              </div>
            </template>

            <div class="space-y-3">
              <UFormField
                label="Webhook Endpoint URL"
                hint="Server-side POST (no browser CORS issues)"
              >
                <UInput
                  v-model="automation.webhookUrl.value"
                  placeholder="https://hooks.example.com/store-entrance"
                  icon="i-lucide-link"
                />
              </UFormField>

              <UFormField label="Optional X-Webhook-Secret Header">
                <UInput
                  v-model="automation.webhookSecret.value"
                  type="password"
                  placeholder="Optional shared secret"
                  icon="i-lucide-lock"
                />
              </UFormField>

              <UFormField label="Auto-Export Format (on video end)">
                <USelect v-model="automation.autoExportFormat.value" :items="exportFormatOptions" />
              </UFormField>

              <div class="flex items-center justify-between pt-1">
                <USwitch
                  v-model="automation.toastAlertsEnabled.value"
                  label="Toast notifications"
                  size="sm"
                />
                <UButton
                  size="sm"
                  color="primary"
                  variant="soft"
                  icon="i-lucide-send"
                  label="Send Test Webhook"
                  @click="automation.sendTestWebhook()"
                />
              </div>
            </div>
          </UCard>

          <UCard>
            <template #header>
              <div class="flex items-center gap-2">
                <UIcon name="i-lucide-sliders" class="size-4 text-secondary" />
                <h2 class="text-sm font-semibold text-highlighted">Rule Triggers</h2>
              </div>
            </template>

            <div class="space-y-3">
              <div
                v-for="rule in automation.rules.value"
                :key="rule.id"
                class="rounded-lg border border-default bg-elevated/50 p-3 space-y-2"
              >
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <p class="text-sm font-medium text-highlighted">{{ rule.name }}</p>
                    <p class="text-xs text-muted">{{ rule.description }}</p>
                  </div>
                  <USwitch v-model="rule.enabled" size="sm" />
                </div>

                <div
                  v-if="AUTOMATION_RULE_META[rule.id].configurable"
                  class="flex flex-wrap items-center gap-3 pt-1"
                >
                  <UFormField :label="AUTOMATION_RULE_META[rule.id].thresholdLabel" class="w-36">
                    <UInput
                      v-model.number="rule.threshold"
                      type="number"
                      :step="AUTOMATION_RULE_META[rule.id].thresholdStep"
                      :min="AUTOMATION_RULE_META[rule.id].thresholdMin"
                      :max="AUTOMATION_RULE_META[rule.id].thresholdMax"
                      size="xs"
                    />
                  </UFormField>

                  <UFormField label="Cooldown (s)" class="w-28">
                    <UInput v-model.number="rule.cooldownSec" type="number" min="0" size="xs" />
                  </UFormField>

                  <div class="flex items-center gap-1.5 pt-5">
                    <USwitch v-model="rule.sendWebhook" size="xs" />
                    <span class="text-xs text-muted">Webhook</span>
                  </div>
                </div>
              </div>
            </div>
          </UCard>
        </div>

        <UCard>
          <template #header>
            <div class="flex items-center justify-between">
              <h2 class="text-sm font-semibold text-highlighted">Automation Execution Log</h2>
              <UBadge
                color="neutral"
                variant="subtle"
                size="sm"
                :label="`${automation.logs.value.length} events`"
              />
            </div>
          </template>

          <UTable :data="automation.logs.value" :columns="logColumns">
            <template #severity-cell="{ row }">
              <UBadge
                :color="row.original.severity"
                variant="subtle"
                size="xs"
                :label="row.original.severity"
              />
            </template>

            <template #videoTimestampSec-cell="{ row }">
              <span class="font-mono text-xs">{{
                formatTimestamp(row.original.videoTimestampSec)
              }}</span>
            </template>

            <template #webhookStatus-cell="{ row }">
              <UBadge
                v-if="row.original.webhookStatus"
                :color="
                  row.original.webhookStatus === 'sent'
                    ? 'success'
                    : row.original.webhookStatus === 'failed'
                      ? 'error'
                      : 'neutral'
                "
                variant="subtle"
                size="xs"
                :label="
                  row.original.webhookHttpStatus
                    ? `${row.original.webhookStatus} (${row.original.webhookHttpStatus})`
                    : row.original.webhookStatus
                "
              />
              <span v-else class="text-xs text-muted">pending</span>
            </template>
          </UTable>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>
