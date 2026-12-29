import "server-only";

import { NextRequest, NextResponse } from "next/server";

import { getCognitoConfig, type CognitoConfig } from "../../../lib/auth/cognito";
import {
  readAdminSessionCookie,
  deleteAdminSessionCookie,
} from "../../../lib/auth/admin-session";
import { deleteSession } from "../../../lib/auth/sessions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SECURITY_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "Referrer-Policy": "no-referrer",
} as const;

function isValidSameOriginPost(
  request: NextRequest,
  appBaseUrl: string,
): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");

  if (secFetchSite !== null && secFetchSite !== "same-origin") {
    return false;
  }

  const origin = request.headers.get("origin");

  if (!origin) {
    return false;
  }

  let configOrigin: string;

  try {
    configOrigin = new URL(appBaseUrl).origin;
  } catch {
    return false;
  }

  return origin === configOrigin;
}

function buildCognitoLogoutUrl(config: CognitoConfig): URL {
  const url = new URL(config.logoutEndpoint);
  url.searchParams.set("client_id", config.appClientId);
  url.searchParams.set("logout_uri", config.logoutCallbackUrl);
  return url;
}

function serverError(): NextResponse<unknown> {
  return NextResponse.json(
    { error: "Logout unavailable" },
    { status: 500, headers: SECURITY_HEADERS },
  );
}

export async function POST(request: NextRequest): Promise<NextResponse<unknown>> {
  // 1. Validate configuration.
  let config: CognitoConfig;

  try {
    config = getCognitoConfig();
  } catch {
    return serverError();
  }

  // 2. Validate request origin.
  if (!isValidSameOriginPost(request, config.appBaseUrl)) {
    return NextResponse.json(
      { error: "Forbidden" },
      { status: 403, headers: SECURITY_HEADERS },
    );
  }

  // 3. Read the administrator session cookie.
  let rawSessionId: string | null;

  try {
    rawSessionId = readAdminSessionCookie(request.cookies);
  } catch {
    return serverError();
  }

  // 4. Construct the trusted Cognito logout URL.
  let logoutUrl: URL;

  try {
    logoutUrl = buildCognitoLogoutUrl(config);
  } catch {
    return serverError();
  }

  // 5. Prepare the 303 redirect response and cookie deletion before DynamoDB.
  let prepared: NextResponse<unknown>;

  try {
    prepared = NextResponse.redirect(logoutUrl, {
      status: 303,
      headers: SECURITY_HEADERS,
    });

    deleteAdminSessionCookie(prepared.cookies);
  } catch {
    return serverError();
  }

  // 6. Delete the DynamoDB session if a canonical ID exists.
  if (rawSessionId) {
    try {
      await deleteSession(rawSessionId);
    } catch {
      // Discard the prepared response — do not clear the browser cookie.
      return serverError();
    }
  }

  // 7. Return the prepared response only after successful session deletion.
  return prepared;
}
