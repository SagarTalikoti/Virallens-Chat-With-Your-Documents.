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

const GeminiGenerateResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({
          parts: z.array(
            z.object({
              text: z.string().optional(),
              thought: z.boolean().optional(),
            })
          ),
        }),
      })
    )
    .min(1),
});

export interface GeminiLlmConfig {
  apiKey: string;
  modelName: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  fetchFn?: FetchLike;
}

export class GeminiLlmProvider implements LlmProvider {
  public readonly providerName = "gemini";
  public readonly modelName: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly fetchFn: FetchLike;

  constructor(config: GeminiLlmConfig) {
    if (!config.apiKey.trim()) {
      throw new LlmProviderError(
        "LLM_NOT_CONFIGURED",
        "GEMINI_API_KEY is required when AI_PROVIDER=gemini.",
        { notConfigured: true }
      );
    }
    this.apiKey = config.apiKey;
    this.modelName = config.modelName;
    this.baseUrl = (config.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta").replace(
      /\/+$/,
      ""
    );
    this.timeoutMs = config.timeoutMs ?? 35_000;
    this.maxRetries = config.maxRetries ?? 2;
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? 500;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    const systemParts = request.messages
      .filter((m) => m.role === "system")
      .map((m) => ({ text: m.content }));
    const contents = request.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

    const payload: Record<string, unknown> = {
      contents,
      generationConfig: {
        temperature: request.temperature ?? 0.1,
        maxOutputTokens: request.maxTokens ?? 1200,
        ...(request.responseFormat === "json" ? { responseMimeType: "application/json" } : {}),
      },
    };
    if (systemParts.length > 0) {
      payload.systemInstruction = { parts: systemParts };
    }

    const qualifiedModel = this.modelName.startsWith("models/")
      ? this.modelName
      : `models/${this.modelName}`;
    const url = `${this.baseUrl}/${qualifiedModel}:generateContent`;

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
          const bodyText = await res.text().catch(() => "");
          const err = new LlmProviderError(
            retryable ? "LLM_PROVIDER_TRANSIENT" : "LLM_PROVIDER_REJECTED",
            `Gemini API failed with HTTP ${res.status}: ${sanitizeProviderErrorText(bodyText)}`,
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
        const parsed = GeminiGenerateResponseSchema.safeParse(json);
        const text = parsed.success
          ? parsed.data.candidates[0]?.content.parts
              .filter((p) => !p.thought)
              .map((p) => p.text ?? "")
              .join("")
              .trim()
          : "";
        if (!parsed.success || !text) {
          throw new LlmProviderError(
            "LLM_INVALID_RESPONSE",
            "Gemini API returned unexpected or empty completion payload."
          );
        }

        return {
          content: text,
          model: this.modelName,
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
              err instanceof Error ? err.message : "Gemini request failed."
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
      : new LlmProviderError("LLM_FAILED", "Gemini completion exhausted retries.");
  }
}
