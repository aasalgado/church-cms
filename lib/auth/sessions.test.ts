import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  DeleteCommand,
  GetCommand,
  PutCommand,
} from "@aws-sdk/lib-dynamodb";

const { sendMock } = vi.hoisted(() => ({ sendMock: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: class DynamoDBClientMock {},
}));
vi.mock("@aws-sdk/lib-dynamodb", async () => {
  const actual = await vi.importActual<typeof import("@aws-sdk/lib-dynamodb")>(
    "@aws-sdk/lib-dynamodb",
  );

  return {
    ...actual,
    DynamoDBDocumentClient: {
      from: vi.fn(() => ({ send: sendMock })),
    },
  };
});

import {
  createSession,
  deleteSession,
  getSession,
} from "./sessions";
import {
  generateSessionId,
  hashSessionId,
  isSessionExpired,
  SESSION_LIFETIME_MS,
  TTL_GRACE_MS,
} from "./session-core";

const syntheticAdministrator = {
  sub: "test-admin-sub",
  email: "admin@example.com",
  groups: ["cms-admin"],
};

beforeEach(() => {
  sendMock.mockReset();
  process.env.CMS_SESSIONS_TABLE = "CmsSessions";
  process.env.AWS_REGION = "us-west-1";
});

describe("admin session core", () => {
  it("generates a 32-byte base64url session ID", () => {
    const sessionId = generateSessionId();

    expect(sessionId).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(sessionId, "base64url")).toHaveLength(32);
  });

  it("creates a stable SHA-256 hex hash", () => {
    const rawSessionId = generateSessionId();

    expect(hashSessionId(rawSessionId)).toBe(hashSessionId(rawSessionId));
    expect(hashSessionId(rawSessionId)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects sessions at or after expiration", () => {
    const nowMs = 1_700_000_000_000;

    expect(isSessionExpired({ sessionExpiresAt: nowMs - 1 }, nowMs)).toBe(true);
    expect(isSessionExpired({ sessionExpiresAt: nowMs }, nowMs)).toBe(true);
    expect(isSessionExpired({ sessionExpiresAt: nowMs + 1 }, nowMs)).toBe(false);
    expect(isSessionExpired({ sessionExpiresAt: Number.NaN }, nowMs)).toBe(true);
  });
});

describe("DynamoDB admin session utilities", () => {
  it("creates a session using a conditional PutCommand and never persists the raw ID", async () => {
    sendMock.mockResolvedValue({});
    const nowMs = 1_700_000_000_000;

    const result = await createSession(syntheticAdministrator, nowMs);

    expect(sendMock).toHaveBeenCalledTimes(1);
    const command = sendMock.mock.calls[0][0];
    expect(command).toBeInstanceOf(PutCommand);
    expect(command.input.TableName).toBe("CmsSessions");
    expect(command.input.ConditionExpression).toBe("attribute_not_exists(sessionHash)");
    expect(command.input.Item.sessionHash).toBe(hashSessionId(result.rawSessionId));
    expect(JSON.stringify(command.input.Item)).not.toContain(result.rawSessionId);
    expect(command.input.Item.sessionExpiresAt).toBe(nowMs + SESSION_LIFETIME_MS);
    expect(command.input.Item.ttl).toBe(
      Math.floor((nowMs + SESSION_LIFETIME_MS + TTL_GRACE_MS) / 1000),
    );
  });

  it("handles a conditional-write collision", async () => {
    sendMock.mockRejectedValue({ name: "ConditionalCheckFailedException" });

    await expect(
      createSession(syntheticAdministrator, 1_700_000_000_000),
    ).rejects.toThrow("The generated session ID already exists");
  });

  it("retrieves a session using a strongly consistent GetCommand", async () => {
    const rawSessionId = generateSessionId();
    const sessionHash = hashSessionId(rawSessionId);
    const item = {
      sessionHash,
      sub: syntheticAdministrator.sub,
      email: syntheticAdministrator.email,
      groups: syntheticAdministrator.groups,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      sessionExpiresAt: Date.now() + 60_000,
      ttl: Math.floor(Date.now() / 1000) + 604800,
    };
    sendMock.mockResolvedValue({ Item: item });

    const result = await getSession(rawSessionId);

    expect(sendMock).toHaveBeenCalledTimes(1);
    const command = sendMock.mock.calls[0][0];
    expect(command).toBeInstanceOf(GetCommand);
    expect(command.input.TableName).toBe("CmsSessions");
    expect(command.input.Key).toEqual({ sessionHash });
    expect(command.input.ConsistentRead).toBe(true);
    expect(result).toEqual(item);
  });

  it("rejects an expired session record", async () => {
    const rawSessionId = generateSessionId();
    sendMock.mockResolvedValue({
      Item: {
        sessionHash: hashSessionId(rawSessionId),
        sub: syntheticAdministrator.sub,
        email: syntheticAdministrator.email,
        groups: syntheticAdministrator.groups,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
        sessionExpiresAt: Date.now() - 1,
        ttl: Math.floor(Date.now() / 1000) + 604800,
      },
    });

    await expect(getSession(rawSessionId)).resolves.toBeNull();
  });

  it("deletes a session using DeleteCommand", async () => {
    const rawSessionId = generateSessionId();
    sendMock.mockResolvedValue({});

    await deleteSession(rawSessionId);

    const command = sendMock.mock.calls[0][0];
    expect(command).toBeInstanceOf(DeleteCommand);
    expect(command.input.TableName).toBe("CmsSessions");
    expect(command.input.Key).toEqual({ sessionHash: hashSessionId(rawSessionId) });
  });

  it("propagates unexpected DynamoDB errors", async () => {
    const awsError = new Error("DynamoDB unavailable");
    sendMock.mockRejectedValue(awsError);

    await expect(
      createSession(syntheticAdministrator, 1_700_000_000_000),
    ).rejects.toBe(awsError);
  });

  it("returns null when the session record does not exist", async () => {
    sendMock.mockResolvedValue({});

    await expect(getSession(generateSessionId())).resolves.toBeNull();
  });
});
