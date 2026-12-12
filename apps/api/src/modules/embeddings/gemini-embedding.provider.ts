import { z } from "zod";
import type { EmbeddingProvider } from "../../lib/ai/types.js";
import {
  EmbeddingProviderError,
  isRetryableHttpStatus,
  isTransientFetchError,
  parseRetryAfterMs,
  sleepWithAbort,
  validateEmbeddingBatch,
  type FetchLike,
} from "./embedding-utils.js";

const GeminiBatchResponseSchema = z.object({
  embeddings: z.array(
    z.object({
      values: z.array(z.number()),
    })
  ),
});

export interface GeminiEmbeddingProviderConfig {
  apiKey: string;
  modelName: string;
  dimensions: number;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  fetchFn?: FetchLike;
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  public readonly providerName = "gemini";
  public readonly modelName: string;
  public readonly dimensions: number;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly fetchFn: FetchLike;

  constructor(config: GeminiEmbeddingProviderConfig) {
    if (!config.apiKey.trim()) {
      throw new EmbeddingProviderError(
        "EMBEDDING_NOT_CONFIGURED",
        "GEMINI_API_KEY is required when EMBEDDING_PROVIDER=gemini.",
        { notConfigured: true }
      );
    }
    this.apiKey = config.apiKey;
    this.modelName = config.modelName;
    this.dimensions = config.dimensions;
    this.baseUrl = (config.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta").replace(
      /\/+$/,
      ""
    );
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.maxRetries = config.maxRetries ?? 5;
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? 1200;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  async embedTexts(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) return [];

    // Gemini batchEmbedContents allows up to 100 requests per call
    const allVectors: number[][] = [];
    for (let offset = 0; offset < texts.length; offset += 100) {
      const slice = texts.slice(offset, offset + 100);
      const sliceVectors = await this.embedSubBatch(slice);
      allVectors.push(...sliceVectors);
    }
    return allVectors;
  }

  private async embedSubBatch(texts: readonly string[]): Promise<number[][]> {
    const qualifiedModel = this.modelName.startsWith("models/")
      ? this.modelName
      : `models/${this.modelName}`;
    const url = `${this.baseUrl}/${qualifiedModel}:batchEmbedContents`;

    const payload = {
      requests: texts.map((text) => ({
        model: qualifiedModel,
        content: {
          parts: [{ text }],
        },
        outputDimensionality: this.dimensions,
      })),
    };

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const res = await this.fetchFn(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.apiKey,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (!res.ok) {
          const retryable = isRetryableHttpStatus(res.status);
          const errorBody = await res.text().catch(() => "");
          const safeSummary = errorBody.slice(0, 240).replace(/AIza[0-9A-Za-z_-]+/g, "[REDACTED]");
          const err = new EmbeddingProviderError(
            retryable ? "EMBEDDING_PROVIDER_TRANSIENT" : "EMBEDDING_PROVIDER_REJECTED",
            `Gemini embeddings API failed with HTTP ${res.status}${
              safeSummary ? `: ${safeSummary}` : ""
            }`,
            { retryable, statusCode: res.status }
          );
          if (!retryable || attempt >= this.maxRetries) {
            throw err;
          }
          const retryAfter = parseRetryAfterMs(res.headers.get("retry-after"));
          const backoff =
            retryAfter ?? Math.min(25_000, this.retryBaseDelayMs * Math.pow(2, attempt));
          lastError = err;
          await sleepWithAbort(backoff);
          continue;
        }

        const json: unknown = await res.json();
        const parsed = GeminiBatchResponseSchema.safeParse(json);
        if (!parsed.success) {
          throw new EmbeddingProviderError(
            "EMBEDDING_INVALID_RESPONSE",
            "Gemini embeddings API returned unexpected response structure."
          );
        }

        return validateEmbeddingBatch(
          parsed.data.embeddings.map((item) => item.values),
          texts.length,
          this.dimensions,
          `gemini/${this.modelName}`
        );
      } catch (err) {
        if (err instanceof EmbeddingProviderError && !err.retryable) {
          throw err;
        }
        const transient = isTransientFetchError(err);
        if (!transient || attempt >= this.maxRetries) {
          if (err instanceof EmbeddingProviderError) {
            throw err;
          }
          throw new EmbeddingProviderError(
            transient ? "EMBEDDING_TIMEOUT_OR_NETWORK" : "EMBEDDING_UNEXPECTED_ERROR",
            err instanceof Error ? err.message : "Gemini embedding request failed.",
            { retryable: transient }
          );
        }
        lastError = err;
        await sleepWithAbort(Math.min(15_000, this.retryBaseDelayMs * Math.pow(2, attempt)));
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new EmbeddingProviderError(
          "EMBEDDING_FAILED",
          "Gemini embedding request exhausted retries."
        );
  }
}
