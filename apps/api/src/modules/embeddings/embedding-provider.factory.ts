import type { AppEnv } from "../../config/env.js";
import type { EmbeddingProvider } from "../../lib/ai/types.js";
import { EmbeddingProviderError } from "./embedding-utils.js";
import { GeminiEmbeddingProvider } from "./gemini-embedding.provider.js";
import { OpenAiEmbeddingProvider } from "./openai-embedding.provider.js";

export class UnconfiguredEmbeddingProvider implements EmbeddingProvider {
  public readonly providerName: string;
  public readonly modelName: string;
  public readonly dimensions: number;
  private readonly missingEnvVar: string;

  constructor(providerName: string, modelName: string, dimensions: number, missingEnvVar: string) {
    this.providerName = providerName;
    this.modelName = modelName;
    this.dimensions = dimensions;
    this.missingEnvVar = missingEnvVar;
  }

  embedTexts(): Promise<number[][]> {
    return Promise.reject(
      new EmbeddingProviderError(
        "EMBEDDING_NOT_CONFIGURED",
        `Hosted embedding API key ${this.missingEnvVar} is not configured for provider '${this.providerName}' (${this.modelName}). Set ${this.missingEnvVar} in .env to complete vector indexing.`,
        { notConfigured: true, retryable: false }
      )
    );
  }
}

export function createEmbeddingProviderFromEnv(env: AppEnv): EmbeddingProvider {
  if (env.EMBEDDING_PROVIDER === "openai") {
    const apiKey = env.OPENAI_API_KEY?.trim() ?? "";
    if (!apiKey) {
      return new UnconfiguredEmbeddingProvider(
        "openai",
        env.EMBEDDING_MODEL,
        env.EMBEDDING_DIMENSIONS,
        "OPENAI_API_KEY"
      );
    }
    return new OpenAiEmbeddingProvider({
      apiKey,
      modelName: env.EMBEDDING_MODEL,
      dimensions: env.EMBEDDING_DIMENSIONS,
      timeoutMs: env.EMBEDDING_TIMEOUT_MS,
      maxRetries: env.EMBEDDING_MAX_RETRIES,
    });
  }

  const geminiKey = env.GEMINI_API_KEY?.trim() ?? "";
  if (!geminiKey) {
    return new UnconfiguredEmbeddingProvider(
      "gemini",
      env.EMBEDDING_MODEL,
      env.EMBEDDING_DIMENSIONS,
      "GEMINI_API_KEY"
    );
  }
  return new GeminiEmbeddingProvider({
    apiKey: geminiKey,
    modelName: env.EMBEDDING_MODEL,
    dimensions: env.EMBEDDING_DIMENSIONS,
    timeoutMs: env.EMBEDDING_TIMEOUT_MS,
    maxRetries: env.EMBEDDING_MAX_RETRIES,
  });
}
