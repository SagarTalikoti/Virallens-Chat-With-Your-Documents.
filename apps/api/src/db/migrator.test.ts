import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadMigrationFiles } from "./migrator.js";

describe("migration file loader", () => {
  it("loads project SQL migrations in strict numeric order", async () => {
    const migrationsDir = path.resolve(import.meta.dirname, "../../migrations");
    const files = await loadMigrationFiles(migrationsDir);

    expect(files.map((f) => f.version)).toEqual([
      "0001",
      "0002",
      "0003",
      "0004",
      "0005",
      "0006",
      "0007",
      "0008",
      "0009",
      "0010",
      "0011",
    ]);
    for (const file of files) {
      expect(file.checksumSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(file.sql.trim().length).toBeGreaterThan(0);
    }
  });

  it("rejects duplicate migration version prefixes", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "virallens-mig-"));
    try {
      await fs.writeFile(path.join(tmpDir, "0001_first.sql"), "SELECT 1;", "utf8");
      await fs.writeFile(path.join(tmpDir, "0001_second.sql"), "SELECT 2;", "utf8");

      await expect(loadMigrationFiles(tmpDir)).rejects.toThrow(/Duplicate migration version/);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
