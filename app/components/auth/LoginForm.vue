<script setup lang="ts">
import type { FormSubmitEvent } from "@nuxt/ui";
import { z } from "zod";

const signIn = useSignIn("email");
const toast = useToast();

const schema = z.object({
  email: z.email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password.").max(128),
});

type SignInInput = z.infer<typeof schema>;

const state = reactive<SignInInput>({ email: "", password: "" });
const showPassword = ref(false);
const loading = ref(false);

async function onSubmit(event: FormSubmitEvent<SignInInput>) {
  loading.value = true;
  try {
    const { data } = event;
    await signIn.execute({
      email: data.email,
      password: data.password,
    });
    if (signIn.error.value) {
      toast.add({
        title: "Sign in failed",
        description: signIn.error.value.message ?? "Invalid email or password.",
        color: "error",
        icon: "i-lucide-alert-triangle",
      });
    }
  } catch (err) {
    toast.add({
      title: "Sign in failed",
      description: extractApiError(err, "Could not sign in.").message,
      color: "error",
      icon: "i-lucide-alert-triangle",
    });
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <UCard :ui="{ body: 'space-y-5' }">
    <div class="space-y-1">
      <h2 class="text-xl font-semibold text-highlighted">Welcome back</h2>
      <p class="text-sm text-muted">
        Sign in to monitor cameras, analyze frames, and log daily entries.
      </p>
    </div>

    <UForm :state="state" :schema="schema" class="space-y-4" @submit="onSubmit">
      <UFormField label="Email" name="email">
        <UInput
          v-model="state.email"
          type="email"
          autocomplete="email"
          placeholder="operator@example.com"
          class="w-full"
          :disabled="loading"
        />
      </UFormField>

      <UFormField label="Password" name="password">
        <UInput
          v-model="state.password"
          :type="showPassword ? 'text' : 'password'"
          autocomplete="current-password"
          placeholder="Enter your password"
          class="w-full"
          :disabled="loading"
        >
          <template #trailing>
            <button
              type="button"
              class="text-muted hover:text-default"
              @click="showPassword = !showPassword"
            >
              <UIcon :name="showPassword ? 'i-lucide-eye-off' : 'i-lucide-eye'" class="size-4" />
            </button>
          </template>
        </UInput>
      </UFormField>

      <UButton type="submit" label="Sign in" color="primary" block :loading="loading" />
    </UForm>

    <p class="text-center text-xs text-muted">
      New accounts require administrator role assignment in PostgreSQL before accessing camera
      feeds.
    </p>
  </UCard>
</template>
