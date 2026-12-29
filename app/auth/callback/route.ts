import "server-only";

import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { getCognitoConfig } from "../../../lib/auth/cognito";
import {
  deleteOAuthTransactionCookie,
  readOAuthTransactionCookie,
} from "../../../lib/auth/oauth-transaction";
import {
  exchangeAuthorizationCode,
  OAuthTokenExchangeError,
} from "../../../lib/auth/oauth-tokens";
import {
  CognitoJwtVerificationError,
  verifyCognitoTokens,
} from "../../../lib/auth/jwt";
import {
  createSession,
  deleteSession,
} from "../../../lib/auth/sessions";
import { setAdminSessionCookie } from "../../../lib/auth/admin-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  "Referrer-Policy": "no-referrer",
} as const;

function createFailureResponse(status: number): NextResponse<unknown> {
  const response = NextResponse.json(
    { error: "Authentication failed" },
    {
      status,
      headers: NO_CACHE_HEADERS,
    },
  );

  try {
    deleteOAuthTransactionCookie(response.cookies);
  } catch {
    // Cleanup errors must not replace the safe authentication response.
  }

  return response;
}

function readRequiredUniqueParameter(
  searchParams: URLSearchParams,
  name: "code" | "state",
): string | null {
  const values = searchParams.getAll(name);

  if (values.length !== 1) {
    return null;
  }

  const value = values[0];

  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }

  return value;
}

function isCanonicalState(value: string): boolean {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) {
    return false;
  }

  const decoded = Buffer.from(value, "base64url");
  return decoded.byteLength === 32 && decoded.toString("base64url") === value;
}

function isExactStateMatch(returnedState: string, originalState: string): boolean {
  if (returnedState.length !== originalState.length) {
    return false;
  }

  return timingSafeEqual(
    Buffer.from(returnedState, "ascii"),
    Buffer.from(originalState, "ascii"),
  );
}

export async function GET(request: NextRequest): Promise<NextResponse<unknown>> {
  let rawSessionId: string | null = null;

  try {
    const searchParams = request.nextUrl.searchParams;

    const errorValues = searchParams.getAll("error");

    if (errorValues.length > 0) {
      if (
        errorValues.length !== 1 ||
        errorValues[0].trim() === ""
      ) {
        return createFailureResponse(400);
      }

      return createFailureResponse(400);
    }

    if (searchParams.getAll("error_description").length > 0) {
      return createFailureResponse(400);
    }

    const code = readRequiredUniqueParameter(searchParams, "code");
    const state = readRequiredUniqueParameter(searchParams, "state");

    if (!code || !state) {
      return createFailureResponse(400);
    }

    if (!isCanonicalState(state)) {
      return createFailureResponse(400);
    }

    let transaction;

    try {
      transaction = await readOAuthTransactionCookie(request.cookies);
    } catch {
      return createFailureResponse(400);
    }

    if (!transaction) {
      return createFailureResponse(400);
    }

    if (!isExactStateMatch(state, transaction.state)) {
      return createFailureResponse(400);
    }

    const config = getCognitoConfig();

    let tokenResponse;

    try {
      tokenResponse = await exchangeAuthorizationCode({
        code,
        codeVerifier: transaction.codeVerifier,
        config,
      });
    } catch (error) {
      if (error instanceof OAuthTokenExchangeError) {
        return createFailureResponse(401);
      }

      return createFailureResponse(500);
    }

    let identity;

    try {
      identity = await verifyCognitoTokens(
        tokenResponse.idToken,
        tokenResponse.accessToken,
        transaction.nonce,
        config,
      );
    } catch (error) {
      if (error instanceof CognitoJwtVerificationError) {
        return createFailureResponse(403);
      }

      return createFailureResponse(500);
    }

    if (!identity.groups.includes("cms-admin")) {
      return createFailureResponse(403);
    }

    let session;

    try {
      session = await createSession({
        sub: identity.sub,
        email: identity.email,
        groups: identity.groups,
      });
    } catch {
      return createFailureResponse(500);
    }

    rawSessionId = session.rawSessionId;

    try {
      const adminUrl = new URL("/admin", `${config.appBaseUrl}/`);
      const response = NextResponse.redirect(adminUrl, {
        status: 302,
        headers: NO_CACHE_HEADERS,
      });

      setAdminSessionCookie(
        response.cookies,
        rawSessionId,
        session.session.sessionExpiresAt,
      );

      try {
        deleteOAuthTransactionCookie(response.cookies);
      } catch {
        throw new Error("Temporary OAuth cookie cleanup failed");
      }

      return response;
    } catch {
      if (rawSessionId) {
        try {
          await deleteSession(rawSessionId);
        } catch {
          // Rollback is best-effort and must not expose details.
        }
      }

      return createFailureResponse(500);
    }
  } catch {
    return createFailureResponse(500);
  }
}
