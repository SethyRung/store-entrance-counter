import { db } from "hub:db";
import { seedDefaultAdmin } from "../utils/seed-admin";

export default defineNitroPlugin((nitro) => {
  if (import.meta.prerender) return;

  const controller = new AbortController();
  nitro.hooks.hook("close", () => controller.abort());

  const { admin } = useRuntimeConfig();
  // Prefer raw env strings so Nitro's destr parser does not coerce numeric/scientific passwords or names.
  const credentials = {
    email: process.env.NUXT_ADMIN_EMAIL ?? admin.email,
    password: process.env.NUXT_ADMIN_PASSWORD ?? admin.password,
    name: process.env.NUXT_ADMIN_NAME ?? admin.name,
  };

  void (async () => {
    try {
      await seedDefaultAdmin({
        db,
        credentials,
        signal: controller.signal,
        createUser: async (body) => {
          const auth = await ensureServerAuth();
          return auth.api.createUser({ body });
        },
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error(
        "[seed-admin] Failed to seed default administrator:",
        err instanceof Error ? err.message : err,
      );
    }
  })();
});
