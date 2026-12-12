import type pino from "pino";
import type { EmbeddingProvider } from "../../lib/ai/types.js";
import type { DocumentChunkerService } from "../chunking/chunker.service.js";
import { EmbeddingProviderError } from "../embeddings/embedding-utils.js";
import type { IndexingRepository } from "./indexing.repo.js";

export class IndexingStageError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(code: string, message: string, options: { retryable?: boolean } = {}) {
    super(message);
    this.name = "IndexingStageError";
    this.code = code;
    this.retryable = options.retryable ?? false;
  }
}

export interface DocumentIndexingConfig {
  embeddingBatchSize: number;
}

export class DocumentIndexingService {
  private readonly batchSize: number;
  private schemaVerified = false;

  constructor(
    private readonly repo: IndexingRepository,
    private readonly chunker: DocumentChunkerService,
    private readonly embeddingProvider: EmbeddingProvider,
    private readonly logger: pino.Logger,
    config: Partial<DocumentIndexingConfig> = {}
  ) {
    this.batchSize = Math.max(1, Math.min(256, config.embeddingBatchSize ?? 64));
  }

  async verifySchemaCompatibility(): Promise<void> {
    if (this.schemaVerified) return;
    const dbDims = await this.repo.getVectorColumnDimension();
    if (dbDims !== null && dbDims !== this.embeddingProvider.dimensions) {
      throw new IndexingStageError(
        "EMBEDDING_SCHEMA_DIMENSION_MISMATCH",
        `Configured EMBEDDING_DIMENSIONS=${this.embeddingProvider.dimensions} (${this.embeddingProvider.providerName}/${this.embeddingProvider.modelName}) does not match PostgreSQL document_chunks.embedding vector(${dbDims}) column.`,
        { retryable: false }
      );
    }
    this.schemaVerified = true;
  }

  async indexDocumentVersion(input: {
    jobId: string;
    documentId: string;
    versionId: string;
    userId: string;
  }): Promise<{
    chunkCount: number;
    embeddedCount: number;
    reusedCount: number;
    activated: boolean;
  }> {
    await this.verifySchemaCompatibility();

    const ctx = await this.repo.loadExtractedUnitsForVersion(input.userId, input.versionId);
    if (!ctx) {
      throw new IndexingStageError(
        "EXTRACTED_UNITS_VERSION_NOT_FOUND",
        "Document version was not found or was deleted before indexing.",
        { retryable: false }
      );
    }
    if (ctx.units.length === 0) {
      throw new IndexingStageError(
        "NO_EXTRACTED_UNITS",
        "Cannot index document version because zero extracted content units exist.",
        { retryable: false }
      );
    }

    await this.repo.markVersionIndexingStage(input.userId, input.versionId, "chunking");

    const chunks = this.chunker.chunkDocument({
      detectedFormat: ctx.detectedFormat,
      formatCategory: ctx.formatCategory,
      units: ctx.units,
    });

    if (chunks.length === 0) {
      throw new IndexingStageError(
        "EMPTY_CHUNKS_GENERATED",
        "Chunking produced zero meaningful searchable chunks from extracted text.",
        { retryable: false }
      );
    }

    const embeddingMeta = {
      provider: this.embeddingProvider.providerName,
      model: this.embeddingProvider.modelName,
      dimensions: this.embeddingProvider.dimensions,
    };

    const { pendingChunks, reusedCompletedCount, totalChunks } =
      await this.repo.upsertChunksIdempotently({
        userId: input.userId,
        documentId: input.documentId,
        versionId: input.versionId,
        chunks,
        embeddingMeta,
      });

    await this.repo.markVersionIndexingStage(
      input.userId,
      input.versionId,
      "generating_embeddings"
    );

    let embeddedNow = 0;
    const batches: Array<typeof pendingChunks> = [];
    for (let offset = 0; offset < pendingChunks.length; offset += this.batchSize) {
      batches.push(pendingChunks.slice(offset, offset + this.batchSize));
    }

    const embedBatch = async (batch: typeof pendingChunks): Promise<number[][]> => {
      const batchTexts = batch.map((c) => c.content);
      let vectors: number[][];
      try {
        vectors = await this.embeddingProvider.embedTexts(batchTexts);
      } catch (err) {
        const providerErr =
          err instanceof EmbeddingProviderError
            ? err
            : new EmbeddingProviderError(
                "EMBEDDING_BATCH_FAILED",
                err instanceof Error ? err.message : "Failed to generate batch embeddings.",
                { retryable: false }
              );

        await this.repo.markBatchEmbeddingsFailed({
          userId: input.userId,
          versionId: input.versionId,
          chunkIds: batch.map((b) => b.id),
          errorMessage: providerErr.message,
        });

        throw new IndexingStageError(providerErr.code, providerErr.message, {
          retryable: providerErr.retryable,
        });
      }

      if (vectors.length !== batch.length) {
        await this.repo.markBatchEmbeddingsFailed({
          userId: input.userId,
          versionId: input.versionId,
          chunkIds: batch.map((b) => b.id),
          errorMessage: `Embedding count mismatch: got ${vectors.length} for ${batch.length} chunks.`,
        });
        throw new IndexingStageError(
          "EMBEDDING_COUNT_MISMATCH",
          `Embedding count mismatch: got ${vectors.length} for ${batch.length} chunks.`,
          { retryable: false }
        );
      }
      return vectors;
    };

    // Process up to 2 embedding batches concurrently while persisting every succeeded batch even if its sibling fails
    for (let i = 0; i < batches.length; i += 2) {
      const pair = batches.slice(i, i + 2);
      const settled = await Promise.allSettled(pair.map((b) => embedBatch(b)));
      let firstError: Error | null = null;

      for (let j = 0; j < pair.length; j++) {
        const outcome = settled[j]!;
        if (outcome.status === "rejected") {
          if (firstError === null) {
            firstError =
              outcome.reason instanceof Error
                ? outcome.reason
                : new IndexingStageError("INDEXING_FAILED", String(outcome.reason), {
                    retryable: true,
                  });
          }
          continue;
        }
        const batch = pair[j]!;
        const vectors = outcome.value;
        await this.repo.saveBatchEmbeddingsSuccess({
          userId: input.userId,
          versionId: input.versionId,
          items: batch.map((item, idx) => ({
            chunkId: item.id,
            vector: vectors[idx]!,
          })),
          provider: embeddingMeta.provider,
          model: embeddingMeta.model,
          dimensions: embeddingMeta.dimensions,
        });
        embeddedNow += batch.length;
      }

      if (firstError !== null) {
        throw firstError;
      }
    }

    await this.repo.markVersionIndexingStage(input.userId, input.versionId, "indexing");

    const activation = await this.repo.verifyAndActivateVersion({
      jobId: input.jobId,
      userId: input.userId,
      documentId: input.documentId,
      versionId: input.versionId,
      expectedChunkCount: totalChunks,
      embeddingMeta,
    });

    this.logger.info(
      {
        documentId: input.documentId,
        versionId: input.versionId,
        totalChunks,
        embeddedNow,
        reusedCompletedCount,
        provider: embeddingMeta.provider,
        model: embeddingMeta.model,
        dimensions: embeddingMeta.dimensions,
        activated: activation.activated,
      },
      "Document chunking, embeddings, and vector indexing completed"
    );

    return {
      chunkCount: totalChunks,
      embeddedCount: embeddedNow,
      reusedCount: reusedCompletedCount,
      activated: activation.activated,
    };
  }
}
