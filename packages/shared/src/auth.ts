import { z } from "zod";

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export const RegisterPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`)
  .refine((val) => /[a-z]/.test(val), "Password must include at least one lowercase letter.")
  .refine((val) => /[A-Z]/.test(val), "Password must include at least one uppercase letter.")
  .refine((val) => /[0-9]/.test(val), "Password must include at least one number.");

export const RegisterRequestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Name must be at least 2 characters.")
      .max(100, "Name must be at most 100 characters."),
    email: z
      .string()
      .trim()
      .email("Please enter a valid email address.")
      .max(254, "Email address is too long.")
      .transform((val) => val.toLowerCase()),
    password: RegisterPasswordSchema,
  })
  .strict();

export const LoginRequestSchema = z
  .object({
    email: z
      .string()
      .trim()
      .email("Please enter a valid email address.")
      .max(254, "Email address is too long.")
      .transform((val) => val.toLowerCase()),
    password: z
      .string()
      .min(1, "Password is required.")
      .max(PASSWORD_MAX_LENGTH, "Password is too long."),
  })
  .strict();

export const AuthUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string(),
  createdAt: z.string(),
});

export const AuthResponseSchema = z.object({
  user: AuthUserSchema,
});

export const LogoutResponseSchema = z.object({
  ok: z.literal(true),
  revokedCount: z.number().int().nonnegative().optional(),
});

export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;
export type LoginRequest = z.infer<typeof LoginRequestSchema>;
export type AuthUser = z.infer<typeof AuthUserSchema>;
export type AuthResponse = z.infer<typeof AuthResponseSchema>;
export type LogoutResponse = z.infer<typeof LogoutResponseSchema>;
