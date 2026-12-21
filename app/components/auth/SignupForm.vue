<script setup lang="ts">
import type { FormSubmitEvent } from "@nuxt/ui";
import { z } from "zod";

const emit = defineEmits<{ success: [] }>();
const signUp = useSignUp("email");
const toast = useToast();

const schema = z
  .object({
    name: z.string().trim().min(1, "Enter your name.").max(100),
    email: z.email("Enter a valid email address."),
    password: z.string().min(8, "Use at least eight characters.").max(128),
    confirmPassword: z.string().min(1, "Confirm your password."),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords must match.",
    path: ["confirmPassword"],
  });

type SignUpInput = z.infer<typeof schema>;

const state = reactive<SignUpInput>({
  name: "",
  email: "",
  password: "",
  confirmPassword: "",
});
const loading = ref(false);

async function onSubmit(event: FormSubmitEvent<SignUpInput>) {
  loading.value = true;
  try {
    const { data } = event;
    await signUp.execute(
      {
        name: data.name,
        email: data.email,
        password: data.password,
      },
      {
        onSuccess: () => {
          state.password = "";
          state.confirmPassword = "";
          emit("success");
        },
      },
    );
    if (signUp.error.value) {
      toast.add({
        title: "Sign up failed",
        description: signUp.error.value.message ?? "Could not create your account.",
        color: "error",
        icon: "i-lucide-alert-triangle",
      });
      return;
    }

    toast.add({
      title: `Account created for ${data.name}`,
      description: "You can now sign in.",
      color: "success",
      icon: "i-lucide-check",
    });
  } catch (err) {
    toast.add({
      title: "Sign up failed",
      description: extractApiError(err, "Could not create your account.").message,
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
      <h2 class="text-xl font-semibold text-highlighted">Create an account</h2>
      <p class="text-sm text-muted">
        Register for Store Entrance Counter to access your operator dashboard.
      </p>
    </div>

    <UForm :state="state" :schema="schema" class="space-y-4" @submit="onSubmit">
      <UFormField label="Name" name="name">
        <UInput
          v-model="state.name"
          autocomplete="name"
          placeholder="Store Operator"
          class="w-full"
          :disabled="loading"
        />
      </UFormField>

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
          type="password"
          autocomplete="new-password"
          placeholder="At least 8 characters"
          class="w-full"
          :disabled="loading"
        />
      </UFormField>

      <UFormField label="Confirm password" name="confirmPassword">
        <UInput
          v-model="state.confirmPassword"
          type="password"
          autocomplete="new-password"
          placeholder="Re-enter password"
          class="w-full"
          :disabled="loading"
        />
      </UFormField>

      <UButton type="submit" label="Create account" color="primary" block :loading="loading" />
    </UForm>
  </UCard>
</template>
