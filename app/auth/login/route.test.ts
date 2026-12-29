import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { Buffer } from "node:buffer";
import {
  decryptOAuthTransaction,
  OAUTH_TRANSACTION_COOKIE_NAME,
} from "../../../lib/auth/oauth-transaction";
import { generateCodeChallenge } from "../../../lib/auth/oauth-security";
import { GET } from "./route";

const SYNTHETIC_KEY = Buffer.alloc(32, 7).toString("base64url");

const environmentKeys = [
  "NODE_ENV",
  "APP_ENV",
  "APP_BASE_URL",
  "AWS_REGION",
  "COGNITO_USER_POOL_ID",
  "COGNITO_APP_CLIENT_ID",
  "COGNITO_DOMAIN_PREFIX",
  "OAUTH_TRANSACTION_ENCRYPTION_KEY",
] as const;

const originalEnvironment = new Map<string, string | undefined>();

function setLocalEnvironment(): void {
  Reflect.set(process.env, "NODE_ENV", "test");
  Reflect.set(process.env, "APP_ENV", "local");
  Reflect.set(process.env, "APP_BASE_URL", "http://localhost:3000");
  Reflect.set(process.env, "AWS_REGION", "us-west-1");
  Reflect.set(process.env, "COGNITO_USER_POOL_ID", "us-west-1_examplepool");
  Reflect.set(process.env, "COGNITO_APP_CLIENT_ID", "exampleappclientid");
  Reflect.set(process.env, "COGNITO_DOMAIN_PREFIX", "example-cms-login");
  Reflect.set(process.env, "OAUTH_TRANSACTION_ENCRYPTION_KEY", SYNTHETIC_KEY);
}

beforeEach(() => {
  for (const key of environmentKeys) {
    originalEnvironment.set(key, process.env[key]);
  }
  setLocalEnvironment();
});

afterEach(() => {
  for (const key of environmentKeys) {
    const original = originalEnvironment.get(key);
    if (original === undefined) {
      delete process.env[key];
    } else {
      Reflect.set(process.env, key, original);
    }
  }
  originalEnvironment.clear();
});

describe("Cognito hosted login route", () => {
  it("redirects successfully and sets the exact Cognito authorization endpoint", async () => {
    const response = await GET();

    expect(response.status).toBe(302);

    const location = response.headers.get("location");
    expect(location).not.toBeNull();

    const authorizationUrl = new URL(location as string);
    expect(authorizationUrl.origin).toBe(
      "https://example-cms-login.auth.us-west-1.amazoncognito.com",
    );
    expect(authorizationUrl.pathname).toBe("/oauth2/authorize");
    expect(authorizationUrl.searchParams.get("response_type")).toBe("code");
    expect(authorizationUrl.searchParams.get("client_id")).toBe("exampleappclientid");
    expect(authorizationUrl.searchParams.get("redirect_uri")).toBe(
      "http://localhost:3000/auth/callback",
    );
    expect(authorizationUrl.searchParams.get("scope")).toBe("openid email profile");
    expect(authorizationUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizationUrl.searchParams.get("state")).toBeTruthy();
    expect(authorizationUrl.searchParams.get("nonce")).toBeTruthy();
    expect(authorizationUrl.searchParams.get("code_challenge")).toBeTruthy();

    expect(response.headers.get("Cache-Control")).toBe("no-store, max-age=0");
    expect(response.headers.get("Pragma")).toBe("no-cache");
    expect(response.headers.get("Expires")).toBe("0");
  });

  it("stores state and nonce matching the URL and derives the URL challenge from the original verifier", async () => {
    const response = await GET();
    const location = response.headers.get("location");
    expect(location).not.toBeNull();

    const authorizationUrl = new URL(location as string);
    const cookie = response.cookies.get(OAUTH_TRANSACTION_COOKIE_NAME);

    expect(cookie).toBeDefined();

    const transaction = await decryptOAuthTransaction(
      cookie?.value,
      process.env,
      Date.now(),
    );

    expect(transaction.state).toBe(
      authorizationUrl.searchParams.get("state"),
    );
    expect(transaction.nonce).toBe(
      authorizationUrl.searchParams.get("nonce"),
    );
    expect(generateCodeChallenge(transaction.codeVerifier)).toBe(
      authorizationUrl.searchParams.get("code_challenge"),
    );

    const verifier = transaction.codeVerifier;
    expect(authorizationUrl.toString()).not.toContain(verifier);
  });

  it("generates independent values for separate login attempts", async () => {
    const firstResponse = await GET();
    const secondResponse = await GET();

    const firstLocation = firstResponse.headers.get("location");
    const secondLocation = secondResponse.headers.get("location");
    expect(firstLocation).not.toBeNull();
    expect(secondLocation).not.toBeNull();

    const firstUrl = new URL(firstLocation as string);
    const secondUrl = new URL(secondLocation as string);

    expect(firstUrl.searchParams.get("state")).not.toBe(
      secondUrl.searchParams.get("state"),
    );
    expect(firstUrl.searchParams.get("nonce")).not.toBe(
      secondUrl.searchParams.get("nonce"),
    );
    expect(firstUrl.searchParams.get("code_challenge")).not.toBe(
      secondUrl.searchParams.get("code_challenge"),
    );

    const firstCookie = firstResponse.cookies.get(OAUTH_TRANSACTION_COOKIE_NAME);
    const secondCookie = secondResponse.cookies.get(OAUTH_TRANSACTION_COOKIE_NAME);
    expect(firstCookie?.value).not.toBe(secondCookie?.value);

    const firstTransaction = await decryptOAuthTransaction(
      firstCookie?.value,
      process.env,
      Date.now(),
    );
    const secondTransaction = await decryptOAuthTransaction(
      secondCookie?.value,
      process.env,
      Date.now(),
    );

    expect(firstTransaction.codeVerifier).not.toBe(
      secondTransaction.codeVerifier,
    );
  });

  it("attaches a local HttpOnly, Lax, /auth, non-Secure, 600-second cookie", async () => {
    const response = await GET();
    const cookie = response.cookies.get(OAUTH_TRANSACTION_COOKIE_NAME);

    expect(cookie).toBeDefined();

    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=lax");
    expect(setCookie).toContain("Path=/auth");
    expect(setCookie).toContain("Max-Age=600");
    expect(setCookie).not.toContain("Secure");
  });

  it("attaches a production Secure cookie with the 600-second lifetime", async () => {
    Reflect.set(process.env, "APP_ENV", "production");
    Reflect.set(process.env, "APP_BASE_URL", "https://studio.example.com");

    const response = await GET();
    const cookie = response.cookies.get(OAUTH_TRANSACTION_COOKIE_NAME);

    expect(cookie).toBeDefined();

    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=lax");
    expect(setCookie).toContain("Path=/auth");
    expect(setCookie).toContain("Max-Age=600");
    expect(setCookie).toContain("Secure");
  });

  it("does not expose the original verifier or encryption key in URL or response body", async () => {
    const response = await GET();
    const location = response.headers.get("location") ?? "";
    const cookie = response.cookies.get(OAUTH_TRANSACTION_COOKIE_NAME);

    expect(cookie).toBeDefined();

    const transaction = await decryptOAuthTransaction(
      cookie?.value,
      process.env,
      Date.now(),
    );

    expect(location).not.toContain(transaction.codeVerifier);
    expect(location).not.toContain(SYNTHETIC_KEY);

    const body = await response.text();
    expect(body).not.toContain(transaction.codeVerifier);
    expect(body).not.toContain(SYNTHETIC_KEY);
  });

  it("returns a generic non-cacheable 500 when Cognito configuration is invalid", async () => {
    Reflect.set(process.env, "APP_ENV", "preview");

    const response = await GET();

    expect(response.status).toBe(500);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("no-store, max-age=0");
    expect(response.headers.get("Pragma")).toBe("no-cache");
    expect(response.headers.get("Expires")).toBe("0");

    const body = await response.json();
    expect(body).toEqual({ error: "Unable to start authentication" });
  });

  it("returns a generic non-cacheable 500 when encryption configuration is invalid", async () => {
    Reflect.set(process.env, "OAUTH_TRANSACTION_ENCRYPTION_KEY", "too-short");

    const response = await GET();

    expect(response.status).toBe(500);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("no-store, max-age=0");

    const body = await response.json();
    expect(body).toEqual({ error: "Unable to start authentication" });
  });
});
