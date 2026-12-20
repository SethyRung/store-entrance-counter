<script setup lang="ts">
import type { FormSubmitEvent } from "@nuxt/ui";
import { z } from "zod";

definePageMeta({ layout: false });

const signingUp = ref(false);
const loading = ref(false);
const error = ref("");
const notice = ref("");
const state = reactive({ name: "", email: "", password: "", confirmPassword: "" });
const signIn = useSignIn("email");
const signUp = useSignUp("email");

const schema = computed(() => {
  const credentials = z.object({
    email: z.email("Enter a valid email address."),
    password: z.string().min(1, "Enter your password.").max(128),
  });
  return signingUp.value
    ? credentials
        .extend({
          name: z.string().trim().min(1, "Enter your name.").max(100),
          password: z.string().min(8, "Use at least eight characters.").max(128),
          confirmPassword: z.string(),
        })
        .refine(({ password, confirmPassword }) => password === confirmPassword, {
          path: ["confirmPassword"],
          message: "Passwords must match.",
        })
    : credentials;
});

function changeMode() {
  signingUp.value = !signingUp.value;
  error.value = "";
  notice.value = "";
  state.password = "";
  state.confirmPassword = "";
}

async function submit({
  data,
}: FormSubmitEvent<{ email: string; password: string; name?: string }>) {
  error.value = "";
  notice.value = "";
  loading.value = true;
  try {
    const { email, password, name } = data;
    if (signingUp.value) {
      await signUp.execute({ name: name ?? state.name, email, password });
      if (signUp.error.value) {
        error.value = signUp.error.value.message ?? "Could not create your account.";
        return;
      }
      changeMode();
      notice.value = "You can now sign in.";
    } else {
      await signIn.execute({ email, password });
      if (signIn.error.value) error.value = signIn.error.value.message ?? "Could not sign in.";
    }
  } catch {
    error.value = "Could not complete your request. Try again.";
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <main class="grid min-h-dvh place-items-center bg-elevated px-4 py-10">
    <UCard class="w-full max-w-md">
      <template #header>
        <p class="text-sm font-medium text-muted">Entrance Counter</p>
        <h1 class="mt-1 text-2xl font-semibold">{{ signingUp ? "Create account" : "Sign in" }}</h1>
      </template>
      <UForm :schema="schema" :state="state" class="space-y-4" @submit="submit">
        <UFormField v-if="signingUp" label="Name" name="name">
          <UInput v-model="state.name" autocomplete="name" class="w-full" />
        </UFormField>
        <UFormField label="Email" name="email">
          <UInput v-model="state.email" type="email" autocomplete="email" class="w-full" />
        </UFormField>
        <UFormField label="Password" name="password">
          <UInput
            v-model="state.password"
            type="password"
            :autocomplete="signingUp ? 'new-password' : 'current-password'"
            class="w-full"
          />
        </UFormField>
        <UFormField v-if="signingUp" label="Confirm password" name="confirmPassword">
          <UInput
            v-model="state.confirmPassword"
            type="password"
            autocomplete="new-password"
            class="w-full"
          />
        </UFormField>
        <p v-if="error" role="alert" class="text-sm text-error">{{ error }}</p>
        <p v-if="notice" role="status" class="text-sm text-success">{{ notice }}</p>
        <UButton type="submit" :loading="loading" block>
          {{ signingUp ? "Create account" : "Sign in" }}
        </UButton>
      </UForm>
      <template #footer>
        <UButton type="button" variant="link" :disabled="loading" @click="changeMode">
          {{ signingUp ? "Back to sign in" : "Create an account" }}
        </UButton>
      </template>
    </UCard>
  </main>
</template>
