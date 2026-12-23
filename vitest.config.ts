import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { defineVitestProject } from "@nuxt/test-utils/config";

export default defineConfig({
  test: {
    projects: [
      {
        resolve: {
          alias: {
            "~": fileURLToPath(new URL("./app", import.meta.url)),
            "#server": fileURLToPath(new URL("./server", import.meta.url)),
            "#shared": fileURLToPath(new URL("./shared", import.meta.url)),
          },
        },
        test: {
          name: "unit",
          include: ["test/unit/*.{test,spec}.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "e2e",
          include: ["test/e2e/*.{test,spec}.ts"],
          environment: "node",
        },
      },
      await defineVitestProject({
        test: {
          name: "nuxt",
          include: ["test/nuxt/**/*.{test,spec}.ts"],
          environment: "nuxt",
        },
        resolve: {
          alias: {
            "bun:test": new URL("./test/stubs/bun-test.ts", import.meta.url).pathname,
            "bun:test/mock": new URL("./test/stubs/bun-test.ts", import.meta.url).pathname,
          },
        },
      }),
    ],
  },
});
