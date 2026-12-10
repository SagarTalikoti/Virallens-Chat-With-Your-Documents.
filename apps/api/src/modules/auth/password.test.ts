import { describe, expect, it } from "vitest";
import { hashPassword, verifyDummyPassword, verifyPassword } from "./password.service.js";

describe("Argon2id password service", () => {
  it("hashes passwords with Argon2id and verifies matching plaintext", async () => {
    const plain = "Str0ngPassw0rd!";
    const hash = await hashPassword(plain);

    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(hash).not.toContain(plain);
    await expect(verifyPassword(hash, plain)).resolves.toBe(true);
  });

  it("rejects incorrect passwords and malformed hashes safely", async () => {
    const hash = await hashPassword("Str0ngPassw0rd!");
    await expect(verifyPassword(hash, "WrongPass123!")).resolves.toBe(false);
    await expect(verifyPassword("not-a-valid-hash", "Str0ngPassw0rd!")).resolves.toBe(false);
    await expect(verifyDummyPassword("AnyPass123!")).resolves.toBeUndefined();
  });
});
