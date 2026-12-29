import "server-only";

import { cookies } from "next/headers";

import { readAdminSessionCookie } from "./admin-session";
import {
  getSession,
  type SessionRecord,
} from "./sessions";

export interface ValidatedAdminIdentity {
  sub: string;
  email: string;
  groups: string[];
}

export type RequireAdminResult =
  | {
      status: "authenticated";
      identity: ValidatedAdminIdentity;
    }
  | {
      status: "unauthenticated";
    }
  | {
      status: "infrastructure-error";
    };

export interface AdminSessionCookieReader {
  get(name: string): { name: string; value: string } | undefined;
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validateSessionRecord(
  session: SessionRecord,
  nowMs: number,
):
  | { status: "unauthenticated" }
  | { status: "valid"; identity: ValidatedAdminIdentity } {
  if (
    typeof session !== "object" ||
    session === null ||
    Array.isArray(session)
  ) {
    throw new Error("Malformed administrator session record");
  }

  if (!isNonemptyString(session.sub)) {
    throw new Error("Malformed administrator session subject");
  }

  if (!isNonemptyString(session.email)) {
    throw new Error("Malformed administrator session email");
  }

  if (!Array.isArray(session.groups)) {
    throw new Error("Malformed administrator session groups");
  }

  const groups: string[] = [];

  for (const group of session.groups) {
    if (!isNonemptyString(group)) {
      throw new Error("Malformed administrator session groups");
    }

    groups.push(group);
  }

  if (
    typeof session.sessionExpiresAt !== "number" ||
    !Number.isSafeInteger(session.sessionExpiresAt)
  ) {
    throw new Error("Malformed administrator session expiration");
  }

  if (session.sessionExpiresAt <= nowMs) {
    return { status: "unauthenticated" };
  }

  if (!groups.includes("cms-admin")) {
    return { status: "unauthenticated" };
  }

  return {
    status: "valid",
    identity: {
      sub: session.sub,
      email: session.email,
      groups,
    },
  };
}

export async function requireAdmin(
  cookieStore?: AdminSessionCookieReader,
  env: NodeJS.ProcessEnv = process.env,
  nowMs = Date.now(),
): Promise<RequireAdminResult> {
  let resolvedCookieStore: AdminSessionCookieReader;

  try {
    resolvedCookieStore = cookieStore ?? await cookies();
  } catch {
    return { status: "infrastructure-error" };
  }

  let rawSessionId: string | null;

  try {
    rawSessionId = readAdminSessionCookie(resolvedCookieStore, env);
  } catch {
    return { status: "infrastructure-error" };
  }

  if (!rawSessionId) {
    return { status: "unauthenticated" };
  }

  let session: SessionRecord | null;

  try {
    session = await getSession(rawSessionId);
  } catch {
    return { status: "infrastructure-error" };
  }

  if (!session) {
    return { status: "unauthenticated" };
  }

  try {
    const validation = validateSessionRecord(session, nowMs);

    if (validation.status === "unauthenticated") {
      return { status: "unauthenticated" };
    }

    return {
      status: "authenticated",
      identity: validation.identity,
    };
  } catch {
    return { status: "infrastructure-error" };
  }
}
