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

const AnthropicResponseSchema = z.object({
  model: z.string().optional(),
  content: z
    .array(
      z.object({
        type: z.string(),
        text: z.string().optional(),
      })
    )
    .min(1),
  usage: z
    .object({
      input_tokens: z.number().int().nonnegative().optional(),
      output_tokens: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

export interface AnthropicLlmConfig {
  apiKey: string;
  modelName: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  fetchFn?: FetchLike;
}

export class AnthropicLlmProvider implements LlmProvider {
  public readonly providerName = "anthropic";
  public readonly modelName: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly fetchFn: FetchLike;

  constructor(config: AnthropicLlmConfig) {
    if (!config.apiKey.trim()) {
      throw new LlmProviderError(
        "LLM_NOT_CONFIGURED",
        "ANTHROPIC_API_KEY is required when AI_PROVIDER=anthropic.",
        { notConfigured: true }
      );
    }
    this.apiKey = config.apiKey;
    this.modelName = config.modelName;
    this.baseUrl = (config.baseUrl ?? "https://api.anthropic.com/v1").replace(/\/+$/, "");
    this.timeoutMs = config.timeoutMs ?? 35_000;
    this.maxRetries = config.maxRetries ?? 2;
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? 500;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    const systemPrompt = request.messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");
    const nonSystem = request.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({ role: m.role, content: m.content }));

    const payload: Record<string, unknown> = {
      model: this.modelName,
      max_tokens: request.maxTokens ?? 1200,
      temperature: request.temperature ?? 0.1,
      messages: nonSystem,
      ...(systemPrompt ? { system: systemPrompt } : {}),
    };

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const res = await this.fetchFn(`${this.baseUrl}/messages`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": this.apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (!res.ok) {
          const retryable = isRetryableHttpStatus(res.status);
          const bodyText = await res.text().catch(() => "");
          const err = new LlmProviderError(
            retryable ? "LLM_PROVIDER_TRANSIENT" : "LLM_PROVIDER_REJECTED",
            `Anthropic API failed with HTTP ${res.status}: ${sanitizeProviderErrorText(bodyText)}`,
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
        const parsed = AnthropicResponseSchema.safeParse(json);
        const text = parsed.success
          ? parsed.data.content
              .filter((c) => c.type === "text")
              .map((c) => c.text ?? "")
              .join("")
              .trim()
          : "";
        if (!parsed.success || !text) {
          throw new LlmProviderError(
            "LLM_INVALID_RESPONSE",
            "Anthropic API returned unexpected or empty completion payload."
          );
        }

        return {
          content: text,
          model: parsed.data.model ?? this.modelName,
          ...(parsed.data.usage
            ? {
                usage: {
                  inputTokens: parsed.data.usage.input_tokens ?? 0,
                  outputTokens: parsed.data.usage.output_tokens ?? 0,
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
            sanitizeProviderErrorText(
              err instanceof Error ? err.message : "Anthropic request failed."
            ),
            { retryable: transient, timedOut }
          );
        }
        lastError = err;
        await sleepWithAbort(Math.min(12_000, this.retryBaseDelayMs * Math.pow(2, attempt)));
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new LlmProviderError("LLM_FAILED", "Anthropic completion exhausted retries.");
  }
}
