import "server-only";

import { Buffer } from "node:buffer";
import { CompactEncrypt, compactDecrypt } from "jose";
import { isValidCodeVerifier } from "./oauth-security";

export class OAuthTransactionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OAuthTransactionError";
  }
}

export interface OAuthTransactionInput {
  state: string;
  nonce: string;
  codeVerifier: string;
}

export interface OAuthTransactionPayload extends OAuthTransactionInput {
  v: 1;
  issuedAt: number;
  expiresAt: number;
}

export interface OAuthCookieAttributes {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: "/auth";
  maxAge: number;
  expires: Date;
}

export interface OAuthTransactionCookieStore {
  get(name: string): { name: string; value: string } | undefined;
  set(
    name: string,
    value: string,
    options?: Partial<OAuthCookieAttributes>,
  ): unknown;
}

export const OAUTH_TRANSACTION_COOKIE_NAME = "oauth_transaction";
export const OAUTH_TRANSACTION_COOKIE_PATH = "/auth";
export const OAUTH_TRANSACTION_LIFETIME_MS = 10 * 60 * 1000;

const ENCRYPTION_KEY_VARIABLE = "OAUTH_TRANSACTION_ENCRYPTION_KEY";
const STATE_NONCE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function requireAppEnvironment(
  env: NodeJS.ProcessEnv,
): "local" | "test" | "production" {
  const value = env.APP_ENV?.trim();

  if (value !== "local" && value !== "test" && value !== "production") {
    throw new OAuthTransactionError(
      "APP_ENV must be one of: local, test, production",
    );
  }

  return value;
}

function decodeEncryptionKey(env: NodeJS.ProcessEnv): Uint8Array {
  const encoded = env[ENCRYPTION_KEY_VARIABLE]?.trim();

  if (!encoded) {
    throw new OAuthTransactionError(
      `Missing required environment variable: ${ENCRYPTION_KEY_VARIABLE}`,
    );
  }

  if (!STATE_NONCE_PATTERN.test(encoded)) {
    throw new OAuthTransactionError(
      `${ENCRYPTION_KEY_VARIABLE} must encode exactly 32 bytes`,
    );
  }

  const key = Buffer.from(encoded, "base64url");

  if (key.byteLength !== 32 || key.toString("base64url") !== encoded) {
    throw new OAuthTransactionError(
      `${ENCRYPTION_KEY_VARIABLE} must encode exactly 32 bytes`,
    );
  }

  return new Uint8Array(key);
}

function isCanonicalRandomValue(value: unknown): value is string {
  if (typeof value !== "string" || !STATE_NONCE_PATTERN.test(value)) {
    return false;
  }

  const decoded = Buffer.from(value, "base64url");
  return decoded.byteLength === 32 && decoded.toString("base64url") === value;
}

function validateTimestamp(
  value: unknown,
  fieldName: string,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new OAuthTransactionError(
      `Malformed OAuth transaction ${fieldName}`,
    );
  }

  return value;
}

function validatePayload(
  value: unknown,
  nowMs: number,
): OAuthTransactionPayload {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new OAuthTransactionError("Malformed OAuth transaction payload");
  }

  const payload = value as Record<string, unknown>;
  const keys = ["v", "state", "nonce", "codeVerifier", "issuedAt", "expiresAt"];

  if (
    Object.keys(payload).length !== keys.length ||
    keys.some((key) => !Object.prototype.hasOwnProperty.call(payload, key))
  ) {
    throw new OAuthTransactionError("Malformed OAuth transaction payload");
  }

  if (payload.v !== 1) {
    throw new OAuthTransactionError(
      "Unsupported OAuth transaction payload version",
    );
  }

  if (!isCanonicalRandomValue(payload.state)) {
    throw new OAuthTransactionError(
      "Malformed OAuth transaction state",
    );
  }

  if (!isCanonicalRandomValue(payload.nonce)) {
    throw new OAuthTransactionError(
      "Malformed OAuth transaction nonce",
    );
  }

  if (!isValidCodeVerifier(payload.codeVerifier)) {
    throw new OAuthTransactionError(
      "Malformed OAuth transaction code verifier",
    );
  }

  const issuedAt = validateTimestamp(payload.issuedAt, "issuance time");
  const expiresAt = validateTimestamp(payload.expiresAt, "expiration");

  if (
    expiresAt > Number.MAX_SAFE_INTEGER ||
    issuedAt > Number.MAX_SAFE_INTEGER - OAUTH_TRANSACTION_LIFETIME_MS
  ) {
    throw new OAuthTransactionError(
      "Malformed OAuth transaction expiration",
    );
  }

  if (expiresAt !== issuedAt + OAUTH_TRANSACTION_LIFETIME_MS) {
    throw new OAuthTransactionError(
      "OAuth transaction lifetime is invalid",
    );
  }

  if (issuedAt > nowMs) {
    throw new OAuthTransactionError(
      "OAuth transaction issuance time is in the future",
    );
  }

  if (nowMs >= expiresAt) {
    throw new OAuthTransactionError("OAuth transaction has expired");
  }

  return {
    v: 1,
    state: payload.state,
    nonce: payload.nonce,
    codeVerifier: payload.codeVerifier,
    issuedAt,
    expiresAt,
  };
}

export async function encryptOAuthTransaction(
  transaction: OAuthTransactionInput,
  env: NodeJS.ProcessEnv = process.env,
  nowMs = Date.now(),
): Promise<string> {
  requireAppEnvironment(env);

  const expiresAt = validateTimestamp(nowMs, "issuance time")
    + OAUTH_TRANSACTION_LIFETIME_MS;

  if (!Number.isSafeInteger(expiresAt)) {
    throw new OAuthTransactionError(
      "Malformed OAuth transaction expiration",
    );
  }

  const payload = validatePayload(
    {
      v: 1,
      state: transaction.state,
      nonce: transaction.nonce,
      codeVerifier: transaction.codeVerifier,
      issuedAt: nowMs,
      expiresAt,
    },
    nowMs,
  );

  const key = decodeEncryptionKey(env);

  try {
    return await new CompactEncrypt(
      new TextEncoder().encode(JSON.stringify(payload)),
    )
      .setProtectedHeader({
        alg: "dir",
        enc: "A256GCM",
        typ: "oauth-transaction+jwe",
      })
      .encrypt(key);
  } catch {
    throw new OAuthTransactionError("Unable to encrypt OAuth transaction");
  }
}

export async function decryptOAuthTransaction(
  encryptedTransaction: unknown,
  env: NodeJS.ProcessEnv = process.env,
  nowMs = Date.now(),
): Promise<OAuthTransactionPayload> {
  requireAppEnvironment(env);

  if (typeof encryptedTransaction !== "string" || encryptedTransaction.length === 0) {
    throw new OAuthTransactionError("Malformed OAuth transaction cookie");
  }

  validateTimestamp(nowMs, "current time");
  const key = decodeEncryptionKey(env);

  try {
    const { plaintext, protectedHeader } = await compactDecrypt(
      encryptedTransaction,
      key,
      {
        keyManagementAlgorithms: ["dir"],
        contentEncryptionAlgorithms: ["A256GCM"],
      },
    );

    if (
      protectedHeader.alg !== "dir" ||
      protectedHeader.enc !== "A256GCM" ||
      protectedHeader.typ !== "oauth-transaction+jwe"
    ) {
      throw new OAuthTransactionError(
        "Unsupported OAuth transaction JWE header",
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(plaintext));
    } catch {
      throw new OAuthTransactionError("Malformed OAuth transaction payload");
    }

    return validatePayload(payload, nowMs);
  } catch (error) {
    if (error instanceof OAuthTransactionError) {
      throw error;
    }

    throw new OAuthTransactionError("Unable to decrypt OAuth transaction");
  }
}

export function getOAuthTransactionCookieOptions(
  env: NodeJS.ProcessEnv = process.env,
  issuedAt = Date.now(),
): OAuthCookieAttributes {
  const appEnvironment = requireAppEnvironment(env);
  const issued = validateTimestamp(issuedAt, "issuance time");
  const expiresAt = issued + OAUTH_TRANSACTION_LIFETIME_MS;

  if (!Number.isSafeInteger(expiresAt)) {
    throw new OAuthTransactionError("Malformed OAuth transaction expiration");
  }

  return {
    httpOnly: true,
    sameSite: "lax",
    secure: appEnvironment === "production",
    path: OAUTH_TRANSACTION_COOKIE_PATH,
    maxAge: OAUTH_TRANSACTION_LIFETIME_MS / 1000,
    expires: new Date(expiresAt),
  };
}

export async function setOAuthTransactionCookie(
  cookieStore: OAuthTransactionCookieStore,
  transaction: OAuthTransactionInput,
  env: NodeJS.ProcessEnv = process.env,
  nowMs = Date.now(),
): Promise<void> {
  const encrypted = await encryptOAuthTransaction(transaction, env, nowMs);

  cookieStore.set(
    OAUTH_TRANSACTION_COOKIE_NAME,
    encrypted,
    getOAuthTransactionCookieOptions(env, nowMs),
  );
}

export async function readOAuthTransactionCookie(
  cookieStore: {
    get(name: string): { name: string; value: string } | undefined;
  },
  env: NodeJS.ProcessEnv = process.env,
  nowMs = Date.now(),
): Promise<OAuthTransactionPayload | null> {
  const cookie = cookieStore.get(OAUTH_TRANSACTION_COOKIE_NAME);
  if (!cookie) {
    return null;
  }

  return decryptOAuthTransaction(cookie.value, env, nowMs);
}

// Browser deletion removes normal access to the value but does not revoke an
// independently copied JWE. Concurrent login attempts may overwrite the same
// cookie because this implementation uses one fixed cookie name.
export function deleteOAuthTransactionCookie(
  cookieStore: OAuthTransactionCookieStore,
  env: NodeJS.ProcessEnv = process.env,
): void {
  cookieStore.set(
    OAUTH_TRANSACTION_COOKIE_NAME,
    "",
    {
      ...getOAuthTransactionCookieOptions(env, Date.now()),
      maxAge: 0,
      expires: new Date(0),
    },
  );
}
