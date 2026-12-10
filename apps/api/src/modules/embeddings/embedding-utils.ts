export class EmbeddingProviderError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;
  public readonly statusCode?: number;
  public readonly notConfigured: boolean;

  constructor(
    code: string,
    message: string,
    options: { retryable?: boolean; statusCode?: number; notConfigured?: boolean } = {}
  ) {
    super(message);
    this.name = "EmbeddingProviderError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.statusCode = options.statusCode;
    this.notConfigured = options.notConfigured ?? false;
  }
}

export type FetchLike = typeof fetch;

export function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

export function isTransientFetchError(err: unknown): boolean {
  if (err instanceof EmbeddingProviderError) {
    return err.retryable;
  }
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const e = err as { name?: string; code?: string };
  return (
    e.name === "AbortError" ||
    e.name === "TimeoutError" ||
    e.name === "TypeError" ||
    e.code === "ECONNRESET" ||
    e.code === "ETIMEDOUT" ||
    e.code === "ECONNREFUSED"
  );
}

export function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(15_000, Math.round(seconds * 1000));
  }
  const dateMs = Date.parse(headerValue);
  if (!Number.isNaN(dateMs)) {
    return Math.min(15_000, Math.max(0, dateMs - Date.now()));
  }
  return null;
}

export async function sleepWithAbort(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

export function validateEmbeddingBatch(
  vectors: readonly (readonly number[])[],
  expectedCount: number,
  expectedDimensions: number,
  providerLabel: string
): number[][] {
  if (vectors.length !== expectedCount) {
    throw new EmbeddingProviderError(
      "EMBEDDING_COUNT_MISMATCH",
      `${providerLabel} returned ${vectors.length} embeddings for ${expectedCount} input chunks.`,
      { retryable: false }
    );
  }

  return vectors.map((vec, idx) => {
    if (!Array.isArray(vec) || vec.length !== expectedDimensions) {
      throw new EmbeddingProviderError(
        "EMBEDDING_DIMENSION_MISMATCH",
        `${providerLabel} returned vector at index ${idx} with dimension ${
          Array.isArray(vec) ? vec.length : "invalid"
        }, expected ${expectedDimensions}.`,
        { retryable: false }
      );
    }
    const rawVec = vec as readonly unknown[];
    const clean = new Array<number>(expectedDimensions);
    for (let i = 0; i < expectedDimensions; i++) {
      const value = rawVec[i];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new EmbeddingProviderError(
          "EMBEDDING_INVALID_VALUE",
          `${providerLabel} returned non-finite embedding coordinate at vector ${idx}, offset ${i}.`,
          { retryable: false }
        );
      }
      clean[i] = value;
    }
    return clean;
  });
}

export function formatVectorForPg(vector: readonly number[], expectedDimensions: number): string {
  if (vector.length !== expectedDimensions) {
    throw new EmbeddingProviderError(
      "EMBEDDING_DIMENSION_MISMATCH",
      `Cannot format vector of length ${vector.length}; expected ${expectedDimensions}.`
    );
  }
  for (let i = 0; i < vector.length; i++) {
    if (!Number.isFinite(vector[i])) {
      throw new EmbeddingProviderError(
        "EMBEDDING_INVALID_VALUE",
        `Vector contains non-finite value at index ${i}.`
      );
    }
  }
  return `[${vector.join(",")}]`;
}
