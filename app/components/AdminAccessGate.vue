<script setup lang="ts">
const { user, signOut } = useUserSession();
const toast = useToast();
const { copy, copied } = useClipboard();

const sqlCommand = computed(() => {
  const email = user.value?.email ?? "operator@example.com";
  const escaped = email.replaceAll("'", "''");
  return `UPDATE "user" SET role = 'admin' WHERE email = '${escaped}';`;
});

async function copySql() {
  await copy(sqlCommand.value);
  toast.add({
    title: "SQL copied",
    description: "Run this against PostgreSQL, then sign out and sign in again.",
    color: "success",
    icon: "i-lucide-check",
  });
}
</script>

<template>
  <div class="mx-auto w-full max-w-2xl py-6">
    <UCard>
      <template #header>
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <div
              class="flex size-9 items-center justify-center rounded-lg bg-warning/15 text-warning"
            >
              <UIcon name="i-lucide-shield-alert" class="size-5" />
            </div>
            <div>
              <h2 class="text-base font-semibold text-highlighted">
                Administrator Access Required
              </h2>
              <p class="text-xs text-muted">
                Role elevation needed to access CCTV & entry endpoints
              </p>
            </div>
          </div>
          <UBadge color="warning" variant="subtle" :label="`role: ${user?.role || 'user'}`" />
        </div>
      </template>

      <div class="space-y-4">
        <UAlert
          color="warning"
          variant="subtle"
          icon="i-lucide-lock"
          title="Restricted workspace"
          description="Your session is active, but live camera feeds, frame analysis, and daily entry reporting require an administrator role."
        />

        <div class="divide-y divide-default rounded-lg border border-default text-sm">
          <div class="flex items-center justify-between gap-4 px-4 py-2.5">
            <span class="text-muted">Signed-in email</span>
            <span class="font-medium text-highlighted">{{ user?.email ?? "Unknown" }}</span>
          </div>
          <div class="flex items-center justify-between gap-4 px-4 py-2.5">
            <span class="text-muted">Current role</span>
            <span class="text-toned">{{ user?.role || "user" }}</span>
          </div>
        </div>

        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-muted">Grant admin role in PostgreSQL</span>
            <UButton
              :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'"
              :label="copied ? 'Copied' : 'Copy SQL'"
              color="neutral"
              variant="ghost"
              size="xs"
              @click="copySql"
            />
          </div>
          <pre
            class="overflow-x-auto rounded-lg border border-default bg-muted/50 p-3 font-mono text-xs text-highlighted"
            v-text="sqlCommand"
          />
          <p class="text-xs text-muted">
            Sign out and sign in again after updating the database row.
          </p>
        </div>
      </div>

      <template #footer>
        <div class="flex justify-end">
          <UButton
            icon="i-lucide-log-out"
            label="Sign out"
            color="neutral"
            variant="outline"
            @click="signOut()"
          />
        </div>
      </template>
    </UCard>
  </div>
</template>
