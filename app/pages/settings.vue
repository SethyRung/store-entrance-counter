<script setup lang="ts">
import type { FormErrorEvent, TabsItem } from "@nuxt/ui";
import { z } from "zod";
import type { FrameArea } from "#shared/types/frame-shape";
import type { TableDiaryConfig, TableZone } from "#shared/types/tables";
import { frameAreaSchema } from "#shared/utils/frame-shape";
import type { CameraFormRow } from "~/components/settings/CamerasCard.vue";

useHead({ title: "Settings — Store Monitor", meta: [{ name: "robots", content: "noindex" }] });

const toast = useToast();
const { user } = useUserSession();
const { forbidden, fetchStatus } = useCctvStatus();

const isAdmin = computed(() => isAdminUser(user.value) && !forbidden.value);

const SETTINGS_SECTIONS = [
  { label: "Cameras", value: "cameras", slot: "cameras" as const, icon: "i-lucide-cctv" },
  { label: "Store", value: "store", slot: "store" as const, icon: "i-lucide-store" },
  {
    label: "Monitoring",
    value: "monitoring",
    slot: "monitoring" as const,
    icon: "i-lucide-activity",
  },
  { label: "Gemini", value: "gemini", slot: "gemini" as const, icon: "i-lucide-sparkles" },
] satisfies TabsItem[];

const { tab } = useRoute().query;
const activeSection = ref(
  SETTINGS_SECTIONS.find((section) => section.value === tab)?.value ?? "cameras",
);
const selectedCameraKey = ref("");
const advancedOpen = ref(false);

interface SettingsFormState {
  geminiApiKey: string;
  clearGeminiApiKey: boolean;
  globalRtsp?: RtspConnection;
  counting: CountingConfigSummary;
  tableDiary: TableDiaryConfig;
  cameras: CameraFormRow[];
}

const formState = reactive<SettingsFormState>({
  geminiApiKey: "",
  clearGeminiApiKey: false,
  counting: { ...DEFAULT_COUNTING_CONFIG },
  tableDiary: { ...DEFAULT_TABLE_DIARY_CONFIG },
  cameras: [],
});

const connectedCameras = computed(() =>
  formState.cameras.filter(
    (cam) =>
      cam.hasUrl ||
      cam.useGlobalChannel !== undefined ||
      rtspUrlSchema.safeParse(cam.rtspUrl).success,
  ),
);
const countingCameras = computed(() => connectedCameras.value.filter((cam) => cam.doorGeometry));
const tableCameras = computed(() => connectedCameras.value.filter((cam) => cam.tableZones.length));

const orderCameras = computed(() => connectedCameras.value.filter((cam) => cam.counterArea));

const serverSettings = ref<AdminSettingsResponse | null>(null);
const loading = ref(false);
const saving = ref(false);
const loadError = ref("");
const saveError = ref("");
const isConflict = ref(false);
const baseline = ref("");

const calibrationOpen = ref(false);
const calibratingIndex = ref<number | null>(null);
const calibratingCamera = computed(() =>
  calibratingIndex.value === null ? null : (formState.cameras[calibratingIndex.value] ?? null),
);

const tableSetupOpen = ref(false);
const tableSetupIndex = ref<number | null>(null);
const tableSetupCamera = computed(() =>
  tableSetupIndex.value === null ? null : (formState.cameras[tableSetupIndex.value] ?? null),
);
const otherTableZones = computed(() =>
  formState.cameras.flatMap((cam) => (cam === tableSetupCamera.value ? [] : cam.tableZones)),
);

const counterSetupOpen = ref(false);
const counterSetupIndex = ref<number | null>(null);
const counterSetupCamera = computed(() =>
  counterSetupIndex.value === null ? null : (formState.cameras[counterSetupIndex.value] ?? null),
);

function snapshotState() {
  return JSON.stringify({
    geminiApiKey: formState.geminiApiKey.trim(),
    clearGeminiApiKey: formState.clearGeminiApiKey,
    globalRtsp: formState.globalRtsp,
    counting: formState.counting,
    tableDiary: formState.tableDiary,
    cameras: formState.cameras.map((cam) => ({
      id: cam.id.trim(),
      label: cam.label.trim(),
      rtspUrl: cam.rtspUrl.trim(),
      useGlobalChannel: cam.useGlobalChannel,
      persisted: cam.persisted,
      viewSide: cam.viewSide,
      doorNotes: cam.doorNotes.trim(),
      doorGeometry: cam.doorGeometry,
      referenceImage: cam.referenceImage,
      clearReferenceImage: cam.clearReferenceImage,
      tableZones: cam.tableZones,
      tableReferenceImage: cam.tableReferenceImage,
      counterArea: cam.counterArea,
      counterReferenceImage: cam.counterReferenceImage,
    })),
  });
}

function applyResponse(data: AdminSettingsResponse) {
  serverSettings.value = data;
  formState.geminiApiKey = "";
  formState.clearGeminiApiKey = false;
  formState.globalRtsp = undefined;
  formState.counting = { ...data.counting };
  formState.tableDiary = { ...data.tableDiary };
  formState.cameras = data.cameras.map((cam) => ({
    key: cam.id,
    id: cam.id,
    label: cam.label,
    rtspUrl: "",
    globalChannel: cam.globalChannel,
    persisted: true,
    hasUrl: cam.hasUrl,
    viewSide: cam.viewSide,
    doorNotes: cam.doorNotes,
    doorGeometry: cam.doorGeometry,
    referenceImage: cam.referenceImage,
    hasReferenceImage: cam.hasReferenceImage,
    clearReferenceImage: false,
    tableZones: cam.tableZones,
    tableReferenceImage: cam.tableReferenceImage,
    counterArea: cam.counterArea,
    counterReferenceImage: cam.counterReferenceImage,
  }));
  saveError.value = "";
  isConflict.value = false;
  baseline.value = snapshotState();
}

const dirty = computed(() => Boolean(serverSettings.value) && snapshotState() !== baseline.value);

const formSchema = computed(() =>
  z
    .object({
      geminiApiKey: z.string().trim(),
      clearGeminiApiKey: z.boolean(),
      globalRtsp: rtspConnectionSchema.optional(),
      counting: countingConfigSchema,
      tableDiary: tableDiaryConfigSchema,
      cameras: z
        .array(
          z.object({
            key: z.string(),
            id: z.string(),
            label: cameraLabelSchema,
            rtspUrl: z.string().trim(),
            useGlobalChannel: rtspChannelSchema.optional(),
            persisted: z.boolean(),
            hasUrl: z.boolean(),
            viewSide: cameraViewSideSchema,
            doorNotes: z.string().trim().max(300, "Use 300 characters or fewer."),
            doorGeometry: doorwayGeometrySchema.nullable(),
            referenceImage: referenceImageSchema,
            hasReferenceImage: z.boolean(),
            clearReferenceImage: z.boolean(),
            tableZones: tableZonesSchema,
            tableReferenceImage: referenceImageSchema,
            counterArea: frameAreaSchema.nullable(),
            counterReferenceImage: referenceImageSchema,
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
        } else if (cam.useGlobalChannel === undefined && (!cam.persisted || !cam.hasUrl)) {
          ctx.addIssue({
            code: "custom",
            path: ["cameras", index, "rtspUrl"],
            message: "Enter an RTSP URL for this camera.",
          });
        }
      });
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

function openCalibration(index: number) {
  calibratingIndex.value = index;
  calibrationOpen.value = true;
}

function handleCalibrationApplied(payload: {
  doorGeometry: DoorwayGeometry;
  referenceImage: string;
}) {
  const cam = calibratingCamera.value;
  if (!cam) return;
  cam.doorGeometry = payload.doorGeometry;
  cam.referenceImage = payload.referenceImage;
  cam.hasReferenceImage = true;
  cam.clearReferenceImage = false;
}

function openTableSetup(index: number) {
  tableSetupIndex.value = index;
  tableSetupOpen.value = true;
}

function handleTablesApplied(payload: { tableZones: TableZone[]; tableReferenceImage: string }) {
  if (tableSetupCamera.value) Object.assign(tableSetupCamera.value, payload);
}

function openCounterSetup(index: number) {
  counterSetupIndex.value = index;
  counterSetupOpen.value = true;
}

function handleCounterApplied(payload: { counterArea: FrameArea; counterReferenceImage: string }) {
  if (counterSetupCamera.value) Object.assign(counterSetupCamera.value, payload);
}

async function saveSettings() {
  if (!serverSettings.value || !serverSettings.value.encryptionReady || saving.value) return;
  saving.value = true;
  saveError.value = "";
  isConflict.value = false;

  try {
    const payload = {
      version: serverSettings.value.version,
      ...(formState.geminiApiKey.trim() ? { geminiApiKey: formState.geminiApiKey.trim() } : {}),
      ...(formState.clearGeminiApiKey ? { clearGeminiApiKey: true } : {}),
      globalRtsp: formState.globalRtsp,
      counting: {
        ...formState.counting,
        storeTimezone: formState.counting.storeTimezone.trim(),
      },
      tableDiary: formState.tableDiary,
      cameras: formState.cameras.map((cam) => ({
        ...(cam.id.trim() ? { id: cam.id.trim() } : {}),
        label: cam.label.trim(),
        ...(cam.rtspUrl.trim() ? { rtspUrl: cam.rtspUrl.trim() } : {}),
        useGlobalChannel: cam.useGlobalChannel,
        viewSide: cam.viewSide,
        doorNotes: cam.doorNotes.trim(),
        doorGeometry: cam.doorGeometry,
        tableZones: cam.tableZones,
        tableReferenceImage: cam.tableReferenceImage,
        counterArea: cam.counterArea,
        counterReferenceImage: cam.counterReferenceImage,
        ...(cam.clearReferenceImage
          ? { clearReferenceImage: true }
          : cam.referenceImage
            ? { referenceImage: cam.referenceImage }
            : {}),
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

    // A new camera's key changes once it has a saved ID.
    const selectedIndex = formState.cameras.findIndex((cam) => cam.key === selectedCameraKey.value);
    applyResponse(res.data);
    selectedCameraKey.value = formState.cameras[selectedIndex]?.key ?? "";
    await fetchStatus();
    toast.add({
      title: "Settings saved",
      description: "The cameras are using the new settings.",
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
  const name = first.name ?? "";
  if (name.startsWith("gemini")) {
    activeSection.value = "gemini";
  } else if (/^counting\.store/.test(name)) {
    activeSection.value = "store";
  } else if (/^(counting|tableDiary)/.test(name)) {
    activeSection.value = "monitoring";
    if (!/\.(clipDurationSec|checkIntervalSec)$/.test(name)) advancedOpen.value = true;
  } else {
    activeSection.value = "cameras";
    selectedCameraKey.value = formState.cameras[Number(name.split(".")[1])]?.key ?? "";
  }
  // The new tab only becomes focusable once it has been painted.
  await new Promise(requestAnimationFrame);
  // A camera that was not on screen had no input to give the error an ID.
  const input = first.id ? document.getElementById(first.id) : document.getElementsByName(name)[0];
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
            <CctvSessionToggle />

            <UButton
              icon="i-lucide-refresh-cw"
              aria-label="Reload settings"
              color="neutral"
              variant="ghost"
              :loading="loading"
              :disabled="saving"
              @click="reloadSettings"
            />
          </template>

          <UColorModeButton />
        </template>
      </UDashboardNavbar>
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
              variant="link"
              :ui="{
                list: 'hidden sm:flex',
                content: 'pt-6',
              }"
            >
              <template v-if="serverSettings.updatedAt" #list-trailing>
                <span class="ms-auto self-center text-xs text-muted">
                  Saved {{ formatRelativeTime(serverSettings.updatedAt) }}
                </span>
              </template>

              <template #cameras>
                <SettingsCamerasCard
                  v-model="formState.cameras"
                  v-model:selected-key="selectedCameraKey"
                  v-model:global-rtsp="formState.globalRtsp"
                  :has-global-rtsp="serverSettings.hasGlobalRtsp"
                  :disabled="saving"
                  @calibrate="openCalibration"
                  @set-up-tables="openTableSetup"
                  @set-up-counter="openCounterSetup"
                />
              </template>

              <template #store>
                <SettingsStoreCard v-model="formState.counting" :disabled="saving" />
              </template>

              <template #monitoring>
                <SettingsMonitoringCard
                  v-model:counting="formState.counting"
                  v-model:table-diary="formState.tableDiary"
                  v-model:advanced-open="advancedOpen"
                  :disabled="saving"
                />
              </template>

              <template #gemini>
                <SettingsGeminiCard
                  v-model:gemini-api-key="formState.geminiApiKey"
                  v-model:clear-gemini-api-key="formState.clearGeminiApiKey"
                  :has-gemini-api-key="serverSettings.hasGeminiApiKey"
                  :disabled="saving"
                />
                <SettingsUsageCard
                  :counting="formState.counting"
                  :table-diary="formState.tableDiary"
                  :cameras="countingCameras"
                  :table-cameras="tableCameras"
                  :order-cameras="orderCameras"
                  class="mt-6"
                />
              </template>
            </UTabs>
          </UForm>

          <SettingsDoorwayCalibrationModal
            v-model:open="calibrationOpen"
            :camera-id="calibratingCamera?.id ?? ''"
            :camera-label="calibratingCamera?.label ?? ''"
            :persisted="Boolean(calibratingCamera?.persisted)"
            :initial-geometry="calibratingCamera?.doorGeometry ?? null"
            :initial-reference-image="calibratingCamera?.referenceImage ?? null"
            @apply="handleCalibrationApplied"
          />

          <SettingsTableZonesModal
            v-model:open="tableSetupOpen"
            :camera-id="tableSetupCamera?.id ?? ''"
            :camera-label="tableSetupCamera?.label ?? ''"
            :persisted="Boolean(tableSetupCamera?.persisted)"
            :initial-zones="tableSetupCamera?.tableZones ?? []"
            :initial-reference-image="tableSetupCamera?.tableReferenceImage ?? null"
            :other-zones="otherTableZones"
            @apply="handleTablesApplied"
          />

          <SettingsCounterAreaModal
            v-model:open="counterSetupOpen"
            :camera-id="counterSetupCamera?.id ?? ''"
            :camera-label="counterSetupCamera?.label ?? ''"
            :persisted="Boolean(counterSetupCamera?.persisted)"
            :initial-area="counterSetupCamera?.counterArea ?? null"
            :initial-reference-image="counterSetupCamera?.counterReferenceImage ?? null"
            @apply="handleCounterApplied"
          />
        </template>
      </div>
    </template>

    <template #footer>
      <div
        v-if="isAdmin && serverSettings && !loadError && (dirty || saveError)"
        class="shrink-0 border-t border-default bg-default px-4 py-3 sm:px-6"
      >
        <div class="mx-auto w-full max-w-5xl space-y-3 sm:px-6">
          <UAlert
            v-if="saveError"
            :color="isConflict ? 'warning' : 'error'"
            variant="subtle"
            :icon="isConflict ? 'i-lucide-git-compare' : 'i-lucide-circle-alert'"
            :title="isConflict ? 'Settings conflict' : 'Settings not saved'"
            :description="saveError"
          />
          <div class="flex items-center justify-between gap-3">
            <p class="text-sm font-medium text-highlighted">Unsaved changes</p>
            <div class="flex items-center gap-2">
              <UButton
                :label="isConflict ? 'Reload latest' : 'Discard'"
                color="neutral"
                variant="ghost"
                :disabled="saving"
                @click="reloadSettings"
              />
              <UButton
                type="submit"
                form="settings-form"
                label="Save Settings"
                :loading="saving"
                :disabled="!serverSettings.encryptionReady || !dirty"
              />
            </div>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
