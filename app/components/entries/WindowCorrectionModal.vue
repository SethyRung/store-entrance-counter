<script setup lang="ts">
import type { FormSubmitEvent } from "@nuxt/ui";
import type { CountingWindowRecord } from "#shared/types/counter";

const props = defineProps<{ window: CountingWindowRecord }>();
const emit = defineEmits<{ close: []; saved: [] }>();

type CorrectionInput = Omit<CountingWindowCorrection, "reviewedAt" | "reviewedBy">;

const formId = useId();
const toast = useToast();
const state = reactive<Partial<CorrectionInput>>({
  entries: props.window.entryCount ?? undefined,
  reason: "",
  alreadyIncluded: false,
});
const saving = ref(false);
const error = ref("");
const needsWalkOuts = computed(() => requiresWalkOutCorrection(props.window));
const schema = countingWindowCorrectionSchema.refine(
  (input) => !needsWalkOuts.value || input.exits !== undefined,
  { path: ["exits"], message: "Enter the confirmed walk-out count." },
);

async function save(event: FormSubmitEvent<CorrectionInput>) {
  if (saving.value) return;
  saving.value = true;
  error.value = "";
  try {
    const response = await $fetch<ApiResponse<CountingWindowCorrection>>(
      `/api/counting-windows/${encodeURIComponent(props.window.id)}/correction`,
      { method: "PUT", body: event.data },
    );
    if (!isSuccessResponse(response)) {
      error.value = response.status.message || "Could not save the correction.";
      return;
    }
    toast.add({ title: "Window correction saved", color: "success", icon: "i-lucide-check" });
    emit("saved");
  } catch (err) {
    error.value = extractApiError(err, "Could not save the correction.").message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <UModal
    :open="true"
    :dismissible="!saving"
    :close="!saving"
    title="Review counting window"
    :description="`${window.storeDate} · ${formatClockTime(window.windowStart)} – ${formatClockTime(window.windowEnd)}`"
    :ui="{ footer: 'justify-end' }"
    @update:open="!$event && emit('close')"
  >
    <template #body>
      <UForm :id="formId" :schema="schema" :state="state" class="space-y-4" @submit="save">
        <UFormField
          v-if="window.entryCount === null"
          name="entries"
          label="Confirmed walk-ins"
          required
        >
          <UInputNumber
            v-model="state.entries"
            :min="0"
            :step="1"
            :disabled="saving"
            class="w-full"
          />
        </UFormField>
        <UFormField
          v-if="window.exitCount === null"
          name="exits"
          label="Confirmed walk-outs"
          :required="needsWalkOuts"
          :help="needsWalkOuts ? undefined : 'Leave blank if the walk-outs are unknown.'"
        >
          <UInputNumber
            :model-value="state.exits"
            :min="0"
            :step="1"
            :disabled="saving"
            class="w-full"
            @update:model-value="state.exits = $event ?? undefined"
          />
        </UFormField>
        <UFormField name="reason" label="Reason for correction" required>
          <UTextarea
            v-model="state.reason"
            :maxlength="500"
            :rows="3"
            :disabled="saving"
            class="w-full"
          />
        </UFormField>
        <UCheckbox
          v-if="window.entryCount === null"
          v-model="state.alreadyIncluded"
          label="Already included in the daily total"
          description="Select this if a previous daily total edit already counted these walk-ins."
          :disabled="saving"
        />
        <UAlert v-if="error" color="error" variant="subtle" :title="error" />
      </UForm>
    </template>
    <template #footer>
      <UButton
        label="Cancel"
        color="neutral"
        variant="ghost"
        :disabled="saving"
        @click="emit('close')"
      />
      <UButton type="submit" :form="formId" label="Save correction" :loading="saving" />
    </template>
  </UModal>
</template>
