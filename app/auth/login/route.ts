import "server-only";

import { NextResponse } from "next/server";

import { getCognitoConfig } from "../../../lib/auth/cognito";
import {
  generateCodeChallenge,
  generateCodeVerifier,
  generateNonce,
  generateState,
} from "../../../lib/auth/oauth-security";
import { setOAuthTransactionCookie } from "../../../lib/auth/oauth-transaction";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
} as const;

function buildAuthorizationUrl(
  authorizationEndpoint: string,
  clientId: string,
  callbackUrl: string,
  state: string,
  nonce: string,
  codeChallenge: string,
): URL {
  const authorizationUrl = new URL(authorizationEndpoint);

  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("client_id", clientId);
  authorizationUrl.searchParams.set("redirect_uri", callbackUrl);
  authorizationUrl.searchParams.set("scope", "openid email profile");
  authorizationUrl.searchParams.set("state", state);
  authorizationUrl.searchParams.set("nonce", nonce);
  authorizationUrl.searchParams.set("code_challenge", codeChallenge);
  authorizationUrl.searchParams.set("code_challenge_method", "S256");

  return authorizationUrl;
}

export async function GET(): Promise<NextResponse<unknown>> {
  try {
    const cognito = getCognitoConfig();
    const state = generateState();
    const nonce = generateNonce();
    const codeVerifier = generateCodeVerifier();
    const codeChallenge = generateCodeChallenge(codeVerifier);

    const authorizationUrl = buildAuthorizationUrl(
      cognito.authorizationEndpoint,
      cognito.appClientId,
      cognito.callbackUrl,
      state,
      nonce,
      codeChallenge,
    );

    const response = NextResponse.redirect(authorizationUrl, {
      status: 302,
      headers: NO_CACHE_HEADERS,
    });

    await setOAuthTransactionCookie(
      response.cookies,
      {
        state,
        nonce,
        codeVerifier,
      },
    );

    return response;
  } catch {
    return NextResponse.json(
      { error: "Unable to start authentication" },
      {
        status: 500,
        headers: NO_CACHE_HEADERS,
      },
    );
  }
}
