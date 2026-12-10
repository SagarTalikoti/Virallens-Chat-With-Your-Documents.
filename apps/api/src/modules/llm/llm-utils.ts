export class LlmProviderError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;
  public readonly statusCode?: number;
  public readonly notConfigured: boolean;
  public readonly timedOut: boolean;

  constructor(
    code: string,
    message: string,
    options: {
      retryable?: boolean;
      statusCode?: number;
      notConfigured?: boolean;
      timedOut?: boolean;
    } = {}
  ) {
    super(message);
    this.name = "LlmProviderError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.statusCode = options.statusCode;
    this.notConfigured = options.notConfigured ?? false;
    this.timedOut = options.timedOut ?? false;
  }
}

export function sanitizeProviderErrorText(text: string): string {
  return text
    .slice(0, 240)
    .replace(/sk-[A-Za-z0-9_-]+/g, "[REDACTED]")
    .replace(/AIza[0-9A-Za-z_-]+/g, "[REDACTED]");
}

export function isAbortOrTimeoutError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const name = (err as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}
