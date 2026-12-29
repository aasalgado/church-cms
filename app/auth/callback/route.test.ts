import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  OAuthTokenExchangeError: class OAuthTokenExchangeError extends Error {},
  CognitoJwtVerificationError: class CognitoJwtVerificationError extends Error {},
  getCognitoConfig: vi.fn(),
  exchangeAuthorizationCode: vi.fn(),
  verifyCognitoTokens: vi.fn(),
  createSession: vi.fn(),
  deleteSession: vi.fn(),
  setAdminSessionCookie: vi.fn(),
  deleteOAuthTransactionCookie: vi.fn(),
}));

vi.mock("../../../lib/auth/cognito", () => ({
  getCognitoConfig: mocks.getCognitoConfig,
}));

vi.mock("../../../lib/auth/oauth-tokens", () => ({
  OAuthTokenExchangeError: mocks.OAuthTokenExchangeError,
  exchangeAuthorizationCode: mocks.exchangeAuthorizationCode,
}));

vi.mock("../../../lib/auth/jwt", () => ({
  CognitoJwtVerificationError: mocks.CognitoJwtVerificationError,
  verifyCognitoTokens: mocks.verifyCognitoTokens,
}));

vi.mock("../../../lib/auth/sessions", () => ({
  createSession: mocks.createSession,
  deleteSession: mocks.deleteSession,
}));

vi.mock("../../../lib/auth/admin-session", () => ({
  setAdminSessionCookie: mocks.setAdminSessionCookie,
}));

vi.mock("../../../lib/auth/oauth-transaction", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/auth/oauth-transaction")>(
    "../../../lib/auth/oauth-transaction",
  );

  return {
    ...actual,
    deleteOAuthTransactionCookie: mocks.deleteOAuthTransactionCookie,
  };
});

import { NextRequest } from "next/server";
import { Buffer } from "node:buffer";
import {
  decryptOAuthTransaction,
  encryptOAuthTransaction,
  OAUTH_TRANSACTION_COOKIE_NAME,
} from "../../../lib/auth/oauth-transaction";
import { generateCodeChallenge } from "../../../lib/auth/oauth-security";
import { GET } from "./route";

const NOW = 1_700_000_000_000;
const SYNTHETIC_KEY = Buffer.alloc(32, 7).toString("base64url");
const STATE = Buffer.alloc(32, 2).toString("base64url");
const NONCE = Buffer.alloc(32, 3).toString("base64url");
const VERIFIER = "A".repeat(43);
const SESSION_ID = Buffer.alloc(32, 9).toString("base64url");

const config = {
  region: "us-west-1",
  userPoolId: "us-west-1_examplepool",
  appClientId: "exampleappclientid",
  domainPrefix: "example-cms-login",
  appBaseUrl: "http://localhost:3000",
  callbackUrl: "http://localhost:3000/auth/callback",
  logoutCallbackUrl: "http://localhost:3000/",
  authorizationEndpoint:
    "https://example-cms-login.auth.us-west-1.amazoncognito.com/oauth2/authorize",
  tokenEndpoint:
    "https://example-cms-login.auth.us-west-1.amazoncognito.com/oauth2/token",
  logoutEndpoint:
    "https://example-cms-login.auth.us-west-1.amazoncognito.com/logout",
  issuer:
    "https://cognito-idp.us-west-1.amazonaws.com/us-west-1_examplepool",
  jwksUrl:
    "https://cognito-idp.us-west-1.amazonaws.com/us-west-1_examplepool/.well-known/jwks.json",
};

const environmentKeys = [
  "NODE_ENV",
  "APP_ENV",
  "APP_BASE_URL",
  "OAUTH_TRANSACTION_ENCRYPTION_KEY",
] as const;

const originalEnvironment = new Map<string, string | undefined>();

async function makeRequest(
  query = `code=synthetic-code&state=${STATE}`,
  includeTransaction = true,
  transactionOverrides: Partial<{
    state: string;
    nonce: string;
    codeVerifier: string;
  }> = {},
): Promise<NextRequest> {
  const headers = new Headers();

  if (includeTransaction) {
    const transaction = {
      state: STATE,
      nonce: NONCE,
      codeVerifier: VERIFIER,
      ...transactionOverrides,
    };

    const encrypted = await encryptOAuthTransaction(
      transaction,
      process.env,
      Date.now(),
    );

    headers.set(
      "cookie",
      `${OAUTH_TRANSACTION_COOKIE_NAME}=${encrypted}`,
    );
  }

  return new NextRequest(`http://unexpected.example/auth/callback?${query}`, {
    headers,
  });
}

beforeEach(() => {
  vi.clearAllMocks();

  for (const key of environmentKeys) {
    originalEnvironment.set(key, process.env[key]);
  }

  Reflect.set(process.env, "NODE_ENV", "test");
  Reflect.set(process.env, "APP_ENV", "local");
  Reflect.set(process.env, "APP_BASE_URL", "http://localhost:3000");
  Reflect.set(process.env, "OAUTH_TRANSACTION_ENCRYPTION_KEY", SYNTHETIC_KEY);

  mocks.getCognitoConfig.mockReturnValue(config);
  mocks.exchangeAuthorizationCode.mockResolvedValue({
    idToken: "synthetic-id-token",
    accessToken: "synthetic-access-token",
    tokenType: "Bearer",
    expiresIn: 3600,
  });
  mocks.verifyCognitoTokens.mockResolvedValue({
    sub: "synthetic-user-sub",
    email: "admin@example.com",
    groups: ["cms-admin"],
  });
  mocks.createSession.mockResolvedValue({
    rawSessionId: SESSION_ID,
    session: {
      sessionHash: "synthetic-session-hash",
      sub: "synthetic-user-sub",
      email: "admin@example.com",
      groups: ["cms-admin"],
      createdAt: NOW,
      updatedAt: NOW,
      sessionExpiresAt: NOW + 24 * 60 * 60 * 1000,
      ttl: NOW + 24 * 60 * 60 * 1000,
    },
  });
  mocks.deleteSession.mockResolvedValue(undefined);

  mocks.setAdminSessionCookie.mockImplementation(
    (store: { set: (name: string, value: string, options?: object) => unknown },
      rawSessionId: string,
      sessionExpiresAt: number,
    ) => {
      const remainingLifetime = sessionExpiresAt - NOW;
      store.set("cms_admin_session", rawSessionId, {
        httpOnly: true,
        sameSite: "lax",
        secure: false,
        path: "/",
        maxAge: Math.floor(remainingLifetime / 1000),
        expires: new Date(sessionExpiresAt),
      });
    },
  );

  mocks.deleteOAuthTransactionCookie.mockImplementation(
    (store: { set: (name: string, value: string, options?: object) => unknown }) => {
      store.set("oauth_transaction", "", {
        httpOnly: true,
        sameSite: "lax",
        secure: false,
        path: "/auth",
        maxAge: 0,
        expires: new Date(0),
      });
    },
  );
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
  vi.restoreAllMocks();
});

describe("authentication callback route", () => {
  it("authenticates successfully in exact call order and redirects to the trusted app origin", async () => {
    mocks.exchangeAuthorizationCode.mockResolvedValue({
      idToken: "synthetic-id-token",
      accessToken: "synthetic-access-token",
      tokenType: "Bearer",
      expiresIn: 3600,
    });
    mocks.verifyCognitoTokens.mockImplementation(async () => ({
      sub: "synthetic-user-sub",
      email: "admin@example.com",
      groups: ["cms-admin"],
    }));
    mocks.createSession.mockResolvedValue({
      rawSessionId: SESSION_ID,
      session: {
        sessionHash: "synthetic-session-hash",
        sub: "synthetic-user-sub",
        email: "admin@example.com",
        groups: ["cms-admin"],
        createdAt: NOW,
        updatedAt: NOW,
        sessionExpiresAt: NOW + 24 * 60 * 60 * 1000,
        ttl: NOW + 24 * 60 * 60 * 1000,
      },
    });

    const request = await makeRequest();
    const cookie = request.cookies.get(OAUTH_TRANSACTION_COOKIE_NAME);
    if (!cookie) throw new Error("Missing test OAuth cookie");
    await decryptOAuthTransaction(cookie.value, process.env, Date.now());

    const response = await GET(request);

    expect(response.status).toBe(302);

    expect(response.headers.get("location")).toBe("http://localhost:3000/admin");
    expect(mocks.exchangeAuthorizationCode.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.verifyCognitoTokens.mock.invocationCallOrder[0],
    );
    expect(mocks.verifyCognitoTokens.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.createSession.mock.invocationCallOrder[0],
    );
    expect(mocks.createSession.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.setAdminSessionCookie.mock.invocationCallOrder[0],
    );
    expect(mocks.setAdminSessionCookie.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.deleteOAuthTransactionCookie.mock.invocationCallOrder[0],
    );

    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("cms_admin_session=");
    expect(setCookie).toContain("oauth_transaction=");
    expect(setCookie).toContain("Path=/auth");
    expect(setCookie).toContain("Path=/");
    expect(response.headers.get("Cache-Control")).toBe("no-store, max-age=0");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  });

  it("rejects missing, duplicate, empty, and whitespace callback parameters", async () => {
    const missingCode = await makeRequest("state=" + STATE);
    expect((await GET(missingCode)).status).toBe(400);

    const duplicateCode = await makeRequest("code=a&code=b&state=" + STATE);
    expect((await GET(duplicateCode)).status).toBe(400);

    const missingState = await makeRequest("code=synthetic-code");
    expect((await GET(missingState)).status).toBe(400);

    const emptyState = await makeRequest("code=synthetic-code&state=");
    expect((await GET(emptyState)).status).toBe(400);

    const whitespaceCode = await makeRequest("code=%20%20&state=" + STATE);
    expect((await GET(whitespaceCode)).status).toBe(400);

    expect(mocks.exchangeAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects Cognito errors and unexpected error_description parameters", async () => {
    const cognitoError = await makeRequest("error=access_denied&state=" + STATE);
    expect((await GET(cognitoError)).status).toBe(400);

    const unexpectedDescription = await makeRequest(
      "code=synthetic-code&state=" + STATE + "&error_description=unexpected",
    );
    expect((await GET(unexpectedDescription)).status).toBe(400);

    expect(mocks.exchangeAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects malformed, Unicode, and noncanonical returned states", async () => {
    const malformed = await makeRequest("code=synthetic-code&state=bad");
    expect((await GET(malformed)).status).toBe(400);

    const unicode = await makeRequest("code=synthetic-code&state=" + encodeURIComponent("A".repeat(42) + "é"));
    expect((await GET(unicode)).status).toBe(400);

    const noncanonical = await makeRequest("code=synthetic-code&state=" + "A".repeat(42) + "B");
    expect((await GET(noncanonical)).status).toBe(400);

    expect(mocks.exchangeAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects state mismatch before token exchange", async () => {
    const mismatched = Buffer.alloc(32, 4).toString("base64url");
    const request = await makeRequest("code=synthetic-code&state=" + mismatched);

    expect((await GET(request)).status).toBe(400);
    expect(mocks.exchangeAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects missing, tampered, and expired OAuth transaction cookies", async () => {
    const missing = await makeRequest(undefined, false);
    expect((await GET(missing)).status).toBe(400);

    const tamperedHeaders = new Headers({
      cookie: `${OAUTH_TRANSACTION_COOKIE_NAME}=not-a-real-jwe`,
    });
    const tampered = new NextRequest(
      `http://unexpected.example/auth/callback?code=synthetic-code&state=${STATE}`,
      { headers: tamperedHeaders },
    );
    expect((await GET(tampered)).status).toBe(400);

    const expiredTransaction = await encryptOAuthTransaction(
      { state: STATE, nonce: NONCE, codeVerifier: VERIFIER },
      process.env,
      NOW,
    );
    const expiredHeaders = new Headers({
      cookie: `${OAUTH_TRANSACTION_COOKIE_NAME}=${expiredTransaction}`,
    });
    const expired = new NextRequest(
      `http://unexpected.example/auth/callback?code=synthetic-code&state=${STATE}`,
      { headers: expiredHeaders },
    );
    expect((await GET(expired)).status).toBe(400);
  });

  it("handles token exchange and JWT verification failures without sensitive leakage", async () => {
    mocks.exchangeAuthorizationCode.mockRejectedValue(
      new mocks.OAuthTokenExchangeError("exchange failed"),
    );

    const exchangeRequest = await makeRequest();
    const exchangeResponse = await GET(exchangeRequest);
    expect(exchangeResponse.status).toBe(401);

    vi.clearAllMocks();
    mocks.getCognitoConfig.mockReturnValue(config);
    mocks.exchangeAuthorizationCode.mockResolvedValue({
      idToken: "synthetic-id-token",
      accessToken: "synthetic-access-token",
      tokenType: "Bearer",
      expiresIn: 3600,
    });
    mocks.deleteOAuthTransactionCookie.mockImplementation(() => undefined);

    mocks.verifyCognitoTokens.mockRejectedValue(
      new mocks.CognitoJwtVerificationError("verification failed"),
    );

    const jwtRequest = await makeRequest();
    const jwtResponse = await GET(jwtRequest);
    expect(mocks.verifyCognitoTokens).toHaveBeenCalledTimes(1);
    expect(jwtResponse.status).toBe(403);

    const body = await jwtResponse.json();
    expect(JSON.stringify(body)).not.toContain("synthetic-id-token");
    expect(JSON.stringify(body)).not.toContain("synthetic-access-token");
  });

  it("rejects missing cms-admin membership", async () => {
    mocks.verifyCognitoTokens.mockResolvedValue({
      sub: "synthetic-user-sub",
      email: "admin@example.com",
      groups: ["other-group"],
    });

    const request = await makeRequest();
    const response = await GET(request);

    expect(response.status).toBe(403);
  });

  it("handles DynamoDB session creation failures safely", async () => {
    mocks.createSession.mockRejectedValue(new Error("raw-dynamodb-detail"));

    const request = await makeRequest();
    const response = await GET(request);

    expect(response.status).toBe(500);
    expect(response.headers.get("location")).toBeNull();
    const body = await response.json();
    expect(JSON.stringify(body)).not.toContain("raw-dynamodb-detail");
  });

  it("rolls back the session after response construction failure", async () => {
    mocks.setAdminSessionCookie.mockImplementation(() => {
      throw new Error("response-cookie-failure");
    });

    const request = await makeRequest();
    const response = await GET(request);

    expect(response.status).toBe(500);
    expect(mocks.deleteSession).toHaveBeenCalledWith(SESSION_ID);
  });

  it("preserves an existing administrator cookie on failure", async () => {
    const headers = new Headers({
      cookie: "cms_admin_session=existing-session" +
        `; ${OAUTH_TRANSACTION_COOKIE_NAME}=ignored`,
    });

    const request = new NextRequest(
      "http://unexpected.example/auth/callback?code=synthetic-code&state=bad",
      { headers },
    );

    const response = await GET(request);

    expect(response.status).toBe(400);
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).not.toContain("cms_admin_session=");
  });

  it("cleans temporary cookies and returns no-store headers on failure", async () => {
    const request = await makeRequest("state=" + STATE);
    const response = await GET(request);

    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("no-store, max-age=0");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  });

  it("tolerates rollback and temporary-cookie cleanup failures", async () => {
    mocks.setAdminSessionCookie.mockImplementation(() => {
      throw new Error("response-cookie-failure");
    });
    mocks.deleteSession.mockRejectedValue(new Error("rollback-failed"));
    mocks.deleteOAuthTransactionCookie.mockImplementation(() => {
      throw new Error("cleanup-failed");
    });

    const request = await makeRequest();
    const response = await GET(request);

    expect(response.status).toBe(500);
  });
});
