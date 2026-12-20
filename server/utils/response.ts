import {
  defineEventHandler,
  isError,
  setResponseHeader,
  setResponseStatus,
  type H3Event,
} from "h3";

export function isAdminUser(user: {
  role?: string | null;
  banned?: boolean | null;
  banExpires?: Date | string | null;
}) {
  if (user.banned && (!user.banExpires || new Date(user.banExpires).getTime() > Date.now())) {
    return false;
  }
  return Boolean(
    user.role
      ?.split(",")
      .map((role) => role.trim())
      .includes("admin"),
  );
}

export function requireAdminSession(event: H3Event) {
  return requireUserSession(event, { rule: ({ user }) => isAdminUser(user) });
}

export function defineAdminApiHandler<T>(handler: (event: H3Event) => T | Promise<T>) {
  return defineEventHandler(async (event) => {
    setResponseHeader(event, "Cache-Control", "no-store");
    try {
      await requireAdminSession(event);
      return createResponse(await handler(event));
    } catch (error) {
      return createErrorResponse(event, error);
    }
  });
}

export function createResponse<T>(data: T, message = ""): ApiResponseSuccess<T> {
  return { status: responseStatus(ApiResponseCode.Success, message), data };
}

const errorCodes: Partial<Record<number, ApiResponseError["status"]["code"]>> = {
  400: ApiResponseCode.ValidationError,
  401: ApiResponseCode.Unauthorized,
  403: ApiResponseCode.Forbidden,
  404: ApiResponseCode.NotFound,
  413: ApiResponseCode.InvalidRequest,
  415: ApiResponseCode.InvalidRequest,
  500: ApiResponseCode.InternalError,
};

function validationMessage(data: unknown) {
  if (!data || typeof data !== "object" || !("issues" in data) || !Array.isArray(data.issues)) {
    return;
  }
  const first: unknown = data.issues[0];
  if (
    first &&
    typeof first === "object" &&
    "message" in first &&
    typeof first.message === "string"
  ) {
    return first.message || undefined;
  }
}

export function createErrorResponse(event: H3Event, error: unknown): ApiResponseError {
  const known = isError(error);
  const statusCode = known ? error.statusCode : 500;
  const fallback = known ? error.statusMessage || "Request failed." : "Internal server error.";
  const message =
    known && statusCode === 400 && error.statusMessage === "Validation Error"
      ? (validationMessage(error.data) ?? fallback)
      : fallback;
  const code = errorCodes[statusCode] ?? ApiResponseCode.Error;
  setResponseStatus(event, statusCode);
  const details = known && statusCode === 400 ? error.data : undefined;
  return {
    status: responseStatus(code, message),
    data: null,
    ...(details &&
    typeof details === "object" &&
    "code" in details &&
    typeof details.code === "string" &&
    "message" in details &&
    typeof details.message === "string"
      ? { details: { code: details.code, message: details.message } }
      : {}),
  };
}

function responseStatus<C extends ApiResponseCode>(code: C, message: string) {
  return { code, message, requestId: crypto.randomUUID(), requestTime: Date.now() };
}
