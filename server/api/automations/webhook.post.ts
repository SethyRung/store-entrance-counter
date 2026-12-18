import { z } from "zod";

const WebhookRequestSchema = z.object({
  url: z
    .string()
    .url()
    .refine((u) => u.startsWith("http://") || u.startsWith("https://"), {
      message: "Webhook URL must start with http:// or https://",
    }),
  secretHeader: z.string().max(256).optional(),
  payload: z.record(z.string(), z.unknown()),
});

export default defineEventHandler(async (event) => {
  const rawBody = await readBody(event);
  const parsed = WebhookRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid webhook payload.",
      data: parsed.error.flatten(),
    });
  }

  const { url, secretHeader, payload } = parsed.data;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (secretHeader && secretHeader.trim().length > 0) {
    headers["X-Webhook-Secret"] = secretHeader.trim();
  }

  const startedAt = performance.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });

    return {
      ok: res.ok,
      status: res.status,
      latencyMs: Math.round(performance.now() - startedAt),
      error: res.ok ? undefined : `HTTP ${res.status} ${res.statusText}`,
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      latencyMs: Math.round(performance.now() - startedAt),
      error: err?.message || "Webhook delivery failed.",
    };
  }
});
