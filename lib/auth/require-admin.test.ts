import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { getSessionMock, cookiesMock } = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
  cookiesMock: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: cookiesMock,
}));

vi.mock("./sessions", () => ({
  getSession: getSessionMock,
}));

import { Buffer } from "node:buffer";
import type { SessionRecord } from "./sessions";
import type { AdminSessionCookieReader } from "./require-admin";
import { requireAdmin } from "./require-admin";

const NOW = 1_700_000_000_000;
const RAW_SESSION_ID = Buffer.alloc(32, 9).toString("base64url");

const validEnvironment: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  APP_ENV: "local",
};

function cookieStore(rawSessionId: string | null): AdminSessionCookieReader {
  return {
    get: (name: string) =>
      rawSessionId === null
        ? undefined
        : { name, value: rawSessionId },
  };
}

function validSession(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    sessionHash: "synthetic-session-hash",
    sub: "synthetic-user-sub",
    email: "admin@example.com",
    groups: ["cms-admin"],
    createdAt: NOW,
    updatedAt: NOW,
    sessionExpiresAt: NOW + 24 * 60 * 60 * 1000,
    ttl: NOW + 24 * 60 * 60 * 1000,
    ...overrides,
  };
}

beforeEach(() => {
  getSessionMock.mockReset();
  cookiesMock.mockReset();
  cookiesMock.mockRejectedValue(
    new Error("Cookie store unavailable"),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("requireAdmin", () => {
  it("returns the minimal validated administrator identity for a valid session", async () => {
    getSessionMock.mockResolvedValue(validSession());

    await expect(
      requireAdmin(cookieStore(RAW_SESSION_ID), validEnvironment, NOW),
    ).resolves.toEqual({
      status: "authenticated",
      identity: {
        sub: "synthetic-user-sub",
        email: "admin@example.com",
        groups: ["cms-admin"],
      },
    });

    expect(getSessionMock).toHaveBeenCalledWith(RAW_SESSION_ID);
  });

  it("returns unauthenticated for a missing cookie without querying DynamoDB", async () => {
    await expect(
      requireAdmin(cookieStore(null), validEnvironment, NOW),
    ).resolves.toEqual({ status: "unauthenticated" });

    expect(getSessionMock).not.toHaveBeenCalled();
  });

  it("returns unauthenticated for malformed cookies without querying DynamoDB", async () => {
    const malformedIds = [
      "A".repeat(42),
      "A".repeat(42) + "+",
      "A".repeat(43) + "\n",
    ];

    for (const malformedId of malformedIds) {
      await expect(
        requireAdmin(cookieStore(malformedId), validEnvironment, NOW),
      ).resolves.toEqual({ status: "unauthenticated" });
    }

    expect(getSessionMock).not.toHaveBeenCalled();
  });

  it("returns unauthenticated when the session does not exist", async () => {
    getSessionMock.mockResolvedValue(null);

    await expect(
      requireAdmin(cookieStore(RAW_SESSION_ID), validEnvironment, NOW),
    ).resolves.toEqual({ status: "unauthenticated" });
  });

  it("returns unauthenticated when the session is expired", async () => {
    getSessionMock.mockResolvedValue(
      validSession({ sessionExpiresAt: NOW }),
    );

    await expect(
      requireAdmin(cookieStore(RAW_SESSION_ID), validEnvironment, NOW),
    ).resolves.toEqual({ status: "unauthenticated" });
  });

  it("returns unauthenticated when the administrator is not authorized", async () => {
    getSessionMock.mockResolvedValue(
      validSession({ groups: ["other-group"] }),
    );

    await expect(
      requireAdmin(cookieStore(RAW_SESSION_ID), validEnvironment, NOW),
    ).resolves.toEqual({ status: "unauthenticated" });
  });

  it("fails closed for malformed session identity and group records", async () => {
    const malformedSessions: SessionRecord[] = [
      validSession({ sub: "" }),
      validSession({ email: "" }),
      validSession({ groups: [""] }),
      validSession({ groups: [""] }),
      validSession({ sessionExpiresAt: Number.NaN }),
    ];

    for (const session of malformedSessions) {
      getSessionMock.mockResolvedValue(session);

      await expect(
        requireAdmin(cookieStore(RAW_SESSION_ID), validEnvironment, NOW),
      ).resolves.toEqual({ status: "infrastructure-error" });
    }
  });

  it("fails closed when DynamoDB lookup infrastructure fails", async () => {
    getSessionMock.mockRejectedValue(
      new Error("raw-dynamodb-detail"),
    );

    await expect(
      requireAdmin(cookieStore(RAW_SESSION_ID), validEnvironment, NOW),
    ).resolves.toEqual({ status: "infrastructure-error" });
  });

  it("fails closed for invalid APP_ENV configuration", async () => {
    await expect(
      requireAdmin(
        cookieStore(RAW_SESSION_ID),
        { NODE_ENV: "test", APP_ENV: undefined },
        NOW,
      ),
    ).resolves.toEqual({ status: "infrastructure-error" });

    expect(getSessionMock).not.toHaveBeenCalled();
  });

  it("fails closed when the Next.js cookie store cannot be accessed", async () => {
    await expect(
      requireAdmin(undefined, validEnvironment, NOW),
    ).resolves.toEqual({ status: "infrastructure-error" });

    expect(cookiesMock).toHaveBeenCalledTimes(1);
    expect(getSessionMock).not.toHaveBeenCalled();
  });
});
