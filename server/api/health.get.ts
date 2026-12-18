export default defineEventHandler(() => {
  const config = useRuntimeConfig();
  return {
    ok: true,
    geminiConfigured: Boolean(config.geminiApiKey && config.geminiApiKey.trim().length > 0),
    model: "gemini-decision-2",
  };
});
