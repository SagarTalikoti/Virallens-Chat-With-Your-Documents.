"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LoginRequestSchema, RegisterRequestSchema } from "@virallens/shared";
import { AlertCircle, Eye, EyeOff, FileText, Loader2 } from "lucide-react";
import { ApiRequestError, loginUser, registerUser } from "@/lib/api-client";

interface AuthFormProps {
  mode: "login" | "register";
}

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const isRegister = mode === "register";

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});

    if (isRegister) {
      const parsed = RegisterRequestSchema.safeParse({ name, email, password });
      if (!parsed.success) {
        const nextErrors: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          const key = String(issue.path[0] ?? "form");
          if (!nextErrors[key]) {
            nextErrors[key] = issue.message;
          }
        }
        setFieldErrors(nextErrors);
        return;
      }

      setSubmitting(true);
      try {
        await registerUser(parsed.data);
        router.push("/dashboard");
        router.refresh();
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setFormError(err.message);
        } else {
          setFormError("Unable to create your account. Please try again.");
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const parsed = LoginRequestSchema.safeParse({ email, password });
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!nextErrors[key]) {
          nextErrors[key] = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      return;
    }

    setSubmitting(true);
    try {
      await loginUser(parsed.data);
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setFormError(err.message);
      } else {
        setFormError("Unable to sign in. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col justify-center bg-surface-secondary px-4 py-12">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-8 flex items-center justify-center gap-2.5">
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-brand-primary text-white">
              <FileText className="h-4 w-4" aria-hidden="true" />
            </div>
            <span className="text-lg font-semibold tracking-tight text-ink-primary">ViralLens</span>
          </Link>
        </div>

        <div className="rounded-lg border border-line-subtle bg-surface-page p-6 shadow-sm sm:p-8">
          <div className="mb-6">
            <h1 className="text-xl font-semibold tracking-tight text-ink-primary">
              {isRegister ? "Create your account" : "Sign in to ViralLens"}
            </h1>
            <p className="mt-1.5 text-sm text-ink-secondary">
              {isRegister
                ? "Start organizing and querying your PDF documents with citations."
                : "Enter your email and password to access your private workspace."}
            </p>
          </div>

          {formError ? (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 rounded-md border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-status-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          ) : null}

          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
            {isRegister ? (
              <div>
                <label htmlFor="auth-name" className="block text-sm font-medium text-ink-primary">
                  Full name
                </label>
                <input
                  id="auth-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.name)}
                  aria-describedby={fieldErrors.name ? "auth-name-error" : undefined}
                  placeholder="Alex Rivera"
                  className="mt-1.5 block w-full rounded-md border border-line-subtle bg-surface-page px-3 py-2 text-sm text-ink-primary placeholder:text-ink-secondary/60 focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20"
                />
                {fieldErrors.name ? (
                  <p id="auth-name-error" className="mt-1.5 text-xs text-status-error">
                    {fieldErrors.name}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div>
              <label htmlFor="auth-email" className="block text-sm font-medium text-ink-primary">
                Email address
              </label>
              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? "auth-email-error" : undefined}
                placeholder="you@company.com"
                className="mt-1.5 block w-full rounded-md border border-line-subtle bg-surface-page px-3 py-2 text-sm text-ink-primary placeholder:text-ink-secondary/60 focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20"
              />
              {fieldErrors.email ? (
                <p id="auth-email-error" className="mt-1.5 text-xs text-status-error">
                  {fieldErrors.email}
                </p>
              ) : null}
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-sm font-medium text-ink-primary">
                Password
              </label>
              <div className="relative mt-1.5">
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={isRegister ? "new-password" : "current-password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={
                    fieldErrors.password
                      ? "auth-password-error"
                      : isRegister
                        ? "auth-password-hint"
                        : undefined
                  }
                  placeholder={isRegister ? "At least 8 characters" : "Enter your password"}
                  className="block w-full rounded-md border border-line-subtle bg-surface-page py-2 pl-3 pr-10 text-sm text-ink-primary placeholder:text-ink-secondary/60 focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-ink-secondary hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              {isRegister && !fieldErrors.password ? (
                <p id="auth-password-hint" className="mt-1.5 text-xs text-ink-secondary">
                  Use at least 8 characters with uppercase, lowercase, and a number.
                </p>
              ) : null}
              {fieldErrors.password ? (
                <p id="auth-password-error" className="mt-1.5 text-xs text-status-error">
                  {fieldErrors.password}
                </p>
              ) : null}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-brand-primary px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>{isRegister ? "Creating account..." : "Signing in..."}</span>
                </>
              ) : (
                <span>{isRegister ? "Create account" : "Sign in"}</span>
              )}
            </button>
          </form>

          <p className="mt-6 border-t border-line-subtle pt-5 text-center text-sm text-ink-secondary">
            {isRegister ? (
              <>
                Already have an account?{" "}
                <Link
                  href="/login"
                  className="font-medium text-brand-primary hover:text-brand-hover focus-visible:outline-none focus-visible:underline"
                >
                  Sign in
                </Link>
              </>
            ) : (
              <>
                New to ViralLens?{" "}
                <Link
                  href="/register"
                  className="font-medium text-brand-primary hover:text-brand-hover focus-visible:outline-none focus-visible:underline"
                >
                  Create an account
                </Link>
              </>
            )}
          </p>
        </div>
      </div>
    </main>
  );
}
