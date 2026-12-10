import { config as loadDotenv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../../..");

loadDotenv({ path: path.join(repoRoot, ".env") });

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    CORS_ORIGIN: z.string().url().default("http://localhost:3000"),

    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    PG_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

    SESSION_SECRET: z.string().min(16, "SESSION_SECRET must be at least 16 characters"),
    SESSION_COOKIE_NAME: z.string().min(1).default("virallens_session"),
    SESSION_TTL_HOURS: z.coerce
      .number()
      .int()
      .min(1)
      .max(24 * 90)
      .default(168),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600_000).default(900_000),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1000).default(15),

    STORAGE_PROVIDER: z.enum(["s3"]).default("s3"),
    STORAGE_ENDPOINT: z.string().url().default("http://localhost:9000"),
    STORAGE_REGION: z.string().min(1).default("us-east-1"),
    STORAGE_BUCKET: z.string().min(1).default("virallens-private"),
    STORAGE_ACCESS_KEY_ID: z.string().min(1).default("minioadmin"),
    STORAGE_SECRET_ACCESS_KEY: z.string().min(1).default("minioadmin_dev_password"),
    STORAGE_FORCE_PATH_STYLE: z
      .enum(["true", "false"])
      .default("true")
      .transform((val) => val === "true"),
    SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),

    MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(100).default(25),
    MAX_PDF_PAGES: z.coerce.number().int().min(1).max(2000).default(300),
    MAX_SPREADSHEET_SHEETS: z.coerce.number().int().min(1).max(200).default(50),
    MAX_PRESENTATION_SLIDES: z.coerce.number().int().min(1).max(1000).default(300),
    MAX_EXTRACTED_CHARS: z.coerce.number().int().min(10000).max(20_000_000).default(2_000_000),
    OCR_ENABLED: z
      .enum(["true", "false"])
      .default("true")
      .transform((val) => val === "true"),
    MAX_ARCHIVE_UNCOMPRESSED_MB: z.coerce.number().int().min(1).max(500).default(100),
    MAX_ARCHIVE_ENTRIES: z.coerce.number().int().min(10).max(20000).default(2000),
    MAX_ARCHIVE_COMPRESSION_RATIO: z.coerce.number().int().min(10).max(1000).default(100),
    UPLOAD_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1000).default(30),
    WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(60000).default(2000),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),

    CHUNK_TARGET_TOKENS: z.coerce.number().int().min(100).max(2000).default(450),
    CHUNK_MAX_TOKENS: z.coerce.number().int().min(150).max(4000).default(600),
    CHUNK_OVERLAP_TOKENS: z.coerce.number().int().min(0).max(500).default(80),
    EMBEDDING_BATCH_SIZE: z.coerce.number().int().min(1).max(256).default(32),
    EMBEDDING_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
    EMBEDDING_MAX_RETRIES: z.coerce.number().int().min(0).max(8).default(3),

    RAG_VECTOR_CANDIDATES: z.coerce.number().int().min(5).max(100).default(25),
    RAG_LEXICAL_CANDIDATES: z.coerce.number().int().min(5).max(100).default(25),
    RAG_FINAL_TOP_K: z.coerce.number().int().min(1).max(20).default(8),
    RAG_RRF_K: z.coerce.number().int().min(1).max(200).default(60),
    RAG_MIN_VECTOR_SIMILARITY: z.coerce.number().min(0).max(0.99).default(0.28),
    RAG_MAX_CHUNKS_PER_DOC: z.coerce.number().int().min(1).max(20).default(6),
    RAG_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1000).default(40),
    LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(35000),
    LLM_MAX_RETRIES: z.coerce.number().int().min(0).max(8).default(2),

    AI_PROVIDER: z.enum(["openai", "gemini", "anthropic"]).default("openai"),
    EMBEDDING_PROVIDER: z.enum(["openai", "gemini"]).default("openai"),
    EMBEDDING_MODEL: z.string().min(1).default("text-embedding-3-small"),
    EMBEDDING_DIMENSIONS: z.coerce.number().int().min(128).max(4096).default(1536),
    LLM_MODEL: z.string().min(1).default("gpt-4.1-mini"),
    OPENAI_API_KEY: z.string().optional(),
    GEMINI_API_KEY: z.string().optional(),
    ANTHROPIC_API_KEY: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === "production" && data.SESSION_SECRET.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["SESSION_SECRET"],
        message: "SESSION_SECRET must be at least 32 characters in production",
      });
    }
    if (data.CHUNK_TARGET_TOKENS > data.CHUNK_MAX_TOKENS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["CHUNK_TARGET_TOKENS"],
        message: "CHUNK_TARGET_TOKENS cannot exceed CHUNK_MAX_TOKENS",
      });
    }
    if (data.CHUNK_OVERLAP_TOKENS >= data.CHUNK_TARGET_TOKENS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["CHUNK_OVERLAP_TOKENS"],
        message: "CHUNK_OVERLAP_TOKENS must be strictly less than CHUNK_TARGET_TOKENS",
      });
    }
  });

export type AppEnv = z.infer<typeof EnvSchema>;

export function parseEnv(rawEnv: Record<string, string | undefined> = process.env): AppEnv {
  const result = EnvSchema.safeParse(rawEnv);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return result.data;
}
