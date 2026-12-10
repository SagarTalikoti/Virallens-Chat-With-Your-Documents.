import {
  ApiErrorEnvelopeSchema,
  AuthResponseSchema,
  LogoutResponseSchema,
  type AuthUser,
  type LoginRequest,
  type RegisterRequest,
} from "@virallens/shared";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiRequestError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: Array<{ path: string; message: string }>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Array<{ path: string; message: string }>
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

async function parseErrorResponse(res: Response): Promise<ApiRequestError> {
  try {
    const raw: unknown = await res.json();
    const parsed = ApiErrorEnvelopeSchema.safeParse(raw);
    if (parsed.success) {
      return new ApiRequestError(
        res.status,
        parsed.data.error.code,
        parsed.data.error.message,
        parsed.data.error.details
      );
    }
  } catch {
    // Fall back to generic message when body is not JSON
  }
  return new ApiRequestError(res.status, "REQUEST_FAILED", `Request failed (${res.status}).`);
}

export async function registerUser(input: RegisterRequest): Promise<AuthUser> {
  const res = await fetch(`${API_BASE_URL}/auth/register`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "ViralLens",
    },
    body: JSON.stringify(input),
  });

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  const json: unknown = await res.json();
  const parsed = AuthResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected authentication response.");
  }
  return parsed.data.user;
}

export async function loginUser(input: LoginRequest): Promise<AuthUser> {
  const res = await fetch(`${API_BASE_URL}/auth/login`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "ViralLens",
    },
    body: JSON.stringify(input),
  });

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  const json: unknown = await res.json();
  const parsed = AuthResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected authentication response.");
  }
  return parsed.data.user;
}

export async function logoutUser(): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/auth/logout`, {
    method: "POST",
    credentials: "include",
    headers: {
      "X-Requested-With": "ViralLens",
    },
  });

  if (!res.ok && res.status !== 401) {
    throw await parseErrorResponse(res);
  }

  if (res.ok) {
    const json: unknown = await res.json();
    LogoutResponseSchema.parse(json);
  }
}
