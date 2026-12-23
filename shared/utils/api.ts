import type { ApiResponseCode, ApiResponseError } from "#shared/types/response";

export interface ExtractedApiError {
  message: string;
  statusCode?: number;
  code?: ApiResponseCode;
  details?: { code: string; message: string };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

function isApiErrorBody(value: unknown): value is ApiResponseError {
  if (!isRecord(value) || !isRecord(value.status)) return false;
  return typeof value.status.code === "string" && typeof value.status.message === "string";
}

export function extractApiError(error: unknown, fallback = "Request failed."): ExtractedApiError {
  if (isRecord(error)) {
    const statusCode =
      typeof error.statusCode === "number"
        ? error.statusCode
        : typeof error.status === "number"
          ? error.status
          : undefined;
    const data = isApiErrorBody(error.data) ? error.data : undefined;
    if (data) {
      const details =
        data.details &&
        typeof data.details.code === "string" &&
        typeof data.details.message === "string"
          ? data.details
          : undefined;
      return {
        message: data.status.message || fallback,
        statusCode,
        code: data.status.code,
        details,
      };
    }

    const message =
      typeof error.statusMessage === "string" && error.statusMessage
        ? error.statusMessage
        : typeof error.message === "string" && error.message
          ? error.message
          : fallback;
    return { message, statusCode };
  }

  if (typeof error === "string" && error) {
    return { message: error };
  }

  return { message: fallback };
}
