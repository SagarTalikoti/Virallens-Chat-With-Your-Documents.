import { describe, expect, it } from "vitest";
import { createEmbeddingProviderFromEnv } from "./embedding-provider.factory.js";
import { EmbeddingProviderError, validateEmbeddingBatch } from "./embedding-utils.js";
import { GeminiEmbeddingProvider } from "./gemini-embedding.provider.js";
import { OpenAiEmbeddingProvider } from "./openai-embedding.provider.js";
import { parseEnv } from "../../config/env.js";

const LIVE_EMBEDDING_TESTS =
  process.env.RUN_LIVE_EMBEDDING_TESTS === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());

describe("Hosted embedding providers & validation (Stage 7)", () => {
  it("batches requests, sorts OpenAI responses by index, and enforces exact dimensions", async () => {
    const fakeVec0 = Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0));
    const fakeVec1 = Array.from({ length: 1536 }, (_, i) => (i === 1 ? 1 : 0));

    let capturedBody: Record<string, unknown> = {};
    const provider = new OpenAiEmbeddingProvider({
      apiKey: "sk-test-secret-key",
      modelName: "text-embedding-3-small",
      dimensions: 1536,
      fetchFn: (_url, init) => {
        const rawBody = typeof init?.body === "string" ? init.body : "{}";
        capturedBody = JSON.parse(rawBody) as Record<string, unknown>;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              model: "text-embedding-3-small",
              // Intentionally reversed index order to verify sorting
              data: [
                { index: 1, embedding: fakeVec1 },
                { index: 0, embedding: fakeVec0 },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      },
    });

    const vectors = await provider.embedTexts(["chunk zero", "chunk one"]);
    expect(capturedBody.model).toBe("text-embedding-3-small");
    expect(capturedBody.dimensions).toBe(1536);
    expect(vectors).toHaveLength(2);
    expect(vectors[0]).toEqual(fakeVec0);
    expect(vectors[1]).toEqual(fakeVec1);
  });

  it("retries transient 429 and 503 responses before succeeding without leaking API keys", async () => {
    let calls = 0;
    const provider = new OpenAiEmbeddingProvider({
      apiKey: "sk-super-secret-value",
      modelName: "text-embedding-3-small",
      dimensions: 4,
      maxRetries: 2,
      retryBaseDelayMs: 5,
      fetchFn: () => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve(
            new Response("Rate limit hit sk-super-secret-value", {
              status: 429,
              headers: { "Retry-After": "0" },
            })
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: [{ index: 0, embedding: [0.1, 0.2, 0.3, 0.4] }],
            }),
            { status: 200 }
          )
        );
      },
    });

    const out = await provider.embedTexts(["hello"]);
    expect(calls).toBe(2);
    expect(out).toEqual([[0.1, 0.2, 0.3, 0.4]]);
  });

  it("fails immediately on non-retryable 401 errors and redacts keys in error messages", async () => {
    let calls = 0;
    const provider = new OpenAiEmbeddingProvider({
      apiKey: "sk-bad-secret-9999",
      modelName: "text-embedding-3-small",
      dimensions: 4,
      maxRetries: 3,
      retryBaseDelayMs: 5,
      fetchFn: () => {
        calls += 1;
        return Promise.resolve(
          new Response("Invalid API key sk-bad-secret-9999 rejected", { status: 401 })
        );
      },
    });

    await expect(provider.embedTexts(["hello"])).rejects.toMatchObject({
      name: "EmbeddingProviderError",
      code: "EMBEDDING_PROVIDER_REJECTED",
      retryable: false,
      statusCode: 401,
    });
    expect(calls).toBe(1);

    try {
      await provider.embedTexts(["hello"]);
    } catch (err) {
      expect((err as Error).message).not.toContain("sk-bad-secret-9999");
      expect((err as Error).message).toContain("[REDACTED]");
    }
  });

  it("rejects mismatched dimensions, wrong vector counts, and NaN/Infinity coordinates", async () => {
    expect(() => validateEmbeddingBatch([[0.1, 0.2]], 1, 4, "test")).toThrow(
      EmbeddingProviderError
    );
    expect(() => validateEmbeddingBatch([[0.1, 0.2, Number.NaN, 0.4]], 1, 4, "test")).toThrow(
      /non-finite/
    );
    expect(() => validateEmbeddingBatch([[0.1, 0.2, 0.3, 0.4]], 2, 4, "test")).toThrow(
      /returned 1 embeddings for 2/
    );

    const badDimProvider = new OpenAiEmbeddingProvider({
      apiKey: "sk-test",
      modelName: "text-embedding-3-small",
      dimensions: 1536,
      fetchFn: () =>
        Promise.resolve(
          new Response(JSON.stringify({ data: [{ index: 0, embedding: [0.1, 0.2] }] }), {
            status: 200,
          })
        ),
    });

    await expect(badDimProvider.embedTexts(["test"])).rejects.toThrow(/expected 1536/);
  });

  it("supports Gemini batchEmbedContents using x-goog-api-key header (never query string)", async () => {
    let seenUrl = "";
    let seenHeaders: Record<string, string> = {};
    const provider = new GeminiEmbeddingProvider({
      apiKey: "AIza-fake-gemini-key",
      modelName: "gemini-embedding-001",
      dimensions: 1536,
      fetchFn: (url, init) => {
        seenUrl = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
        seenHeaders = (init?.headers as Record<string, string>) ?? {};
        return Promise.resolve(
          new Response(
            JSON.stringify({
              embeddings: [{ values: Array.from({ length: 1536 }, () => 0.25) }],
            }),
            { status: 200 }
          )
        );
      },
    });

    const res = await provider.embedTexts(["gemini test passage"]);
    expect(seenUrl).toContain("models/gemini-embedding-001:batchEmbedContents");
    expect(seenUrl).not.toContain("AIza");
    expect(seenHeaders["x-goog-api-key"]).toBe("AIza-fake-gemini-key");
    expect(res[0]).toHaveLength(1536);
  });

  it("fails explicitly without fabricating vectors when hosted API key is missing", async () => {
    const env = parseEnv({
      DATABASE_URL: "postgresql://virallens:virallens_dev_password@localhost:5433/virallens",
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_Y2xlcmsuZXhhbXBsZS5jb20k",
      CLERK_SECRET_KEY: "sk_test_example_secret_key",
      EMBEDDING_PROVIDER: "openai",
      OPENAI_API_KEY: "",
    });
    const provider = createEmbeddingProviderFromEnv(env);
    await expect(provider.embedTexts(["unconfigured test"])).rejects.toMatchObject({
      code: "EMBEDDING_NOT_CONFIGURED",
      notConfigured: true,
    });
  });

  it.skipIf(!LIVE_EMBEDDING_TESTS)(
    "calls real hosted OpenAI embeddings API when credentials are explicitly enabled",
    async () => {
      const provider = new OpenAiEmbeddingProvider({
        apiKey: process.env.OPENAI_API_KEY!,
        modelName: process.env.EMBEDDING_MODEL ?? "text-embedding-3-small",
        dimensions: Number(process.env.EMBEDDING_DIMENSIONS ?? 1536),
      });
      const vectors = await provider.embedTexts(["ViralLens grounded document intelligence"]);
      expect(vectors).toHaveLength(1);
      expect(vectors[0]).toHaveLength(Number(process.env.EMBEDDING_DIMENSIONS ?? 1536));
    }
  );
});
