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

const OpenAiEmbeddingResponseSchema = z.object({
  model: z.string().optional(),
  data: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      embedding: z.array(z.number()),
    })
  ),
});

export interface OpenAiEmbeddingProviderConfig {
  apiKey: string;
  modelName: string;
  dimensions: number;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  fetchFn?: FetchLike;
}

export class OpenAiEmbeddingProvider implements EmbeddingProvider {
  public readonly providerName = "openai";
  public readonly modelName: string;
  public readonly dimensions: number;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly fetchFn: FetchLike;

  constructor(config: OpenAiEmbeddingProviderConfig) {
    if (!config.apiKey.trim()) {
      throw new EmbeddingProviderError(
        "EMBEDDING_NOT_CONFIGURED",
        "OPENAI_API_KEY is required when EMBEDDING_PROVIDER=openai.",
        { notConfigured: true }
      );
    }
    this.apiKey = config.apiKey;
    this.modelName = config.modelName;
    this.dimensions = config.dimensions;
    this.baseUrl = (config.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.maxRetries = config.maxRetries ?? 3;
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? 500;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  async embedTexts(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) return [];

    const payload: Record<string, unknown> = {
      model: this.modelName,
      input: texts,
      encoding_format: "float",
    };
    if (this.modelName.startsWith("text-embedding-3-")) {
      payload.dimensions = this.dimensions;
    }

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const res = await this.fetchFn(`${this.baseUrl}/embeddings`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (!res.ok) {
          const retryable = isRetryableHttpStatus(res.status);
          const errorBody = await res.text().catch(() => "");
          const safeSummary = errorBody.slice(0, 240).replace(/sk-[A-Za-z0-9_-]+/g, "[REDACTED]");
          const err = new EmbeddingProviderError(
            retryable ? "EMBEDDING_PROVIDER_TRANSIENT" : "EMBEDDING_PROVIDER_REJECTED",
            `OpenAI embeddings API failed with HTTP ${res.status}${
              safeSummary ? `: ${safeSummary}` : ""
            }`,
            { retryable, statusCode: res.status }
          );
          if (!retryable || attempt >= this.maxRetries) {
            throw err;
          }
          const retryAfter = parseRetryAfterMs(res.headers.get("retry-after"));
          const backoff =
            retryAfter ?? Math.min(15_000, this.retryBaseDelayMs * Math.pow(2, attempt));
          lastError = err;
          await sleepWithAbort(backoff);
          continue;
        }

        const json: unknown = await res.json();
        const parsed = OpenAiEmbeddingResponseSchema.safeParse(json);
        if (!parsed.success) {
          throw new EmbeddingProviderError(
            "EMBEDDING_INVALID_RESPONSE",
            "OpenAI embeddings API returned unexpected response structure."
          );
        }

        const ordered = [...parsed.data.data].sort((a, b) => a.index - b.index);
        return validateEmbeddingBatch(
          ordered.map((item) => item.embedding),
          texts.length,
          this.dimensions,
          `openai/${this.modelName}`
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
            err instanceof Error ? err.message : "OpenAI embedding request failed.",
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
          "OpenAI embedding request exhausted retries."
        );
  }
}
