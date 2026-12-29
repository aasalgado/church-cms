import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  getCognitoConfig: vi.fn(),
  readAdminSessionCookie: vi.fn(),
  deleteAdminSessionCookie: vi.fn(),
  deleteSession: vi.fn(),
}));

vi.mock("../../../lib/auth/cognito", () => ({
  getCognitoConfig: mocks.getCognitoConfig,
}));

vi.mock("../../../lib/auth/admin-session", () => ({
  readAdminSessionCookie: mocks.readAdminSessionCookie,
  deleteAdminSessionCookie: mocks.deleteAdminSessionCookie,
}));

vi.mock("../../../lib/auth/sessions", () => ({
  deleteSession: mocks.deleteSession,
}));

import { Buffer } from "node:buffer";
import { NextRequest } from "next/server";
import { POST } from "./route";

const RAW_SESSION_ID = Buffer.alloc(32, 9).toString("base64url");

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

function makeRequest(options: {
  origin?: string | null;
  secFetchSite?: string;
  sessionCookie?: string;
} = {}): NextRequest {
  const headers = new Headers();

  if (options.origin !== null) {
    headers.set("origin", options.origin ?? "http://localhost:3000");
  }

  if (options.secFetchSite !== undefined) {
    headers.set("sec-fetch-site", options.secFetchSite);
  }

  if (options.sessionCookie !== undefined) {
    headers.set("cookie", `cms_admin_session=${options.sessionCookie}`);
  }

  return new NextRequest("http://localhost:3000/auth/logout", {
    method: "POST",
    headers,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCognitoConfig.mockReturnValue(config);
  mocks.readAdminSessionCookie.mockReturnValue(RAW_SESSION_ID);
  mocks.deleteAdminSessionCookie.mockImplementation(() => undefined);
  mocks.deleteSession.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("logout route", () => {
  describe("successful logout", () => {
    it("redirects to the Cognito logout URL with correct client_id and logout_uri", async () => {
      const response = await POST(makeRequest());

      expect(response.status).toBe(303);

      const location = response.headers.get("location");
      expect(location).not.toBeNull();

      const logoutUrl = new URL(location as string);
      expect(logoutUrl.origin).toBe(
        "https://example-cms-login.auth.us-west-1.amazoncognito.com",
      );
      expect(logoutUrl.pathname).toBe("/logout");
      expect(logoutUrl.searchParams.get("client_id")).toBe("exampleappclientid");
      expect(logoutUrl.searchParams.get("logout_uri")).toBe("http://localhost:3000/");
    });

    it("calls deleteSession with the raw session ID", async () => {
      await POST(makeRequest());

      expect(mocks.deleteSession).toHaveBeenCalledOnce();
      expect(mocks.deleteSession).toHaveBeenCalledWith(RAW_SESSION_ID);
    });

    it("calls deleteAdminSessionCookie on the response", async () => {
      await POST(makeRequest());

      expect(mocks.deleteAdminSessionCookie).toHaveBeenCalledOnce();
    });

    it("applies no-cache and referrer-policy headers on success", async () => {
      const response = await POST(makeRequest());

      expect(response.headers.get("Cache-Control")).toBe("no-store, max-age=0");
      expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    });

    it("skips deleteSession and still redirects when no session cookie is present", async () => {
      mocks.readAdminSessionCookie.mockReturnValue(null);

      const response = await POST(makeRequest());

      expect(response.status).toBe(303);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
      expect(mocks.deleteAdminSessionCookie).toHaveBeenCalledOnce();
    });

    it("skips deleteSession and still redirects when the session cookie is malformed", async () => {
      mocks.readAdminSessionCookie.mockReturnValue(null);

      const response = await POST(makeRequest({ sessionCookie: "not-valid" }));

      expect(response.status).toBe(303);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
    });

    it("accepts an already-deleted or expired session via idempotent deleteSession", async () => {
      // deleteSession is unconditional — no preceding getSession lookup.
      // DynamoDB DeleteCommand on a missing item is a no-op, so this succeeds.
      mocks.deleteSession.mockResolvedValue(undefined);

      const response = await POST(makeRequest());

      expect(response.status).toBe(303);
      expect(mocks.deleteSession).toHaveBeenCalledWith(RAW_SESSION_ID);
    });

    it("passes Sec-Fetch-Site: same-origin with a valid origin", async () => {
      const response = await POST(
        makeRequest({ secFetchSite: "same-origin" }),
      );

      expect(response.status).toBe(303);
    });

    it("does not include session ID, hash, or token in the redirect location", async () => {
      const response = await POST(makeRequest());

      const location = response.headers.get("location") ?? "";
      expect(location).not.toContain(RAW_SESSION_ID);
    });
  });

  describe("same-origin validation", () => {
    it("rejects a cross-origin Origin header with 403", async () => {
      const response = await POST(
        makeRequest({ origin: "https://attacker.example.com" }),
      );

      expect(response.status).toBe(403);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
      expect(mocks.deleteAdminSessionCookie).not.toHaveBeenCalled();
    });

    it("rejects a missing Origin header with 403", async () => {
      const response = await POST(makeRequest({ origin: null }));

      expect(response.status).toBe(403);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
    });

    it("rejects an incorrect protocol in the Origin header with 403", async () => {
      const response = await POST(
        makeRequest({ origin: "https://localhost:3000" }),
      );

      expect(response.status).toBe(403);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
    });

    it("rejects an incorrect port in the Origin header with 403", async () => {
      const response = await POST(
        makeRequest({ origin: "http://localhost:9999" }),
      );

      expect(response.status).toBe(403);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
    });

    it("rejects an Origin header containing a path even when the origin matches", async () => {
      const response = await POST(
        makeRequest({ origin: "http://localhost:3000/auth/logout" }),
      );

      expect(response.status).toBe(403);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
    });

    it("rejects an Origin header containing a query parameter even when the origin matches", async () => {
      const response = await POST(
        makeRequest({ origin: "http://localhost:3000?foo=bar" }),
      );

      expect(response.status).toBe(403);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
    });

    it("rejects an Origin header containing a fragment even when the origin matches", async () => {
      const response = await POST(
        makeRequest({ origin: "http://localhost:3000#section" }),
      );

      expect(response.status).toBe(403);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
    });

    it("rejects an Origin header containing credentials even when the origin matches", async () => {
      const response = await POST(
        makeRequest({ origin: "http://user:pass@localhost:3000" }),
      );

      expect(response.status).toBe(403);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
    });

    it("rejects Sec-Fetch-Site: cross-site even with a matching Origin", async () => {
      const response = await POST(
        makeRequest({ secFetchSite: "cross-site" }),
      );

      expect(response.status).toBe(403);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
    });

    it("rejects Sec-Fetch-Site: none even with a matching Origin", async () => {
      const response = await POST(
        makeRequest({ secFetchSite: "none" }),
      );

      expect(response.status).toBe(403);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
    });

    it("applies security headers on 403 responses", async () => {
      const response = await POST(makeRequest({ origin: null }));

      expect(response.headers.get("Cache-Control")).toBe("no-store, max-age=0");
      expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    });
  });

  describe("infrastructure failures", () => {
    it("returns 500 when getCognitoConfig throws", async () => {
      mocks.getCognitoConfig.mockImplementation(() => {
        throw new Error("config-error");
      });

      const response = await POST(makeRequest());

      expect(response.status).toBe(500);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
      expect(mocks.deleteAdminSessionCookie).not.toHaveBeenCalled();
    });

    it("returns 500 when readAdminSessionCookie throws", async () => {
      mocks.readAdminSessionCookie.mockImplementation(() => {
        throw new Error("cookie-read-error");
      });

      const response = await POST(makeRequest());

      expect(response.status).toBe(500);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
      expect(mocks.deleteAdminSessionCookie).not.toHaveBeenCalled();
    });

    it("returns 500 when deleteAdminSessionCookie throws, without calling deleteSession", async () => {
      mocks.deleteAdminSessionCookie.mockImplementation(() => {
        throw new Error("cookie-delete-error");
      });

      const response = await POST(makeRequest());

      expect(response.status).toBe(500);
      expect(mocks.deleteSession).not.toHaveBeenCalled();
    });

    it("returns 500 when deleteSession throws and does not set a Set-Cookie header", async () => {
      mocks.deleteSession.mockRejectedValue(new Error("raw-dynamodb-detail"));

      const response = await POST(makeRequest());

      expect(response.status).toBe(500);

      const setCookie = response.headers.get("set-cookie") ?? "";
      expect(setCookie).not.toContain("cms_admin_session");
    });

    it("does not expose internal error details in any failure response body", async () => {
      mocks.deleteSession.mockRejectedValue(new Error("raw-dynamodb-detail"));

      const response = await POST(makeRequest());
      const body = JSON.stringify(await response.json());

      expect(body).not.toContain("raw-dynamodb-detail");
      expect(body).not.toContain(RAW_SESSION_ID);
    });

    it("applies security headers on 500 responses", async () => {
      mocks.getCognitoConfig.mockImplementation(() => {
        throw new Error("config-error");
      });

      const response = await POST(makeRequest());

      expect(response.headers.get("Cache-Control")).toBe("no-store, max-age=0");
      expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    });
  });

  describe("operation ordering", () => {
    it("does not call deleteSession before deleteAdminSessionCookie is prepared", async () => {
      const callOrder: string[] = [];

      mocks.deleteAdminSessionCookie.mockImplementation(() => {
        callOrder.push("deleteAdminSessionCookie");
      });

      mocks.deleteSession.mockImplementation(async () => {
        callOrder.push("deleteSession");
      });

      await POST(makeRequest());

      expect(callOrder).toEqual(["deleteAdminSessionCookie", "deleteSession"]);
    });

    it("does not call deleteSession when origin validation fails", async () => {
      await POST(makeRequest({ origin: "https://attacker.example.com" }));

      expect(mocks.deleteSession).not.toHaveBeenCalled();
    });
  });
});
