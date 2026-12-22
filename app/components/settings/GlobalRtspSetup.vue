<script setup lang="ts">
import {
  rtspChannelSchema,
  rtspConnectionSchema,
  type RtspConnection,
} from "#shared/utils/rtsp-url";
import { MAX_CAMERAS } from "#shared/utils/settings";
import type { FormSubmitEvent } from "@nuxt/ui";
import { z } from "zod";

const props = defineProps<{
  disabled?: boolean;
  availableSlots: number;
  hasSaved: boolean;
  stagedConnection?: RtspConnection;
}>();
const emit = defineEmits<{
  configure: [connection?: RtspConnection, range?: { first: number; last: number }];
}>();

const initialConnection: RtspConnection = {
  address: "",
  port: 554,
  username: "",
  password: "",
  stream: "01",
};
const streams = [
  { label: "Main (01)", value: "01", description: "Higher video quality, more bandwidth" },
  { label: "Sub (02)", value: "02", description: "Lower video quality, less bandwidth" },
];
const schema = z.object({
  connection: rtspConnectionSchema.optional(),
  range: z
    .object({ first: rtspChannelSchema, last: rtspChannelSchema })
    .refine(({ first, last }) => last >= first, {
      path: ["last"],
      message: "The last channel must be at least the first channel.",
    })
    .refine(({ first, last }) => last - first + 1 <= props.availableSlots, {
      path: ["last"],
      error: () => `You can add up to ${props.availableSlots} cameras.`,
    })
    .optional(),
});
const state = reactive<z.input<typeof schema>>({});
const open = defineModel<boolean>("open", { required: true });
const formId = useId();

watch(open, (value) => {
  state.connection =
    value && (!props.hasSaved || props.stagedConnection)
      ? { ...(props.stagedConnection ?? initialConnection) }
      : undefined;
  state.range =
    value && props.availableSlots === MAX_CAMERAS ? { first: 1, last: MAX_CAMERAS } : undefined;
});

function applySettings({ data }: FormSubmitEvent<z.output<typeof schema>>) {
  emit("configure", data.connection, data.range);
  open.value = false;
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Global RTSP Setup"
    :description="
      hasSaved
        ? 'Use the saved connection or enter new global defaults.'
        : 'Enter the IP and credentials for your camera or recorder.'
    "
    :ui="{ footer: 'justify-end' }"
  >
    <UButton
      type="button"
      label="Global RTSP Setup"
      variant="outline"
      size="sm"
      :disabled="disabled"
    />

    <template #body>
      <UForm
        :id="formId"
        :schema="schema"
        :state="state"
        :disabled="disabled"
        class="grid gap-4 sm:grid-cols-2"
        novalidate
        @submit="applySettings"
      >
        <UCheckbox
          v-if="hasSaved"
          :model-value="Boolean(state.connection)"
          label="Replace saved connection"
          color="neutral"
          variant="card"
          indicator="end"
          class="sm:col-span-2"
          @update:model-value="
            state.connection =
              $event === true ? { ...(stagedConnection ?? initialConnection) } : undefined
          "
        />
        <template v-if="state.connection">
          <UFormField name="connection.address" label="Device IP" required>
            <UInput v-model="state.connection.address" placeholder="192.168.1.100" class="w-full" />
          </UFormField>
          <UFormField name="connection.port" label="RTSP port" required>
            <UInput
              v-model="state.connection.port"
              type="number"
              min="1"
              max="65535"
              class="w-full"
            />
          </UFormField>
          <UFormField name="connection.username" label="Username" required>
            <UInput v-model="state.connection.username" autocomplete="off" class="w-full" />
          </UFormField>
          <UFormField name="connection.password" label="Password" required>
            <UInput
              v-model="state.connection.password"
              type="password"
              autocomplete="new-password"
              class="w-full"
            />
          </UFormField>
          <UFormField name="connection.stream" label="Stream" required>
            <USelect
              v-model="state.connection.stream"
              :items="streams"
              class="w-full"
              :ui="{ itemDescription: 'text-xs whitespace-normal' }"
            />
          </UFormField>
        </template>
        <UCheckbox
          v-if="availableSlots"
          :model-value="Boolean(state.range)"
          label="Generate cameras"
          color="neutral"
          class="sm:col-span-2"
          @update:model-value="
            state.range = $event === true ? { first: 1, last: availableSlots } : undefined
          "
        />
        <template v-if="state.range">
          <UFormField name="range.first" label="First channel" required>
            <UInput v-model="state.range.first" type="number" min="1" class="w-full" />
          </UFormField>
          <UFormField name="range.last" label="Last channel" required>
            <UInput v-model="state.range.last" type="number" min="1" class="w-full" />
          </UFormField>
        </template>
      </UForm>
    </template>

    <template #footer="{ close }">
      <UButton type="button" label="Cancel" color="neutral" variant="ghost" @click="close" />
      <UButton
        type="submit"
        :form="formId"
        :label="state.range ? 'Generate Cameras' : 'Apply Defaults'"
        :disabled="disabled || (!state.connection && !state.range && !stagedConnection)"
      />
    </template>
  </UModal>
</template>
