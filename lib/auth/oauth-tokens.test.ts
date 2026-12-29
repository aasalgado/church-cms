import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { CognitoConfig } from "./cognito";
import {
  exchangeAuthorizationCode,
  OAuthTokenExchangeError,
} from "./oauth-tokens";

const validConfig: CognitoConfig = {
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

const validVerifier = "A".repeat(43);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Cognito authorization code exchange", () => {
  it("exchanges a code and excludes refresh tokens from the result", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
      expect(init?.method).toBe("POST");
      expect(init?.cache).toBe("no-store");
      expect(init?.redirect).toBe("error");
      expect(init?.headers).toMatchObject({
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "Cache-Control": "no-store",
      });

      const body = new URLSearchParams(String(init?.body));
      expect(body.get("grant_type")).toBe("authorization_code");
      expect(body.get("client_id")).toBe(validConfig.appClientId);
      expect(body.get("code")).toBe("synthetic-code");
      expect(body.get("redirect_uri")).toBe(validConfig.callbackUrl);
      expect(body.get("code_verifier")).toBe(validVerifier);
      expect(body.has("client_secret")).toBe(false);

      return new Response(
        JSON.stringify({
          id_token: "synthetic-id-token",
          access_token: "synthetic-access-token",
          refresh_token: "synthetic-refresh-token",
          token_type: "Bearer",
          expires_in: 3600,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await exchangeAuthorizationCode({
      code: "synthetic-code",
      codeVerifier: validVerifier,
      config: validConfig,
      fetchImpl,
      timeoutMs: 500,
    });

    expect(result).toEqual({
      idToken: "synthetic-id-token",
      accessToken: "synthetic-access-token",
      tokenType: "Bearer",
      expiresIn: 3600,
    });
    expect(JSON.stringify(result)).not.toContain("synthetic-refresh-token");
  });

  it("rejects an invalid PKCE verifier before fetch", async () => {
    const fetchImpl = vi.fn<typeof fetch>();

    await expect(
      exchangeAuthorizationCode({
        code: "synthetic-code",
        codeVerifier: "invalid\nverifier",
        config: validConfig,
        fetchImpl,
      }),
    ).rejects.toThrow(OAuthTokenExchangeError);

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects an empty authorization code before fetch", async () => {
    const fetchImpl = vi.fn<typeof fetch>();

    await expect(
      exchangeAuthorizationCode({
        code: "   ",
        codeVerifier: validVerifier,
        config: validConfig,
        fetchImpl,
      }),
    ).rejects.toThrow(/Authorization code/);

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects non-HTTPS token endpoints", async () => {
    await expect(
      exchangeAuthorizationCode({
        code: "synthetic-code",
        codeVerifier: validVerifier,
        config: {
          ...validConfig,
          tokenEndpoint: "http://example.com/oauth2/token",
        },
        fetchImpl: vi.fn<typeof fetch>(),
      }),
    ).rejects.toThrow(/HTTPS/);
  });

  it("does not expose HTTP error response contents", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      new Response("sensitive-cognito-error", {
        status: 400,
        headers: { "Content-Type": "text/plain" },
      }),
    );

    await expect(
      exchangeAuthorizationCode({
        code: "synthetic-code",
        codeVerifier: validVerifier,
        config: validConfig,
        fetchImpl,
      }),
    ).rejects.toThrow(/rejected/);

    await expect(
      exchangeAuthorizationCode({
        code: "synthetic-code",
        codeVerifier: validVerifier,
        config: validConfig,
        fetchImpl,
      }),
    ).rejects.not.toThrow(/sensitive-cognito-error/);
  });

  it("rejects malformed JSON and non-object JSON", async () => {
    const malformedFetch = vi.fn<typeof fetch>(async () =>
      new Response("not-json", { status: 200 }),
    );

    await expect(
      exchangeAuthorizationCode({
        code: "synthetic-code",
        codeVerifier: validVerifier,
        config: validConfig,
        fetchImpl: malformedFetch,
      }),
    ).rejects.toThrow(/malformed/i);

    const arrayFetch = vi.fn<typeof fetch>(async () =>
      new Response("[]", { status: 200 }),
    );

    await expect(
      exchangeAuthorizationCode({
        code: "synthetic-code",
        codeVerifier: validVerifier,
        config: validConfig,
        fetchImpl: arrayFetch,
      }),
    ).rejects.toThrow(/malformed/i);
  });

  it("rejects missing or invalid token fields", async () => {
    const payloads: unknown[] = [
      {},
      { id_token: "", access_token: "a", token_type: "Bearer", expires_in: 3600 },
      { id_token: "i", access_token: "", token_type: "Bearer", expires_in: 3600 },
      { id_token: "i", access_token: "a", token_type: "bearer", expires_in: 3600 },
      { id_token: "i", access_token: "a", token_type: "Bearer", expires_in: 0 },
      { id_token: "i", access_token: "a", token_type: "Bearer", expires_in: "3600" },
    ];

    for (const payload of payloads) {
      const fetchImpl = vi.fn<typeof fetch>(async () =>
        new Response(JSON.stringify(payload), { status: 200 }),
      );

      await expect(
        exchangeAuthorizationCode({
          code: "synthetic-code",
          codeVerifier: validVerifier,
          config: validConfig,
          fetchImpl,
        }),
      ).rejects.toThrow(OAuthTokenExchangeError);
    }
  });

  it("maps network failures to a safe error", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new Error("raw-network-detail");
    });

    await expect(
      exchangeAuthorizationCode({
        code: "synthetic-code",
        codeVerifier: validVerifier,
        config: validConfig,
        fetchImpl,
      }),
    ).rejects.toThrow(/failed/i);

    await expect(
      exchangeAuthorizationCode({
        code: "synthetic-code",
        codeVerifier: validVerifier,
        config: validConfig,
        fetchImpl,
      }),
    ).rejects.not.toThrow(/raw-network-detail/);
  });

  it("distinguishes timeout before response headers", async () => {
    vi.useFakeTimers();

    const fetchImpl = vi.fn<typeof fetch>((_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      }),
    );

    const promise = exchangeAuthorizationCode({
      code: "synthetic-code",
      codeVerifier: validVerifier,
      config: validConfig,
      fetchImpl,
      timeoutMs: 25,
    });

    const assertion = expect(promise).rejects.toThrow(/timed out/i);

    await vi.advanceTimersByTimeAsync(25);

    await assertion;
  });

  it("keeps timeout active while consuming the response body", async () => {
    vi.useFakeTimers();

    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
      const response = new Response("{}", { status: 200 });

      vi.spyOn(response, "text").mockImplementation(() =>
        new Promise<string>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
      );

      return response;
    });

    const promise = exchangeAuthorizationCode({
      code: "synthetic-code",
      codeVerifier: validVerifier,
      config: validConfig,
      fetchImpl,
      timeoutMs: 25,
    });

    const assertion = expect(promise).rejects.toThrow(/timed out/i);

    await vi.advanceTimersByTimeAsync(25);

    await assertion;
  });

  it("does not retry authorization code exchanges", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      new Response("unavailable", { status: 503 }),
    );

    await expect(
      exchangeAuthorizationCode({
        code: "synthetic-code",
        codeVerifier: validVerifier,
        config: validConfig,
        fetchImpl,
      }),
    ).rejects.toThrow(OAuthTokenExchangeError);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
