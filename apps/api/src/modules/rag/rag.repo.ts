import type {
  CitationReference,
  ConversationDetailResponse,
  ConversationMessageDto,
  ConversationSummary,
  EvidenceStatus,
  SourceLocation,
} from "@virallens/shared";
import type { Pool } from "pg";
import { withTransaction } from "../../lib/db.js";
import { NotFoundError } from "../../lib/errors.js";

interface ConversationDbRow {
  id: string;
  document_id: string | null;
  selected_document_ids: string[] | null;
  title: string;
  created_at: Date;
  updated_at: Date;
}

interface MessageDbRow {
  id: string;
  role: "user" | "assistant";
  content: string;
  evidence_status: EvidenceStatus;
  insufficient_evidence: boolean;
  model: string | null;
  prompt_injection_detected: boolean;
  created_at: Date;
}

interface CitationDbRow {
  id: string;
  message_id: string;
  chunk_id: string;
  document_id: string;
  document_title: string;
  original_filename: string;
  version_id: string;
  version_number: number;
  citation_number: number;
  page_number: number;
  excerpt: string;
  source_location: SourceLocation;
  source_label: string;
  score: number | null;
}

function mapConversation(row: ConversationDbRow): ConversationSummary {
  return {
    id: row.id,
    documentId: row.document_id,
    selectedDocumentIds: Array.isArray(row.selected_document_ids)
      ? row.selected_document_ids
      : row.document_id
        ? [row.document_id]
        : [],
    title: row.title,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class RagRepository {
  constructor(private readonly pool: Pool) {}

  async findConversationForUser(
    userId: string,
    conversationId: string
  ): Promise<ConversationSummary | null> {
    const res = await this.pool.query<ConversationDbRow>(
      `SELECT id, document_id, selected_document_ids, title, created_at, updated_at
       FROM conversations
       WHERE id = $1 AND user_id = $2
       LIMIT 1`,
      [conversationId, userId]
    );
    return res.rows[0] ? mapConversation(res.rows[0]) : null;
  }

  async loadRecentMessages(
    userId: string,
    conversationId: string,
    limit = 6
  ): Promise<Array<{ role: "user" | "assistant"; content: string }>> {
    const res = await this.pool.query<{ role: "user" | "assistant"; content: string }>(
      `SELECT role, content
       FROM messages
       WHERE conversation_id = $1 AND user_id = $2
       ORDER BY created_at DESC
       LIMIT $3`,
      [conversationId, userId, limit]
    );
    return res.rows.reverse();
  }

  async persistTurn(input: {
    userId: string;
    conversationId?: string;
    selectedDocumentIds: readonly string[];
    question: string;
    answer: string;
    evidenceStatus: EvidenceStatus;
    insufficientEvidence: boolean;
    model: string | null;
    promptInjectionDetected: boolean;
    retrievalMetadata: Record<string, unknown>;
    citations: readonly CitationReference[];
  }): Promise<{ conversationId: string; messageId: string; citations: CitationReference[] }> {
    return withTransaction(this.pool, async (client) => {
      let resolvedConvId = input.conversationId;
      const docIds = [...new Set(input.selectedDocumentIds)];

      if (resolvedConvId) {
        const existing = await client.query<{ id: string }>(
          `SELECT id FROM conversations WHERE id = $1 AND user_id = $2 FOR UPDATE`,
          [resolvedConvId, input.userId]
        );
        if (!existing.rows[0]) {
          throw new NotFoundError("Conversation not found.", "CONVERSATION_NOT_FOUND");
        }
        await client.query(`UPDATE conversations SET updated_at = NOW() WHERE id = $1`, [
          resolvedConvId,
        ]);
      } else {
        const primaryDocId = docIds.length === 1 ? docIds[0]! : null;
        const cleanTitle = input.question.trim().slice(0, 100) || "Document Q&A";
        const convRes = await client.query<{ id: string }>(
          `INSERT INTO conversations (user_id, document_id, selected_document_ids, title)
           VALUES ($1, $2, $3::uuid[], $4)
           RETURNING id`,
          [input.userId, primaryDocId, docIds, cleanTitle]
        );
        resolvedConvId = convRes.rows[0]!.id;
      }

      await client.query(
        `INSERT INTO messages (conversation_id, user_id, role, content, evidence_status, insufficient_evidence)
         VALUES ($1, $2, 'user', $3, 'sufficient', false)`,
        [resolvedConvId, input.userId, input.question]
      );

      const assistantRes = await client.query<{ id: string }>(
        `INSERT INTO messages (
           conversation_id,
           user_id,
           role,
           content,
           evidence_status,
           insufficient_evidence,
           model,
           retrieval_metadata,
           prompt_injection_detected
         )
         VALUES ($1, $2, 'assistant', $3, $4, $5, $6, $7::jsonb, $8)
         RETURNING id`,
        [
          resolvedConvId,
          input.userId,
          input.answer,
          input.evidenceStatus,
          input.insufficientEvidence,
          input.model,
          JSON.stringify(input.retrievalMetadata),
          input.promptInjectionDetected,
        ]
      );
      const messageId = assistantRes.rows[0]!.id;

      const insertedCitations: CitationReference[] = [];
      for (const cite of input.citations) {
        const citeRes = await client.query<{ id: string }>(
          `INSERT INTO citations (
             message_id,
             chunk_id,
             document_id,
             version_id,
             user_id,
             citation_number,
             page_number,
             excerpt,
             source_location,
             source_label,
             score
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)
           RETURNING id`,
          [
            messageId,
            cite.chunkId,
            cite.documentId,
            cite.versionId,
            input.userId,
            cite.citationNumber,
            cite.pageNumber,
            cite.excerpt,
            JSON.stringify(cite.sourceLocation),
            cite.sourceLabel,
            cite.score,
          ]
        );
        insertedCitations.push({
          ...cite,
          citationId: citeRes.rows[0]!.id,
        });
      }

      return { conversationId: resolvedConvId, messageId, citations: insertedCitations };
    });
  }

  async listConversationsForUser(userId: string): Promise<ConversationSummary[]> {
    const res = await this.pool.query<ConversationDbRow>(
      `SELECT id, document_id, selected_document_ids, title, created_at, updated_at
       FROM conversations
       WHERE user_id = $1
       ORDER BY updated_at DESC
       LIMIT 50`,
      [userId]
    );
    return res.rows.map(mapConversation);
  }

  async getConversationDetailForUser(
    userId: string,
    conversationId: string
  ): Promise<ConversationDetailResponse | null> {
    const conv = await this.findConversationForUser(userId, conversationId);
    if (!conv) return null;

    const msgRes = await this.pool.query<MessageDbRow>(
      `SELECT id, role, content, evidence_status, insufficient_evidence, model, prompt_injection_detected, created_at
       FROM messages
       WHERE conversation_id = $1 AND user_id = $2
       ORDER BY created_at ASC`,
      [conversationId, userId]
    );

    const msgIds = msgRes.rows.map((m) => m.id);
    const citationMap = new Map<string, CitationReference[]>();

    if (msgIds.length > 0) {
      const citeRes = await this.pool.query<CitationDbRow>(
        `SELECT
           c.id,
           c.message_id,
           c.chunk_id,
           c.document_id,
           d.title AS document_title,
           d.original_filename,
           c.version_id,
           dv.version_number,
           c.citation_number,
           c.page_number,
           c.excerpt,
           c.source_location,
           c.source_label,
           c.score
         FROM citations c
         JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
         JOIN document_versions dv ON dv.id = c.version_id AND dv.user_id = c.user_id
         WHERE c.message_id = ANY($1::uuid[]) AND c.user_id = $2
         ORDER BY c.citation_number ASC`,
        [msgIds, userId]
      );

      for (const row of citeRes.rows) {
        const list = citationMap.get(row.message_id) ?? [];
        list.push({
          citationId: row.id,
          citationNumber: row.citation_number,
          chunkId: row.chunk_id,
          documentId: row.document_id,
          documentTitle: row.document_title,
          originalFilename: row.original_filename,
          versionId: row.version_id,
          versionNumber: row.version_number,
          pageNumber: row.page_number,
          sourceLocation: row.source_location,
          sourceLabel: row.source_label,
          excerpt: row.excerpt,
          score: row.score,
        });
        citationMap.set(row.message_id, list);
      }
    }

    const messages: ConversationMessageDto[] = msgRes.rows.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      evidenceStatus: m.evidence_status,
      insufficientEvidence: m.insufficient_evidence,
      model: m.model,
      promptInjectionSignalsDetected: m.prompt_injection_detected,
      citations: citationMap.get(m.id) ?? [],
      createdAt: m.created_at.toISOString(),
    }));

    return {
      conversation: conv,
      messages,
    };
  }
}
