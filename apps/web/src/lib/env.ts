const LOCAL_DEV_API_URL = "http://localhost:4000";

function isLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "0.0.0.0" || lower === "::1";
}

function isPlaceholder(val: string | undefined): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  return trimmed.length === 0 || trimmed.includes("replace_with");
}

/**
 * Returns true when running inside Vercel builds or deployed Vercel preview/production runtimes.
 * Kept false for local `next dev` and local `next build`/`next start` E2E runs on localhost.
 */
export function isVercelHostedEnv(env?: Record<string, string | undefined>): boolean {
  if (env) {
    return (
      env.VERCEL === "1" ||
      env.VERCEL_ENV === "production" ||
      env.VERCEL_ENV === "preview" ||
      env.NEXT_PUBLIC_VERCEL_ENV === "production" ||
      env.NEXT_PUBLIC_VERCEL_ENV === "preview"
    );
  }
  return (
    process.env.NEXT_PUBLIC_VERCEL_ENV === "production" ||
    process.env.NEXT_PUBLIC_VERCEL_ENV === "preview" ||
    process.env.VERCEL === "1" ||
    process.env.VERCEL_ENV === "production" ||
    process.env.VERCEL_ENV === "preview"
  );
}

export function isVercelProductionEnv(env?: Record<string, string | undefined>): boolean {
  if (env) {
    return env.VERCEL_ENV === "production" || env.NEXT_PUBLIC_VERCEL_ENV === "production";
  }
  return (
    process.env.NEXT_PUBLIC_VERCEL_ENV === "production" ||
    process.env.VERCEL_ENV === "production"
  );
}

function parseApiUrl(raw: string, varName: string, disallowLocalhost: boolean): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid ${varName} URL "${raw}". Expected a valid http(s) origin.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid ${varName} protocol "${parsed.protocol}". Expected http or https.`);
  }
  if (disallowLocalhost && isLocalHostname(parsed.hostname)) {
    throw new Error(
      `Invalid ${varName} "${raw}": localhost API URLs cannot be used in Vercel preview or production deployments.`
    );
  }
  return raw.replace(/\/+$/, "");
}

/**
 * Resolves the browser-facing Express API URL cleanly.
 * Reads direct process.env.NEXT_PUBLIC_* expressions when no override object is passed
 * so Next.js DefinePlugin statically inlines client environment variables.
 */
export function getPublicApiUrl(env?: Record<string, string | undefined>): string {
  const hosted = isVercelHostedEnv(env);
  const raw = env
    ? env.NEXT_PUBLIC_API_URL?.trim()
    : process.env.NEXT_PUBLIC_API_URL?.trim();

  if (isPlaceholder(raw)) {
    if (hosted) {
      throw new Error(
        "Missing required environment variable NEXT_PUBLIC_API_URL for Vercel deployment."
      );
    }
    return LOCAL_DEV_API_URL;
  }

  return parseApiUrl(raw!, "NEXT_PUBLIC_API_URL", hosted);
}

/**
 * Resolves the SSR/Server-Component Express API URL cleanly.
 * Prefers API_INTERNAL_URL, falling back to NEXT_PUBLIC_API_URL.
 */
export function getServerApiUrl(env?: Record<string, string | undefined>): string {
  const hosted = isVercelHostedEnv(env);
  const internalRaw = env
    ? env.API_INTERNAL_URL?.trim()
    : process.env.API_INTERNAL_URL?.trim();
  if (!isPlaceholder(internalRaw)) {
    return parseApiUrl(internalRaw!, "API_INTERNAL_URL", hosted);
  }

  const publicRaw = env
    ? env.NEXT_PUBLIC_API_URL?.trim()
    : process.env.NEXT_PUBLIC_API_URL?.trim();
  if (!isPlaceholder(publicRaw)) {
    return parseApiUrl(publicRaw!, "NEXT_PUBLIC_API_URL", hosted);
  }

  if (hosted) {
    throw new Error(
      "Missing required environment variable API_INTERNAL_URL (or NEXT_PUBLIC_API_URL) for Vercel SSR."
    );
  }
  return LOCAL_DEV_API_URL;
}

/**
 * Validates Clerk environment variables for Vercel deployments without exposing secret values.
 */
export function validateClerkVercelEnv(env?: Record<string, string | undefined>): void {
  if (!isVercelHostedEnv(env)) return;

  const pk = env
    ? env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim()
    : process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim();
  if (isPlaceholder(pk) || !pk?.startsWith("pk_")) {
    throw new Error("Missing or invalid NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY for Vercel deployment.");
  }

  if (typeof window === "undefined") {
    const sk = env ? env.CLERK_SECRET_KEY?.trim() : process.env.CLERK_SECRET_KEY?.trim();
    if (isPlaceholder(sk) || !sk?.startsWith("sk_")) {
      throw new Error("Missing or invalid CLERK_SECRET_KEY for Vercel server runtime.");
    }

    if (isVercelProductionEnv(env)) {
      if (!pk.startsWith("pk_live_")) {
        throw new Error(
          "Clerk production deployments require a pk_live_ publishable key in NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY."
        );
      }
      if (!sk.startsWith("sk_live_")) {
        throw new Error(
          "Clerk production deployments require a sk_live_ secret key in CLERK_SECRET_KEY."
        );
      }
    }
  }
}
