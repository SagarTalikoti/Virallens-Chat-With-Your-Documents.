import { z } from "zod";
import type {
  LlmCompletionRequest,
  LlmCompletionResponse,
  LlmProvider,
} from "../../lib/ai/types.js";
import {
  isRetryableHttpStatus,
  isTransientFetchError,
  parseRetryAfterMs,
  sleepWithAbort,
  type FetchLike,
} from "../embeddings/embedding-utils.js";
import { LlmProviderError, isAbortOrTimeoutError, sanitizeProviderErrorText } from "./llm-utils.js";

const OpenAiChatResponseSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullable().optional(),
        }),
      })
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative().optional(),
      completion_tokens: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

export interface OpenAiLlmConfig {
  apiKey: string;
  modelName: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  fetchFn?: FetchLike;
}

export class OpenAiLlmProvider implements LlmProvider {
  public readonly providerName = "openai";
  public readonly modelName: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly fetchFn: FetchLike;

  constructor(config: OpenAiLlmConfig) {
    if (!config.apiKey.trim()) {
      throw new LlmProviderError(
        "LLM_NOT_CONFIGURED",
        "OPENAI_API_KEY is required when AI_PROVIDER=openai.",
        { notConfigured: true }
      );
    }
    this.apiKey = config.apiKey;
    this.modelName = config.modelName;
    this.baseUrl = (config.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    this.timeoutMs = config.timeoutMs ?? 35_000;
    this.maxRetries = config.maxRetries ?? 2;
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? 500;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    const payload: Record<string, unknown> = {
      model: this.modelName,
      messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: request.temperature ?? 0.1,
      max_tokens: request.maxTokens ?? 1200,
    };
    if (request.responseFormat === "json") {
      payload.response_format = { type: "json_object" };
    }

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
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
          const bodyText = await res.text().catch(() => "");
          const err = new LlmProviderError(
            retryable ? "LLM_PROVIDER_TRANSIENT" : "LLM_PROVIDER_REJECTED",
            `OpenAI chat API failed with HTTP ${res.status}: ${sanitizeProviderErrorText(bodyText)}`,
            { retryable, statusCode: res.status }
          );
          if (!retryable || attempt >= this.maxRetries) {
            throw err;
          }
          const retryAfter = parseRetryAfterMs(res.headers.get("retry-after"));
          lastError = err;
          await sleepWithAbort(
            retryAfter ?? Math.min(12_000, this.retryBaseDelayMs * Math.pow(2, attempt))
          );
          continue;
        }

        const json: unknown = await res.json();
        const parsed = OpenAiChatResponseSchema.safeParse(json);
        if (!parsed.success || !parsed.data.choices[0]?.message.content) {
          throw new LlmProviderError(
            "LLM_INVALID_RESPONSE",
            "OpenAI chat API returned unexpected or empty completion payload."
          );
        }

        return {
          content: parsed.data.choices[0].message.content,
          model: parsed.data.model ?? this.modelName,
          ...(parsed.data.usage
            ? {
                usage: {
                  inputTokens: parsed.data.usage.prompt_tokens ?? 0,
                  outputTokens: parsed.data.usage.completion_tokens ?? 0,
                },
              }
            : {}),
        };
      } catch (err) {
        if (err instanceof LlmProviderError && !err.retryable) {
          throw err;
        }
        const timedOut = isAbortOrTimeoutError(err);
        const transient = timedOut || isTransientFetchError(err);
        if (!transient || attempt >= this.maxRetries) {
          if (err instanceof LlmProviderError) throw err;
          throw new LlmProviderError(
            timedOut ? "LLM_TIMEOUT" : transient ? "LLM_NETWORK_ERROR" : "LLM_UNEXPECTED_ERROR",
            sanitizeProviderErrorText(err instanceof Error ? err.message : "LLM request failed."),
            { retryable: transient, timedOut }
          );
        }
        lastError = err;
        await sleepWithAbort(Math.min(12_000, this.retryBaseDelayMs * Math.pow(2, attempt)));
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new LlmProviderError("LLM_FAILED", "OpenAI completion exhausted retries.");
  }
}
