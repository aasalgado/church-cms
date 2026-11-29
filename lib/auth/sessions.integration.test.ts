import { describe, expect, it, vi } from "vitest";

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
} from "@aws-sdk/lib-dynamodb";

vi.mock("server-only", () => ({}));

import {
  createSession,
  deleteSession,
  getSession,
} from "./sessions";
import { hashSessionId } from "./session-core";

const liveEnabled = process.env.RUN_SESSION_DDB_INTEGRATION === "true";
const liveDescribe = liveEnabled ? describe : describe.skip;

const syntheticAdministrator = {
  sub: "integration-test-admin",
  email: "integration-test@example.invalid",
  groups: ["cms-admin"],
};

function requireLiveEnvironment(): void {
  if (process.env.RUN_SESSION_DDB_INTEGRATION !== "true") {
    throw new Error("Live DynamoDB integration test is not opt-in");
  }
  if (process.env.AWS_PROFILE !== "cms-dev") {
    throw new Error("Live DynamoDB integration test requires AWS_PROFILE=cms-dev");
  }
  if (process.env.AWS_REGION !== "us-west-1") {
    throw new Error("Live DynamoDB integration test requires AWS_REGION=us-west-1");
  }
  if (process.env.CMS_SESSIONS_TABLE !== "CmsSessions") {
    throw new Error("Live DynamoDB integration test requires CMS_SESSIONS_TABLE=CmsSessions");
  }
}

liveDescribe("CmsSessions live DynamoDB integration", () => {
  it("creates, retrieves, rejects, and deletes synthetic sessions", async () => {
    requireLiveEnvironment();

    const rawSessionIds: string[] = [];
    const cleanupFailures: string[] = [];

    const directClient = DynamoDBDocumentClient.from(
      new DynamoDBClient({ region: "us-west-1" }),
      { marshallOptions: { removeUndefinedValues: true } },
    );

    try {
      const valid = await createSession(syntheticAdministrator);
      rawSessionIds.push(valid.rawSessionId);

      const retrieved = await getSession(valid.rawSessionId);

      expect(retrieved).not.toBeNull();
      expect(retrieved?.sub).toBe(syntheticAdministrator.sub);
      expect(retrieved?.email).toBe(syntheticAdministrator.email);
      expect(retrieved?.groups).toEqual(syntheticAdministrator.groups);
      expect(retrieved?.sessionHash).toBe(hashSessionId(valid.rawSessionId));
      expect(retrieved ? JSON.stringify(retrieved).includes(valid.rawSessionId) : true).toBe(false);

      const expired = await createSession(syntheticAdministrator, Date.now() - 25 * 60 * 60 * 1000);
      rawSessionIds.push(expired.rawSessionId);

      const expiredDirectResult = await directClient.send(
        new GetCommand({
          TableName: "CmsSessions",
          Key: { sessionHash: hashSessionId(expired.rawSessionId) },
          ConsistentRead: true,
        }),
      );

      expect(expiredDirectResult.Item).toBeDefined();
      expect(expiredDirectResult.Item?.sessionHash).toBe(
        hashSessionId(expired.rawSessionId),
      );

      await expect(getSession(expired.rawSessionId)).resolves.toBeNull();

      await deleteSession(valid.rawSessionId);
      await expect(getSession(valid.rawSessionId)).resolves.toBeNull();
    } finally {
      for (const rawSessionId of rawSessionIds.reverse()) {
        try {
          await deleteSession(rawSessionId);
        } catch (error) {
          cleanupFailures.push(
            error instanceof Error ? error.name : "UnknownCleanupError",
          );
        }
      }

      if (cleanupFailures.length > 0) {
        throw new Error(
          `Live integration cleanup failed for ${cleanupFailures.length} session record(s)`,
        );
      }
    }
  });
});
