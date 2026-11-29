import "server-only";

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  SESSION_LIFETIME_MS,
  TTL_GRACE_MS,
  generateSessionId,
  hashSessionId,
  isSessionExpired,
} from "./session-core";

export interface SyntheticAdministrator {
  sub: string;
  email: string;
  groups: string[];
}

export interface SessionRecord {
  sessionHash: string;
  sub: string;
  email: string;
  groups: string[];
  createdAt: number;
  updatedAt: number;
  sessionExpiresAt: number;
  ttl: number;
}

function requireAwsRegion(): string {
  return process.env.AWS_REGION || "us-west-1";
}

function getTableName(): string {
  return process.env.CMS_SESSIONS_TABLE || "CmsSessions";
}

const documentClient = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: requireAwsRegion() }),
  {
    marshallOptions: { removeUndefinedValues: true },
  },
);

export async function createSession(
  administrator: SyntheticAdministrator,
  nowMs = Date.now(),
): Promise<{ rawSessionId: string; session: SessionRecord }> {
  const rawSessionId = generateSessionId();
  const sessionHash = hashSessionId(rawSessionId);
  const sessionExpiresAt = nowMs + SESSION_LIFETIME_MS;

  const session: SessionRecord = {
    sessionHash,
    sub: administrator.sub,
    email: administrator.email,
    groups: [...administrator.groups],
    createdAt: nowMs,
    updatedAt: nowMs,
    sessionExpiresAt,
    ttl: Math.floor((sessionExpiresAt + TTL_GRACE_MS) / 1000),
  };

  try {
    await documentClient.send(
      new PutCommand({
        TableName: getTableName(),
        Item: session,
        ConditionExpression: "attribute_not_exists(sessionHash)",
      }),
    );
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "name" in error &&
      error.name === "ConditionalCheckFailedException"
    ) {
      throw new Error("The generated session ID already exists");
    }
    throw error;
  }

  return { rawSessionId, session };
}

export async function getSession(rawSessionId: string): Promise<SessionRecord | null> {
  const sessionHash = hashSessionId(rawSessionId);

  const result = await documentClient.send(
    new GetCommand({
      TableName: getTableName(),
      Key: { sessionHash },
      ConsistentRead: true,
    }),
  );

  if (!result.Item) {
    return null;
  }

  const session = result.Item as SessionRecord;
  if (isSessionExpired(session)) {
    return null;
  }

  return session;
}

export async function deleteSession(rawSessionId: string): Promise<void> {
  const sessionHash = hashSessionId(rawSessionId);

  await documentClient.send(
    new DeleteCommand({
      TableName: getTableName(),
      Key: { sessionHash },
    }),
  );
}
