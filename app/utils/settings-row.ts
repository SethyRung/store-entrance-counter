/** UFormField props for a settings row: text on the left, control on the right. */
export const SETTINGS_ROW = {
  orientation: "horizontal",
  class: "gap-x-8 gap-y-2 py-4 first:pt-0 last:pb-0 max-sm:flex-col max-sm:items-stretch",
  ui: { wrapper: "max-w-md", container: "w-full shrink-0 sm:w-64" },
} as const;
