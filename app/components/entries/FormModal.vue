<script setup lang="ts">
import { parseDate, type DateValue } from "@internationalized/date";
import type { DailyCustomerEntry } from "#shared/types/counter";
import { isSuccessResponse, type ApiResponse } from "#shared/types/response";
import type { FormSubmitEvent } from "@nuxt/ui";
import { z } from "zod";

const props = defineProps<{
  initialEntry: DailyCustomerEntry | null;
  existingByDate: Map<string, DailyCustomerEntry>;
}>();

const open = defineModel<boolean>("open", { default: false });

const emit = defineEmits<{
  saved: [entry: DailyCustomerEntry];
  reload: [date: string];
}>();

const toast = useToast();

const schema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format.")
    .refine((value) => {
      if (value < "0001-01-01") return false;
      const [y, m, d] = value.split("-").map(Number);
      const parsed = new Date(y!, m! - 1, d!);
      return (
        !Number.isNaN(parsed.getTime()) &&
        parsed.getFullYear() === y &&
        parsed.getMonth() === m! - 1 &&
        parsed.getDate() === d
      );
    }, "Enter a valid calendar date."),
  entries: z.number().int("Enter a whole number.").min(0, "Minimum is 0.").max(2147483647),
});

type EntryFormInput = z.infer<typeof schema>;

const state = reactive<EntryFormInput>({
  date: formatLocalDate(),
  entries: 0,
});

const saving = ref(false);
const conflictMessage = ref("");
const submitError = ref("");

const inputDate = useTemplateRef("inputDate");

const isEditMode = computed(() => Boolean(props.initialEntry));
const matchingExisting = computed(() => props.existingByDate.get(state.date) ?? null);

function toCalendarDate(value: string): DateValue | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  try {
    return parseDate(value);
  } catch {
    return null;
  }
}

const dateModel = computed<DateValue | null | undefined>({
  get: () => toCalendarDate(state.date),
  set: (value) => {
    state.date = value ? value.toString() : "";
  },
});

watch(
  [open, () => props.initialEntry],
  ([isOpen, entry]) => {
    if (!isOpen) return;
    conflictMessage.value = "";
    submitError.value = "";
    if (entry) {
      state.date = entry.date;
      state.entries = entry.entries;
    } else {
      const today = formatLocalDate();
      const existingToday = props.existingByDate.get(today);
      state.date = today;
      state.entries = existingToday ? existingToday.entries : 0;
    }
  },
  { immediate: true },
);

watch(
  () => props.existingByDate,
  (map) => {
    if (!open.value || !conflictMessage.value) return;
    const refreshed = map.get(state.date);
    if (refreshed) {
      state.entries = refreshed.entries;
      conflictMessage.value = "";
    }
  },
);

async function submitEntry(options: { forceOverwrite?: boolean } = {}) {
  const parsed = schema.safeParse({ date: state.date, entries: Number(state.entries) });
  if (!parsed.success) return;

  const { date, entries } = parsed.data;
  const baseline = props.initialEntry?.date === date ? props.initialEntry : matchingExisting.value;
  const expectedUpdatedAt = options.forceOverwrite ? undefined : (baseline?.updatedAt ?? null);

  saving.value = true;
  conflictMessage.value = "";
  submitError.value = "";

  try {
    const body = expectedUpdatedAt === undefined ? { entries } : { entries, expectedUpdatedAt };

    const res = await $fetch<ApiResponse<DailyCustomerEntry>>(
      `/api/customer-entries/${encodeURIComponent(date)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
      },
    );

    if (!isSuccessResponse(res)) {
      submitError.value = res.status.message || "Could not save daily entry.";
      return;
    }

    toast.add({
      title: `Saved ${res.data.date}`,
      description: `${formatNumber(res.data.entries)} customer entries recorded.`,
      color: "success",
      icon: "i-lucide-check",
    });
    open.value = false;
    emit("saved", res.data);
  } catch (err) {
    const apiError = extractApiError(err, "Could not save daily entry.");
    if (apiError.statusCode === 409) {
      conflictMessage.value = apiError.message;
      return;
    }
    submitError.value = apiError.message;
  } finally {
    saving.value = false;
  }
}

async function onSubmit(event: FormSubmitEvent<EntryFormInput>) {
  state.date = event.data.date;
  state.entries = event.data.entries;
  await submitEntry();
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="isEditMode ? `Edit ${state.date}` : 'Log Daily Customer Entries'"
    :ui="{ footer: 'justify-end' }"
  >
    <template #body>
      <UForm id="entry-form" :schema="schema" :state="state" class="space-y-4" @submit="onSubmit">
        <UFormField
          label="Store local date"
          name="date"
          :description="
            isEditMode
              ? 'Date is locked when editing an existing record.'
              : matchingExisting
                ? `Existing record has ${formatNumber(matchingExisting.entries)} entries (updates with concurrency check).`
                : 'Creates a new record for this date.'
          "
        >
          <UInputDate
            ref="inputDate"
            v-model="dateModel"
            locale="en-GB"
            :disabled="isEditMode || saving"
            class="w-full"
          >
            <template #trailing>
              <UPopover :reference="inputDate?.inputsRef[3]?.$el">
                <UButton
                  color="neutral"
                  variant="link"
                  size="sm"
                  icon="i-lucide-calendar"
                  :disabled="isEditMode || saving"
                  class="px-0"
                />

                <template #content="{ close }">
                  <UCalendar
                    :model-value="dateModel ?? undefined"
                    locale="en-GB"
                    class="p-2"
                    @update:model-value="
                      (next) => {
                        dateModel = (next as DateValue | undefined) ?? null;
                        close();
                      }
                    "
                  />
                </template>
              </UPopover>
            </template>
          </UInputDate>
        </UFormField>

        <UFormField
          label="Confirmed customer entries"
          name="entries"
          description="Send 0 for a closed or zero-traffic day."
        >
          <UInputNumber
            v-model="state.entries"
            :min="0"
            :max="2147483647"
            :step="1"
            :disabled="saving"
            class="w-full"
          />
        </UFormField>

        <UAlert
          v-if="conflictMessage"
          color="warning"
          variant="subtle"
          icon="i-lucide-git-compare"
          title="Concurrent modification detected (HTTP 409)"
          :description="conflictMessage"
        >
          <template #actions>
            <UButton
              label="Reload latest"
              color="neutral"
              variant="outline"
              size="xs"
              :disabled="saving"
              @click="emit('reload', state.date)"
            />
            <UButton
              label="Overwrite anyway"
              color="warning"
              variant="solid"
              size="xs"
              :loading="saving"
              @click="submitEntry({ forceOverwrite: true })"
            />
          </template>
        </UAlert>

        <UAlert
          v-else-if="submitError"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :title="submitError"
        />
      </UForm>
    </template>

    <template #footer="{ close }">
      <UButton label="Cancel" color="neutral" variant="ghost" :disabled="saving" @click="close" />
      <UButton type="submit" form="entry-form" label="Save Total" :loading="saving" />
    </template>
  </UModal>
</template>
