<script setup lang="ts">
import type { ApiResponse } from "#shared/types/response";
import { isSuccessResponse } from "#shared/types/response";
import {
  cameraLabelSchema,
  geminiModeSchema,
  MAX_CAMERAS,
  rtspUrlSchema,
  type AdminSettingsResponse,
} from "#shared/utils/settings";
import type { FormErrorEvent, TabsItem } from "@nuxt/ui";
import { z } from "zod";
import type { CameraFormRow } from "~/components/settings/CamerasCard.vue";

useHead({ title: "Settings — Entrance Counter", meta: [{ name: "robots", content: "noindex" }] });

const toast = useToast();
const { user } = useUserSession();
const { forbidden, fetchStatus } = useCctvStatus();

const isAdmin = computed(() => isAdminUser(user.value) && !forbidden.value);

const SETTINGS_SECTIONS = [
  { label: "Cameras", value: "cameras", slot: "cameras" as const, icon: "i-lucide-cctv" },
  { label: "Counting & AI", value: "counting", slot: "counting" as const, icon: "i-lucide-cpu" },
] satisfies TabsItem[];

const activeSection = ref("cameras");

interface SettingsFormState {
  geminiMode: "mock" | "live";
  geminiApiKey: string;
  clearGeminiApiKey: boolean;
  cameras: CameraFormRow[];
}

const formState = reactive<SettingsFormState>({
  geminiMode: "mock",
  geminiApiKey: "",
  clearGeminiApiKey: false,
  cameras: [],
});

const serverSettings = ref<AdminSettingsResponse | null>(null);
const loading = ref(false);
const saving = ref(false);
const loadError = ref("");
const saveError = ref("");
const isConflict = ref(false);
const baseline = ref("");

function snapshotState() {
  return JSON.stringify({
    geminiMode: formState.geminiMode,
    geminiApiKey: formState.geminiApiKey.trim(),
    clearGeminiApiKey: formState.clearGeminiApiKey,
    cameras: formState.cameras.map((cam) => ({
      id: cam.id.trim(),
      label: cam.label.trim(),
      rtspUrl: cam.rtspUrl.trim(),
      persisted: cam.persisted,
    })),
  });
}

function applyResponse(data: AdminSettingsResponse) {
  serverSettings.value = data;
  formState.geminiMode = data.geminiMode;
  formState.geminiApiKey = "";
  formState.clearGeminiApiKey = false;
  formState.cameras = data.cameras.map((cam) => ({
    key: cam.id,
    id: cam.id,
    label: cam.label,
    rtspUrl: "",
    persisted: true,
    hasUrl: cam.hasUrl,
  }));
  saveError.value = "";
  isConflict.value = false;
  baseline.value = snapshotState();
}

const dirty = computed(() => Boolean(serverSettings.value) && snapshotState() !== baseline.value);

const formSchema = computed(() =>
  z
    .object({
      geminiMode: geminiModeSchema,
      geminiApiKey: z.string().trim(),
      clearGeminiApiKey: z.boolean(),
      cameras: z
        .array(
          z.object({
            key: z.string(),
            id: z.string(),
            label: cameraLabelSchema,
            rtspUrl: z.string().trim(),
            persisted: z.boolean(),
            hasUrl: z.boolean(),
          }),
        )
        .max(MAX_CAMERAS),
    })
    .superRefine((input, ctx) => {
      input.cameras.forEach((cam, index) => {
        if (cam.rtspUrl) {
          const checked = rtspUrlSchema.safeParse(cam.rtspUrl);
          if (!checked.success) {
            ctx.addIssue({
              code: "custom",
              path: ["cameras", index, "rtspUrl"],
              message: checked.error.issues[0]?.message ?? "Enter a valid rtsp:// or rtsps:// URL.",
            });
          }
        } else if (!cam.persisted || !cam.hasUrl) {
          ctx.addIssue({
            code: "custom",
            path: ["cameras", index, "rtspUrl"],
            message: "Enter an RTSP URL for this camera.",
          });
        }
      });

      const hasExistingKey = Boolean(serverSettings.value?.hasGeminiApiKey);
      const effectiveKey =
        Boolean(input.geminiApiKey) || (hasExistingKey && !input.clearGeminiApiKey);
      if (input.geminiMode === "live" && !effectiveKey) {
        ctx.addIssue({
          code: "custom",
          path: ["geminiApiKey"],
          message: "Enter a Gemini API key to use Live mode.",
        });
      }
    }),
);

async function loadSettings() {
  if (!isAdmin.value) return;
  loading.value = true;
  loadError.value = "";
  try {
    const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
    const res = await $fetch<ApiResponse<AdminSettingsResponse>>("/api/settings", { headers });
    if (!isSuccessResponse(res)) {
      loadError.value = res.status.message || "Unable to load settings.";
      return;
    }
    applyResponse(res.data);
  } catch (err) {
    const parsed = extractApiError(err, "Unable to load settings.");
    if (parsed.statusCode === 403) forbidden.value = true;
    loadError.value = parsed.message;
  } finally {
    loading.value = false;
  }
}

await loadSettings();

async function reloadSettings() {
  if (dirty.value && !window.confirm("Discard unsaved settings and reload?")) return;
  await loadSettings();
}

async function saveSettings() {
  if (!serverSettings.value || !serverSettings.value.encryptionReady || saving.value) return;
  saving.value = true;
  saveError.value = "";
  isConflict.value = false;

  try {
    const payload = {
      version: serverSettings.value.version,
      geminiMode: formState.geminiMode,
      ...(formState.geminiApiKey.trim() ? { geminiApiKey: formState.geminiApiKey.trim() } : {}),
      ...(formState.clearGeminiApiKey ? { clearGeminiApiKey: true } : {}),
      cameras: formState.cameras.map((cam) => ({
        ...(cam.id.trim() ? { id: cam.id.trim() } : {}),
        label: cam.label.trim(),
        ...(cam.rtspUrl.trim() ? { rtspUrl: cam.rtspUrl.trim() } : {}),
      })),
    };

    const res = await $fetch<ApiResponse<AdminSettingsResponse>>("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: payload,
    });
    if (!isSuccessResponse(res)) {
      saveError.value = res.status.message || "Unable to save settings.";
      return;
    }

    applyResponse(res.data);
    await fetchStatus();
    toast.add({
      title: "Settings saved",
      description: `Revision ${res.data.version} applied to CCTV worker and image counter.`,
      color: "success",
      icon: "i-lucide-check",
    });
  } catch (err) {
    const parsed = extractApiError(err, "Unable to save settings.");
    if (parsed.statusCode === 403) forbidden.value = true;
    isConflict.value = parsed.statusCode === 409;
    saveError.value = parsed.message;
  } finally {
    saving.value = false;
  }
}

async function onFormError(event: FormErrorEvent) {
  const first = event.errors[0];
  if (!first) return;
  saveError.value = first.message;
  if (first.name?.startsWith("gemini")) {
    activeSection.value = "counting";
  } else {
    activeSection.value = "cameras";
  }
  await nextTick();
  const input = first.id ? document.getElementById(first.id) : null;
  input?.focus({ preventScroll: true });
  input?.scrollIntoView({ block: "center" });
}

onBeforeRouteLeave(() => !dirty.value || window.confirm("Leave with unsaved settings?"));
</script>

<template>
  <UDashboardPanel id="settings">
    <template #header>
      <UDashboardNavbar title="Settings">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #right>
          <template v-if="isAdmin">
            <UButton
              icon="i-lucide-refresh-cw"
              label="Reload"
              color="neutral"
              variant="outline"
              size="sm"
              :loading="loading"
              :disabled="saving"
              @click="reloadSettings"
            />
            <UButton
              type="submit"
              form="settings-form"
              icon="i-lucide-save"
              label="Save Settings"
              color="primary"
              size="sm"
              :loading="saving"
              :disabled="!serverSettings?.encryptionReady || !dirty || !!loadError"
            />
          </template>

          <UColorModeButton />
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar v-if="isAdmin && serverSettings">
        <template #left>
          <div class="flex flex-wrap items-center gap-2 text-xs text-muted">
            <UBadge
              :color="dirty ? 'warning' : 'neutral'"
              variant="subtle"
              size="sm"
              :label="dirty ? 'Unsaved changes' : `Revision ${serverSettings.version}`"
            />
            <span v-if="serverSettings.updatedAt">
              Updated {{ formatRelativeTime(serverSettings.updatedAt) }}
            </span>
            <span v-else>Not configured yet</span>
          </div>
        </template>

        <template #right>
          <UBadge
            :color="serverSettings.encryptionReady ? 'success' : 'warning'"
            variant="subtle"
            size="sm"
            :label="
              serverSettings.encryptionReady ? 'Encryption ready' : 'NUXT_APP_SECRET required'
            "
          />
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
        <AdminAccessGate v-if="!isAdmin" />

        <template v-else>
          <UAlert
            v-if="loadError"
            color="error"
            variant="subtle"
            icon="i-lucide-circle-alert"
            title="Unable to load settings"
            :description="loadError"
          />

          <UAlert
            v-else-if="serverSettings && !serverSettings.encryptionReady"
            color="warning"
            variant="subtle"
            icon="i-lucide-key-round"
            title="Encryption key required"
            description="Set a persistent NUXT_APP_SECRET of at least 32 characters on the server before saving RTSP URLs or a Gemini API key."
          />

          <UAlert
            v-if="saveError"
            :color="isConflict ? 'warning' : 'error'"
            variant="subtle"
            :icon="isConflict ? 'i-lucide-git-compare' : 'i-lucide-circle-alert'"
            :title="isConflict ? 'Settings conflict' : 'Settings not saved'"
            :description="saveError"
          >
            <template v-if="isConflict" #actions>
              <UButton
                label="Reload latest"
                color="neutral"
                variant="outline"
                size="xs"
                @click="loadSettings"
              />
            </template>
          </UAlert>

          <UForm
            v-if="serverSettings && !loadError"
            id="settings-form"
            :schema="formSchema"
            :state="formState"
            :disabled="saving"
            @submit="saveSettings"
            @error="onFormError"
          >
            <USelect
              v-model="activeSection"
              :items="SETTINGS_SECTIONS"
              class="mb-4 w-full sm:hidden"
            />

            <UTabs
              v-model="activeSection"
              :items="SETTINGS_SECTIONS"
              :unmount-on-hide="false"
              color="primary"
              :ui="{
                list: 'hidden sm:inline-flex',
                content: 'pt-4',
              }"
            >
              <template #cameras>
                <SettingsCamerasCard v-model="formState.cameras" :disabled="saving" />
              </template>

              <template #counting>
                <SettingsCountingCard
                  v-model:gemini-mode="formState.geminiMode"
                  v-model:gemini-api-key="formState.geminiApiKey"
                  v-model:clear-gemini-api-key="formState.clearGeminiApiKey"
                  :has-gemini-api-key="serverSettings.hasGeminiApiKey"
                  :disabled="saving"
                />
              </template>
            </UTabs>
          </UForm>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
