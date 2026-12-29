import "server-only";

import { getCognitoConfig, type CognitoConfig } from "./cognito";
import { isValidCodeVerifier } from "./oauth-security";

export interface ExchangeAuthorizationCodeInput {
  code: string;
  codeVerifier: string;
  config?: CognitoConfig;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface CognitoTokenResponse {
  idToken: string;
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
}

export class OAuthTokenExchangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OAuthTokenExchangeError";
  }
}

const DEFAULT_TIMEOUT_MS = 10_000;

function requireAuthorizationCode(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new OAuthTokenExchangeError("Authorization code is missing");
  }

  return value;
}

function validateHttpsEndpoint(endpoint: string): URL {
  let url: URL;

  try {
    url = new URL(endpoint);
  } catch {
    throw new OAuthTokenExchangeError("Cognito token endpoint is invalid");
  }

  if (url.protocol !== "https:") {
    throw new OAuthTokenExchangeError("Cognito token endpoint must use HTTPS");
  }

  return url;
}

export async function exchangeAuthorizationCode(
  input: ExchangeAuthorizationCodeInput,
): Promise<CognitoTokenResponse> {
  if (
    typeof input.codeVerifier !== "string" ||
    !isValidCodeVerifier(input.codeVerifier)
  ) {
    throw new OAuthTokenExchangeError("PKCE code verifier is invalid");
  }

  const code = requireAuthorizationCode(input.code);
  const config = input.config ?? getCognitoConfig(input.env ?? process.env);
  const tokenEndpoint = validateHttpsEndpoint(config.tokenEndpoint);
  const fetchImpl = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new OAuthTokenExchangeError("Invalid token request timeout");
  }

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: config.appClientId,
    code,
    redirect_uri: config.callbackUrl,
    code_verifier: input.codeVerifier,
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(tokenEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "Cache-Control": "no-store",
      },
      body: body.toString(),
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new OAuthTokenExchangeError(
        "Cognito rejected the authorization code",
      );
    }

    let payload: unknown;

    try {
      const responseText = await response.text();
      payload = JSON.parse(responseText);
    } catch (error) {
      if (controller.signal.aborted) {
        throw new OAuthTokenExchangeError(
          "Cognito token request timed out",
        );
      }

      throw new OAuthTokenExchangeError(
        "Cognito returned malformed token data",
      );
    }

    if (
      typeof payload !== "object" ||
      payload === null ||
      Array.isArray(payload)
    ) {
      throw new OAuthTokenExchangeError(
        "Cognito returned malformed token data",
      );
    }

    const tokenPayload = payload as Record<string, unknown>;

    if (
      typeof tokenPayload.id_token !== "string" ||
      tokenPayload.id_token.trim() === ""
    ) {
      throw new OAuthTokenExchangeError(
        "Cognito returned malformed token data",
      );
    }

    if (
      typeof tokenPayload.access_token !== "string" ||
      tokenPayload.access_token.trim() === ""
    ) {
      throw new OAuthTokenExchangeError(
        "Cognito returned malformed token data",
      );
    }

    if (tokenPayload.token_type !== "Bearer") {
      throw new OAuthTokenExchangeError(
        "Cognito returned malformed token data",
      );
    }

    if (
      typeof tokenPayload.expires_in !== "number" ||
      !Number.isSafeInteger(tokenPayload.expires_in) ||
      tokenPayload.expires_in <= 0
    ) {
      throw new OAuthTokenExchangeError(
        "Cognito returned malformed token data",
      );
    }

    return {
      idToken: tokenPayload.id_token,
      accessToken: tokenPayload.access_token,
      tokenType: "Bearer",
      expiresIn: tokenPayload.expires_in,
    };
  } catch (error) {
    if (controller.signal.aborted) {
      throw new OAuthTokenExchangeError(
        "Cognito token request timed out",
      );
    }

    if (error instanceof OAuthTokenExchangeError) {
      throw error;
    }

    if (
      typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError"
    ) {
      throw new OAuthTokenExchangeError(
        "Cognito token request timed out",
      );
    }

    throw new OAuthTokenExchangeError(
      "Cognito token request failed",
    );
  } finally {
    clearTimeout(timeout);
  }
}
