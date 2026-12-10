import crypto from "node:crypto";

export const E2E_CLERK_PUBLISHABLE_KEY = "pk_test_Y2xlcmsuZXhhbXBsZS5jb20k";
export const E2E_CLERK_SECRET_KEY = "sk_test_example_secret_key";

export function createClerkE2eKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { privateKeyPem: privateKey, publicKeyPem: publicKey };
}

export function signClerkE2eJwt(
  keyPair,
  { userId, authorizedParty = "http://localhost:3000", expiresInSeconds = 3600 }
) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(
    JSON.stringify({
      alg: "RS256",
      typ: "JWT",
      cat: "cl_B7d4PD111AAA",
      kid: "test-clerk-key-1",
    })
  ).toString("base64url");
  const payloadObj = {
    sub: userId,
    sid: `sess_${crypto.randomBytes(6).toString("hex")}`,
    iat: nowSec - 5,
    nbf: nowSec - 5,
    exp: nowSec + expiresInSeconds,
    iss: "https://clerk.example.com",
  };
  if (authorizedParty) {
    payloadObj.azp = authorizedParty;
  }
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign("RSA-SHA256", Buffer.from(signingInput, "utf8"), keyPair.privateKeyPem);
  return `${signingInput}.${sig.toString("base64url")}`;
}

export function createClerkE2eProfileResolver(profiles) {
  return async (userId) => profiles[userId] ?? null;
}

export function createClerkE2eMockClient() {
  return {
    users: {
      deleteUser: async (id) => ({ id, deleted: true }),
    },
  };
}

export async function prepareOfflineClerkSignedOutContext(context, page) {
  await page.route("https://clerk.example.com/**", async (route) => {
    const url = route.request().url();
    if (url.includes(".js")) {
      await route.fulfill({
        status: 200,
        contentType: "application/javascript",
        body: "window.__clerkOfflineStub = true;",
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ response: {}, client: { sessions: [] } }),
    });
  });

  await context.clearCookies();
  await context.addCookies([
    {
      name: "__client_uat",
      value: "0",
      domain: "localhost",
      path: "/",
      httpOnly: false,
      sameSite: "Lax",
    },
    {
      name: "__clerk_db_jwt",
      value: "dev_browser_e2e",
      domain: "localhost",
      path: "/",
      httpOnly: false,
      sameSite: "Lax",
    },
  ]);
}

export async function attachClerkOfflineBrowserSession(context, page, token) {
  await prepareOfflineClerkSignedOutContext(context, page);

  const clientUat = String(Math.floor(Date.now() / 1000) - 60);
  await context.addCookies([
    {
      name: "__session",
      value: token,
      domain: "localhost",
      path: "/",
      httpOnly: false,
      sameSite: "Lax",
    },
    {
      name: "__client_uat",
      value: clientUat,
      domain: "localhost",
      path: "/",
      httpOnly: false,
      sameSite: "Lax",
    },
    {
      name: "__clerk_db_jwt",
      value: "dev_browser_e2e",
      domain: "localhost",
      path: "/",
      httpOnly: false,
      sameSite: "Lax",
    },
  ]);
}
