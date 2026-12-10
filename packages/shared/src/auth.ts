import { z } from "zod";

// Clerk user IDs take the form `user_<suffix>`, while migrated legacy accounts retain UUID IDs.
export const AuthProviderSchema = z.enum(["clerk", "legacy"]);

export const AuthUserSchema = z.object({
  id: z.string().min(1),
  email: z.string().email(),
  name: z.string(),
  imageUrl: z.string().nullable().optional(),
  authProvider: AuthProviderSchema.optional(),
  createdAt: z.string(),
});

export const AuthResponseSchema = z.object({
  user: AuthUserSchema,
});

export const DeleteAccountResponseSchema = z.object({
  ok: z.literal(true),
  deletedDocumentCount: z.number().int().nonnegative(),
  storageCleanupQueued: z.boolean(),
  message: z.string(),
});

export type AuthProvider = z.infer<typeof AuthProviderSchema>;
export type AuthUser = z.infer<typeof AuthUserSchema>;
export type AuthResponse = z.infer<typeof AuthResponseSchema>;
export type DeleteAccountResponse = z.infer<typeof DeleteAccountResponseSchema>;
