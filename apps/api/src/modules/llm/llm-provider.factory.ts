import type { AppEnv } from "../../config/env.js";
import type { LlmProvider } from "../../lib/ai/types.js";
import { AnthropicLlmProvider } from "./anthropic-llm.provider.js";
import { GeminiLlmProvider } from "./gemini-llm.provider.js";
import { LlmProviderError } from "./llm-utils.js";
import { OpenAiLlmProvider } from "./openai-llm.provider.js";

export class UnconfiguredLlmProvider implements LlmProvider {
  public readonly providerName: string;
  public readonly modelName: string;
  private readonly missingEnvVar: string;

  constructor(providerName: string, modelName: string, missingEnvVar: string) {
    this.providerName = providerName;
    this.modelName = modelName;
    this.missingEnvVar = missingEnvVar;
  }

  complete(): Promise<never> {
    return Promise.reject(
      new LlmProviderError(
        "LLM_NOT_CONFIGURED",
        `Hosted LLM API key ${this.missingEnvVar} is not configured for provider '${this.providerName}' (${this.modelName}). Set ${this.missingEnvVar} in .env to enable grounded answer generation.`,
        { notConfigured: true, retryable: false }
      )
    );
  }
}

export function createLlmProviderFromEnv(env: AppEnv): LlmProvider {
  if (env.AI_PROVIDER === "openai") {
    const apiKey = env.OPENAI_API_KEY?.trim() ?? "";
    if (!apiKey) {
      return new UnconfiguredLlmProvider("openai", env.LLM_MODEL, "OPENAI_API_KEY");
    }
    return new OpenAiLlmProvider({
      apiKey,
      modelName: env.LLM_MODEL,
      timeoutMs: env.LLM_TIMEOUT_MS,
      maxRetries: env.LLM_MAX_RETRIES,
    });
  }

  if (env.AI_PROVIDER === "gemini") {
    const apiKey = env.GEMINI_API_KEY?.trim() ?? "";
    if (!apiKey) {
      return new UnconfiguredLlmProvider("gemini", env.LLM_MODEL, "GEMINI_API_KEY");
    }
    return new GeminiLlmProvider({
      apiKey,
      modelName: env.LLM_MODEL,
      timeoutMs: env.LLM_TIMEOUT_MS,
      maxRetries: env.LLM_MAX_RETRIES,
    });
  }

  const anthropicKey = env.ANTHROPIC_API_KEY?.trim() ?? "";
  if (!anthropicKey) {
    return new UnconfiguredLlmProvider("anthropic", env.LLM_MODEL, "ANTHROPIC_API_KEY");
  }
  return new AnthropicLlmProvider({
    apiKey: anthropicKey,
    modelName: env.LLM_MODEL,
    timeoutMs: env.LLM_TIMEOUT_MS,
    maxRetries: env.LLM_MAX_RETRIES,
  });
}
