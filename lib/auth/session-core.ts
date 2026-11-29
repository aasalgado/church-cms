import { createHash, randomBytes } from "node:crypto";

export const SESSION_LIFETIME_MS = 24 * 60 * 60 * 1000;
export const TTL_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export interface SessionExpiration {
  sessionExpiresAt: number;
}

export function generateSessionId(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionId(rawSessionId: string): string {
  if (!rawSessionId) {
    throw new Error("A session ID is required");
  }

  return createHash("sha256").update(rawSessionId, "utf8").digest("hex");
}

export function isSessionExpired(
  session: SessionExpiration,
  nowMs = Date.now(),
): boolean {
  return !Number.isFinite(session.sessionExpiresAt) || session.sessionExpiresAt <= nowMs;
}
