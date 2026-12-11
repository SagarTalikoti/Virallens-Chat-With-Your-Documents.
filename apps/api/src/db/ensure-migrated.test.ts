import type { Pool } from "pg";
import pino from "pino";
import { describe, expect, it, vi } from "vitest";
import { ensureDatabaseMigratedOnStart } from "./ensure-migrated.js";

describe("ensureDatabaseMigratedOnStart", () => {
  const logger = pino({ level: "silent" });
  const fakePool = {} as Pool;

  it("runs advisory-locked migrations cleanly and returns applied summary", async () => {
    const migrateFn = vi.fn().mockResolvedValue({
      applied: [{ version: "0011", filename: "0011_clerk_authentication.sql", executionMs: 12 }],
      alreadyApplied: ["0001_init_extensions_users_sessions.sql"],
    });

    const result = await ensureDatabaseMigratedOnStart(
      fakePool,
      logger,
      "/tmp/migrations",
      migrateFn
    );
    expect(migrateFn).toHaveBeenCalledWith(fakePool, "/tmp/migrations", logger);
    expect(result.applied).toHaveLength(1);
  });

  it("aborts boot cleanly when migration throws", async () => {
    const migrateFn = vi.fn().mockRejectedValue(new Error("Checksum mismatch"));

    await expect(
      ensureDatabaseMigratedOnStart(fakePool, logger, "/tmp/migrations", migrateFn)
    ).rejects.toThrow("Checksum mismatch");
  });
});
