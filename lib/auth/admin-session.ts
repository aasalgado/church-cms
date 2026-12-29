import "server-only";

import { Buffer } from "node:buffer";

import { SESSION_LIFETIME_MS } from "./session-core";

export const ADMIN_SESSION_COOKIE_NAME = "cms_admin_session";
export const HOST_ADMIN_SESSION_COOKIE_NAME = "__Host-cms_admin_session";

export interface AdminSessionCookieAttributes {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: "/";
  maxAge: number;
  expires: Date;
}

export interface AdminSessionCookieStore {
  get(name: string): { name: string; value: string } | undefined;
  set(
    name: string,
    value: string,
    options?: Partial<AdminSessionCookieAttributes>,
  ): unknown;
}

export class AdminSessionCookieError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminSessionCookieError";
  }
}

function requireAppEnvironment(
  env: NodeJS.ProcessEnv,
): "local" | "test" | "production" {
  const appEnvironment = env.APP_ENV?.trim();

  if (
    appEnvironment !== "local" &&
    appEnvironment !== "test" &&
    appEnvironment !== "production"
  ) {
    throw new AdminSessionCookieError(
      "APP_ENV must be one of: local, test, production",
    );
  }

  return appEnvironment;
}

export function getAdminSessionCookieName(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return requireAppEnvironment(env) === "production"
    ? HOST_ADMIN_SESSION_COOKIE_NAME
    : ADMIN_SESSION_COOKIE_NAME;
}

export function isCanonicalSessionId(value: unknown): value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) {
    return false;
  }

  const decoded = Buffer.from(value, "base64url");
  return decoded.byteLength === 32 && decoded.toString("base64url") === value;
}

export function getAdminSessionCookieOptions(
  sessionExpiresAt: number,
  env: NodeJS.ProcessEnv = process.env,
  nowMs = Date.now(),
): AdminSessionCookieAttributes {
  const appEnvironment = requireAppEnvironment(env);

  if (
    typeof sessionExpiresAt !== "number" ||
    !Number.isSafeInteger(sessionExpiresAt) ||
    sessionExpiresAt <= nowMs
  ) {
    throw new AdminSessionCookieError(
      "Administrator session expiration is invalid",
    );
  }

  const remainingLifetimeMs = sessionExpiresAt - nowMs;

  if (remainingLifetimeMs > SESSION_LIFETIME_MS) {
    throw new AdminSessionCookieError(
      "Administrator session expiration exceeds the session lifetime",
    );
  }

  return {
    httpOnly: true,
    sameSite: "lax",
    secure: appEnvironment === "production",
    path: "/",
    maxAge: Math.floor(remainingLifetimeMs / 1000),
    expires: new Date(sessionExpiresAt),
  };
}

export function setAdminSessionCookie(
  cookieStore: AdminSessionCookieStore,
  rawSessionId: string,
  sessionExpiresAt: number,
  env: NodeJS.ProcessEnv = process.env,
  nowMs = Date.now(),
): void {
  if (!isCanonicalSessionId(rawSessionId)) {
    throw new AdminSessionCookieError("Invalid administrator session ID");
  }

  cookieStore.set(
    getAdminSessionCookieName(env),
    rawSessionId,
    getAdminSessionCookieOptions(sessionExpiresAt, env, nowMs),
  );
}

export function readAdminSessionCookie(
  cookieStore: {
    get(name: string): { name: string; value: string } | undefined;
  },
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const cookie = cookieStore.get(getAdminSessionCookieName(env));

  if (!cookie) {
    return null;
  }

  if (!isCanonicalSessionId(cookie.value)) {
    return null;
  }

  return cookie.value;
}

export function deleteAdminSessionCookie(
  cookieStore: AdminSessionCookieStore,
  env: NodeJS.ProcessEnv = process.env,
): void {
  cookieStore.set(
    getAdminSessionCookieName(env),
    "",
    {
      httpOnly: true,
      sameSite: "lax",
      secure: requireAppEnvironment(env) === "production",
      path: "/",
      maxAge: 0,
      expires: new Date(0),
    },
  );
}
