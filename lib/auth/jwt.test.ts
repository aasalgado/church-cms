import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWK,
} from "jose";

import type { CognitoConfig } from "./cognito";
import {
  clearCognitoJwksCache,
  CognitoJwtVerificationError,
  verifyCognitoTokens,
} from "./jwt";

const config: CognitoConfig = {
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

let privateKey: CryptoKey;
let publicKey: CryptoKey;
let publicJwk: JWK;
let jwksState: JWK[];
let jwksFetch: ReturnType<typeof vi.fn<typeof fetch>>;

async function setSigningKey(kid: string): Promise<void> {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  publicKey = pair.publicKey;

  publicJwk = await exportJWK(publicKey);
  publicJwk.kid = kid;
  publicJwk.use = "sig";
  publicJwk.alg = "RS256";
  jwksState = [publicJwk];
}

async function signIdToken(
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = {
    sub: "synthetic-user-sub",
    email: "admin@example.com",
    email_verified: true,
    token_use: "id",
    nonce: "synthetic-nonce",
    iat: now,
    exp: now + 300,
    iss: config.issuer,
    aud: config.appClientId,
    ...overrides,
  };

  return new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: publicJwk.kid })
    .sign(privateKey);
}

async function signAccessToken(
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = {
    sub: "synthetic-user-sub",
    client_id: config.appClientId,
    token_use: "access",
    "cognito:groups": ["cms-admin"],
    iat: now,
    exp: now + 300,
    iss: config.issuer,
    ...overrides,
  };

  return new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: publicJwk.kid })
    .sign(privateKey);
}

beforeEach(async () => {
  clearCognitoJwksCache();
  await setSigningKey("test-key-1");

  jwksFetch = vi.fn<typeof fetch>(async () =>
    new Response(JSON.stringify({ keys: jwksState }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );

  vi.stubGlobal("fetch", jwksFetch);
});

afterEach(() => {
  vi.useRealTimers();
  clearCognitoJwksCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Cognito JWT verification", () => {
  it("returns only a validated cms-admin identity", async () => {
    const idToken = await signIdToken();
    const accessToken = await signAccessToken();

    await expect(
      verifyCognitoTokens(idToken, accessToken, "synthetic-nonce", config),
    ).resolves.toEqual({
      sub: "synthetic-user-sub",
      email: "admin@example.com",
      groups: ["cms-admin"],
    });
  });

  it("rejects invalid signature and tampered tokens", async () => {
    const idToken = await signIdToken();
    const tampered = `${idToken.split(".")[0]}.e30.${idToken.split(".")[2]}`;

    await expect(
      verifyCognitoTokens(
        tampered,
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(CognitoJwtVerificationError);

    await setSigningKey("other-key");
    const differentPair = await generateKeyPair("RS256");
    const now = Math.floor(Date.now() / 1000);
    const wrongSignatureToken = await new SignJWT({
      sub: "synthetic-user-sub",
      email: "admin@example.com",
      email_verified: true,
      token_use: "id",
      nonce: "synthetic-nonce",
      iat: now,
      exp: now + 300,
      iss: config.issuer,
      aud: config.appClientId,
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
      .sign(differentPair.privateKey);

    await expect(
      verifyCognitoTokens(
        wrongSignatureToken,
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(CognitoJwtVerificationError);
  });

  it("rejects wrong issuers", async () => {
    await expect(
      verifyCognitoTokens(
        await signIdToken({ iss: "https://example.com/incorrect" }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/ID token|verification failed/i);

    await expect(
      verifyCognitoTokens(
        await signIdToken(),
        await signAccessToken({ iss: "https://example.com/incorrect" }),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/Access token|verification failed/i);
  });

  it("rejects wrong ID audience and access client ID", async () => {
    await expect(
      verifyCognitoTokens(
        await signIdToken({ aud: "wrong-client" }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(CognitoJwtVerificationError);

    await expect(
      verifyCognitoTokens(
        await signIdToken(),
        await signAccessToken({ client_id: "wrong-client" }),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/client ID/i);
  });

  it("rejects wrong token_use claims", async () => {
    await expect(
      verifyCognitoTokens(
        await signIdToken({ token_use: "access" }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/ID token use/i);

    await expect(
      verifyCognitoTokens(
        await signIdToken(),
        await signAccessToken({ token_use: "id" }),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/Access token use/i);
  });

  it("rejects nonce mismatch and missing nonce", async () => {
    await expect(
      verifyCognitoTokens(
        await signIdToken(),
        await signAccessToken(),
        "wrong-nonce",
        config,
      ),
    ).rejects.toThrow(/nonce mismatch/i);

    await expect(
      verifyCognitoTokens(
        await signIdToken({ nonce: undefined }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/nonce mismatch/i);
  });

  it("requires valid ID subject, email, and verified email", async () => {
    await expect(
      verifyCognitoTokens(
        await signIdToken({ sub: "" }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/sub/i);

    await expect(
      verifyCognitoTokens(
        await signIdToken({ email: "" }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/email/i);

    await expect(
      verifyCognitoTokens(
        await signIdToken({ email_verified: false }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/verified/i);
  });

  it("rejects mismatched subjects", async () => {
    await expect(
      verifyCognitoTokens(
        await signIdToken({ sub: "id-subject" }),
        await signAccessToken({ sub: "access-subject" }),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/different users/i);
  });

  it("rejects missing or malformed groups and missing cms-admin membership", async () => {
    await expect(
      verifyCognitoTokens(
        await signIdToken(),
        await signAccessToken({ "cognito:groups": undefined }),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/groups/i);

    await expect(
      verifyCognitoTokens(
        await signIdToken(),
        await signAccessToken({ "cognito:groups": ["cms-admin", 42] }),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/malformed/i);

    await expect(
      verifyCognitoTokens(
        await signIdToken(),
        await signAccessToken({ "cognito:groups": ["other-group"] }),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/cms-admin|administrator/i);
  });

  it("rejects missing, invalid, expired, and future-issued timestamps", async () => {
    vi.useFakeTimers();

    try {
      const syntheticNowMs = 1_700_000_000_000;
      vi.setSystemTime(syntheticNowMs);
      const now = Math.floor(syntheticNowMs / 1000);

    await expect(
      verifyCognitoTokens(
        await signIdToken({ iat: undefined }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(CognitoJwtVerificationError);

    await expect(
      verifyCognitoTokens(
        await signIdToken({ exp: undefined }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(CognitoJwtVerificationError);

    await expect(
      verifyCognitoTokens(
        await signIdToken({ iat: now - 300, exp: now - 31 }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(CognitoJwtVerificationError);

    await expect(
      verifyCognitoTokens(
        await signIdToken({ iat: now + 30, exp: now + 300 }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).resolves.toBeDefined();

    await expect(
      verifyCognitoTokens(
        await signIdToken({ iat: now + 31, exp: now + 300 }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(CognitoJwtVerificationError);

    await expect(
      verifyCognitoTokens(
        await signIdToken({ iat: now - 300, exp: now - 30 }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(CognitoJwtVerificationError);

    await expect(
      verifyCognitoTokens(
        await signIdToken({ iat: now - 300, exp: now - 29 }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).resolves.toBeDefined();

    await expect(
      verifyCognitoTokens(
        await signIdToken({ iat: now, exp: now }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(CognitoJwtVerificationError);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects non-integer and string timestamp claims", async () => {
    await expect(
      verifyCognitoTokens(
        await signIdToken({ iat: "1700000000" }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(CognitoJwtVerificationError);

    await expect(
      verifyCognitoTokens(
        await signIdToken({ exp: 1700000000.5 }),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(CognitoJwtVerificationError);
  });

  it("rejects unsupported JWT signing algorithms", async () => {
    const secret = new TextEncoder().encode("synthetic-hmac-secret");
    const now = Math.floor(Date.now() / 1000);

    const hsToken = await new SignJWT({
      sub: "synthetic-user-sub",
      email: "admin@example.com",
      email_verified: true,
      token_use: "id",
      nonce: "synthetic-nonce",
      iat: now,
      exp: now + 300,
      iss: config.issuer,
      aud: config.appClientId,
    })
      .setProtectedHeader({ alg: "HS256" })
      .sign(secret);

    await expect(
      verifyCognitoTokens(
        hsToken,
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(/verification failed/i);
  });

  it("caches JWKS lookups and refreshes when a rotated key appears", async () => {
    const firstId = await signIdToken();
    const firstAccess = await signAccessToken();

    await verifyCognitoTokens(firstId, firstAccess, "synthetic-nonce", config);

    expect(jwksFetch).toHaveBeenCalledTimes(1);

    await setSigningKey("test-key-2");
    clearCognitoJwksCache();
    const rotatedId = await signIdToken();
    const rotatedAccess = await signAccessToken();

    await expect(
      verifyCognitoTokens(rotatedId, rotatedAccess, "synthetic-nonce", config),
    ).resolves.toBeDefined();

    expect(jwksFetch.mock.calls.length).toBeGreaterThan(1);
  });

  it("returns safe verification errors when JWKS fetch fails", async () => {
    jwksFetch.mockRejectedValueOnce(new Error("raw-jwks-network-detail"));

    await expect(
      verifyCognitoTokens(
        await signIdToken(),
        await signAccessToken(),
        "synthetic-nonce",
        config,
      ),
    ).rejects.toThrow(CognitoJwtVerificationError);
  });

  it("does not expose token values through verification errors", async () => {
    const secretToken = await signIdToken();

    await expect(
      verifyCognitoTokens(
        secretToken,
        await signAccessToken({ sub: "different-subject" }),
        "synthetic-nonce",
        config,
      ),
    ).rejects.not.toThrow(secretToken);
  });

  it("automatically refreshes an unknown kid after the JWKS cooldown", async () => {
    vi.useFakeTimers();
    clearCognitoJwksCache();

    const firstPair = await generateKeyPair("RS256");
    const secondPair = await generateKeyPair("RS256");

    const firstJwk = await exportJWK(firstPair.publicKey);
    firstJwk.kid = "rotation-key-1";
    firstJwk.use = "sig";
    firstJwk.alg = "RS256";

    const secondJwk = await exportJWK(secondPair.publicKey);
    secondJwk.kid = "rotation-key-2";
    secondJwk.use = "sig";
    secondJwk.alg = "RS256";

    jwksState = [firstJwk];

    const now = Math.floor(Date.now() / 1000);

    const signIdWith = async (
      signingKey: CryptoKey,
      kid: string,
      subject: string,
    ): Promise<string> =>
      new SignJWT({
        sub: subject,
        email: "admin@example.com",
        email_verified: true,
        token_use: "id",
        nonce: "synthetic-nonce",
        iat: now,
        exp: now + 300,
        iss: config.issuer,
        aud: config.appClientId,
      })
        .setProtectedHeader({ alg: "RS256", kid })
        .sign(signingKey);

    const signAccessWith = async (
      signingKey: CryptoKey,
      kid: string,
      subject: string,
    ): Promise<string> =>
      new SignJWT({
        sub: subject,
        client_id: config.appClientId,
        token_use: "access",
        "cognito:groups": ["cms-admin"],
        iat: now,
        exp: now + 300,
        iss: config.issuer,
      })
        .setProtectedHeader({ alg: "RS256", kid })
        .sign(signingKey);

    const firstId = await signIdWith(
      firstPair.privateKey,
      "rotation-key-1",
      "synthetic-user-sub",
    );
    const firstAccess = await signAccessWith(
      firstPair.privateKey,
      "rotation-key-1",
      "synthetic-user-sub",
    );

    await expect(
      verifyCognitoTokens(firstId, firstAccess, "synthetic-nonce", config),
    ).resolves.toBeDefined();

    expect(jwksFetch).toHaveBeenCalledTimes(1);

    jwksState = [firstJwk, secondJwk];

    await vi.advanceTimersByTimeAsync(30_001);

    const secondId = await signIdWith(
      secondPair.privateKey,
      "rotation-key-2",
      "synthetic-user-sub",
    );
    const secondAccess = await signAccessWith(
      secondPair.privateKey,
      "rotation-key-2",
      "synthetic-user-sub",
    );

    await expect(
      verifyCognitoTokens(secondId, secondAccess, "synthetic-nonce", config),
    ).resolves.toBeDefined();

    expect(jwksFetch.mock.calls.length).toBeGreaterThan(1);
  });

  it("rejects malformed JWKS responses safely", async () => {
    const malformedResponses = [
      new Response("not-json", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
      new Response(JSON.stringify({ keys: "not-an-array" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ];

    for (const response of malformedResponses) {
      clearCognitoJwksCache();
      jwksFetch.mockResolvedValueOnce(response);

      const idToken = await signIdToken();
      const accessToken = await signAccessToken();

      await expect(
        verifyCognitoTokens(
          idToken,
          accessToken,
          "synthetic-nonce",
          config,
        ),
      ).rejects.toThrow(CognitoJwtVerificationError);
    }
  });
});
