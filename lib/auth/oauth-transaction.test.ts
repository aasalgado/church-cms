import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { Buffer } from "node:buffer";
import { CompactEncrypt } from "jose";
import {
  deleteOAuthTransactionCookie,
  decryptOAuthTransaction,
  encryptOAuthTransaction,
  getOAuthTransactionCookieOptions,
  OAUTH_TRANSACTION_COOKIE_NAME,
  OAUTH_TRANSACTION_COOKIE_PATH,
  OAUTH_TRANSACTION_LIFETIME_MS,
  OAuthTransactionError,
  readOAuthTransactionCookie,
  setOAuthTransactionCookie,
  type OAuthTransactionCookieStore,
} from "./oauth-transaction";

const NOW = 1_700_000_000_000;
const SYNTHETIC_KEY_A = Buffer.alloc(32, 0).toString("base64url");
const SYNTHETIC_KEY_B = Buffer.alloc(32, 1).toString("base64url");

const validEnvironment: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  APP_ENV: "local",
  OAUTH_TRANSACTION_ENCRYPTION_KEY: SYNTHETIC_KEY_A,
};

const transaction = {
  state: Buffer.alloc(32, 2).toString("base64url"),
  nonce: Buffer.alloc(32, 3).toString("base64url"),
  codeVerifier: "E".repeat(43),
};

function payload(overrides: Record<string, unknown> = {}) {
  return {
    v: 1,
    state: transaction.state,
    nonce: transaction.nonce,
    codeVerifier: transaction.codeVerifier,
    issuedAt: NOW,
    expiresAt: NOW + OAUTH_TRANSACTION_LIFETIME_MS,
    ...overrides,
  };
}

async function createJwe(
  plaintext: unknown,
  key: Uint8Array,
  protectedHeader: {
    alg: string;
    enc: string;
    typ: string;
  } = {
    alg: "dir",
    enc: "A256GCM",
    typ: "oauth-transaction+jwe",
  },
): Promise<string> {
  return new CompactEncrypt(
    new TextEncoder().encode(JSON.stringify(plaintext)),
  )
    .setProtectedHeader(protectedHeader)
    .encrypt(key);
}

describe("OAuth transaction JWE", () => {
  it("round trips encryption and decryption", async () => {
    const encrypted = await encryptOAuthTransaction(
      transaction,
      validEnvironment,
      NOW,
    );

    await expect(
      decryptOAuthTransaction(encrypted, validEnvironment, NOW + 1),
    ).resolves.toMatchObject({
      v: 1,
      state: transaction.state,
      nonce: transaction.nonce,
      codeVerifier: transaction.codeVerifier,
      issuedAt: NOW,
      expiresAt: NOW + OAUTH_TRANSACTION_LIFETIME_MS,
    });
  });

  it("rejects a transaction at the exact expiration boundary", async () => {
    const encrypted = await encryptOAuthTransaction(
      transaction,
      validEnvironment,
      NOW,
    );

    await expect(
      decryptOAuthTransaction(
        encrypted,
        validEnvironment,
        NOW + OAUTH_TRANSACTION_LIFETIME_MS,
      ),
    ).rejects.toThrow(/expired/i);
  });

  it("accepts a transaction immediately before expiration", async () => {
    const encrypted = await encryptOAuthTransaction(
      transaction,
      validEnvironment,
      NOW,
    );

    await expect(
      decryptOAuthTransaction(
        encrypted,
        validEnvironment,
        NOW + OAUTH_TRANSACTION_LIFETIME_MS - 1,
      ),
    ).resolves.toBeDefined();
  });

  it("rejects issuance timestamps in the future", async () => {
    const encrypted = await createJwe(
      payload({ issuedAt: NOW + 1, expiresAt: NOW + 1 + OAUTH_TRANSACTION_LIFETIME_MS }),
      Buffer.from(SYNTHETIC_KEY_A, "base64url"),
    );

    await expect(
      decryptOAuthTransaction(encrypted, validEnvironment, NOW),
    ).rejects.toThrow(/future/i);
  });

  it("rejects malformed JWE strings", async () => {
    await expect(
      decryptOAuthTransaction("not.a.jwe", validEnvironment, NOW),
    ).rejects.toThrow(OAuthTransactionError);

    await expect(
      decryptOAuthTransaction("", validEnvironment, NOW),
    ).rejects.toThrow(/cookie/i);

    await expect(
      decryptOAuthTransaction(undefined, validEnvironment, NOW),
    ).rejects.toThrow(/cookie/i);
  });

  it("rejects tampering by changing an actual ciphertext byte", async () => {
    const encrypted = await encryptOAuthTransaction(
      transaction,
      validEnvironment,
      NOW,
    );

    const parts = encrypted.split(".");
    const ciphertext = Buffer.from(parts[3], "base64url");
    ciphertext[0] = ciphertext[0] ^ 0xff;
    const tamperedCiphertext = ciphertext.toString("base64url");

    expect(tamperedCiphertext).not.toBe(parts[3]);
    parts[3] = tamperedCiphertext;

    await expect(
      decryptOAuthTransaction(parts.join("."), validEnvironment, NOW),
    ).rejects.toThrow(OAuthTransactionError);
  });

  it("rejects decryption with a different valid canonical 32-byte key", async () => {
    const encrypted = await encryptOAuthTransaction(
      transaction,
      validEnvironment,
      NOW,
    );

    await expect(
      decryptOAuthTransaction(
        encrypted,
        {
          NODE_ENV: "test",
          APP_ENV: "local",
          OAUTH_TRANSACTION_ENCRYPTION_KEY: SYNTHETIC_KEY_B,
        },
        NOW,
      ),
    ).rejects.toThrow(OAuthTransactionError);
  });

  it("rejects malformed payload structures and invalid state, nonce, or verifier values", async () => {
    const malformedPayloads: unknown[] = [
      null,
      [],
      payload({ state: "C".repeat(42) }),
      payload({ nonce: "D".repeat(43) + "\n" }),
      payload({ codeVerifier: "E".repeat(42) }),
      payload({ codeChallenge: "unexpected" }),
      payload({ issuedAt: -1 }),
      payload({ expiresAt: NOW + 9 * 60 * 1000 }),
      payload({ expiresAt: NOW + 11 * 60 * 1000 }),
    ];

    for (const malformedPayload of malformedPayloads) {
      const malformedJwe = await createJwe(
        malformedPayload,
        Buffer.from(SYNTHETIC_KEY_A, "base64url"),
      );

      await expect(
        decryptOAuthTransaction(malformedJwe, validEnvironment, NOW),
      ).rejects.toThrow(OAuthTransactionError);
    }
  });

  it("rejects noncanonical state and nonce encodings", async () => {
    const noncanonical = "A".repeat(42) + "B";
    const malformedJwe = await createJwe(
      payload({ state: noncanonical }),
      Buffer.from(SYNTHETIC_KEY_A, "base64url"),
    );

    await expect(
      decryptOAuthTransaction(malformedJwe, validEnvironment, NOW),
    ).rejects.toThrow(/state/i);

    const noncanonicalNonceJwe = await createJwe(
      payload({ nonce: 43 }),
      Buffer.from(SYNTHETIC_KEY_A, "base64url"),
    );

    await expect(
      decryptOAuthTransaction(noncanonicalNonceJwe, validEnvironment, NOW),
    ).rejects.toThrow(/nonce/i);
  });

  it("rejects unsupported JWE algorithms while preserving an otherwise valid JWE", async () => {
    const key = new Uint8Array(16).fill(7);
    const wrongAlgorithmJwe = await createJwe(
      payload(),
      key,
      {
        alg: "dir",
        enc: "A128GCM",
        typ: "oauth-transaction+jwe",
      },
    );

    await expect(
      decryptOAuthTransaction(wrongAlgorithmJwe, validEnvironment, NOW),
    ).rejects.toThrow(OAuthTransactionError);
  });

  it("rejects an incorrect protected header type with a valid A256GCM JWE", async () => {
    const malformedJwe = await createJwe(
      payload(),
      Buffer.from(SYNTHETIC_KEY_A, "base64url"),
      {
        alg: "dir",
        enc: "A256GCM",
        typ: "unexpected+jwe",
      },
    );

    await expect(
      decryptOAuthTransaction(malformedJwe, validEnvironment, NOW),
    ).rejects.toThrow(/header/i);
  });

  it("rejects missing and invalid environment configuration", async () => {
    await expect(
      encryptOAuthTransaction(
        transaction,
        { NODE_ENV: "test", APP_ENV: "local" },
        NOW,
      ),
    ).rejects.toThrow(/OAUTH_TRANSACTION_ENCRYPTION_KEY/);

    await expect(
      encryptOAuthTransaction(
        transaction,
        {
          NODE_ENV: "test",
          APP_ENV: "local",
          OAUTH_TRANSACTION_ENCRYPTION_KEY: "too-short",
        },
        NOW,
      ),
    ).rejects.toThrow(/32 bytes/);

    await expect(
      encryptOAuthTransaction(
        transaction,
        {
          NODE_ENV: "test",
          APP_ENV: undefined,
          OAUTH_TRANSACTION_ENCRYPTION_KEY: SYNTHETIC_KEY_A,
        },
        NOW,
      ),
    ).rejects.toThrow(/APP_ENV/);
  });

  it("rejects invalid timestamps and unsafe expiration calculations", async () => {
    await expect(
      encryptOAuthTransaction(transaction, validEnvironment, -1),
    ).rejects.toThrow(/issuance/i);

    await expect(
      encryptOAuthTransaction(
        transaction,
        validEnvironment,
        Number.MAX_SAFE_INTEGER,
      ),
    ).rejects.toThrow(/expiration/i);

    const malformedJwe = await createJwe(
      payload({ expiresAt: Number.MAX_SAFE_INTEGER }),
      Buffer.from(SYNTHETIC_KEY_A, "base64url"),
    );

    await expect(
      decryptOAuthTransaction(malformedJwe, validEnvironment, NOW),
    ).rejects.toThrow(/lifetime|expiration/i);
  });
});

describe("OAuth transaction cookies", () => {
  it("uses local HTTP cookie attributes", () => {
    const options = getOAuthTransactionCookieOptions(validEnvironment, NOW);

    expect(options).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: OAUTH_TRANSACTION_COOKIE_PATH,
      maxAge: 600,
      expires: new Date(NOW + OAUTH_TRANSACTION_LIFETIME_MS),
    });
  });

  it("uses Secure cookie attributes for APP_ENV=production", () => {
    const options = getOAuthTransactionCookieOptions(
      {
        NODE_ENV: "production",
        APP_ENV: "production",
        OAUTH_TRANSACTION_ENCRYPTION_KEY: SYNTHETIC_KEY_A,
      },
      NOW,
    );

    expect(options.secure).toBe(true);
    expect(options.httpOnly).toBe(true);
    expect(options.sameSite).toBe("lax");
    expect(options.path).toBe("/auth");
  });

  it("reports missing cookies without decryption", async () => {
    const store: OAuthTransactionCookieStore = {
      get: () => undefined,
      set: () => undefined,
    };

    await expect(
      readOAuthTransactionCookie(store, validEnvironment, NOW),
    ).resolves.toBeNull();
  });

  it("sets and reads a Next-compatible cookie store", async () => {
    let stored:
      | { name: string; value: string; options: object }
      | undefined;

    const store: OAuthTransactionCookieStore = {
      get: (name: string) =>
        stored?.name === name
          ? { name, value: stored.value }
          : undefined,
      set: (
        name: string,
        value: string,
        options: object = {},
      ) => {
        stored = { name, value, options };
      },
    };

    await setOAuthTransactionCookie(store, transaction, validEnvironment, NOW);

    await expect(
      readOAuthTransactionCookie(store, validEnvironment, NOW),
    ).resolves.toMatchObject({
      state: transaction.state,
      nonce: transaction.nonce,
      codeVerifier: transaction.codeVerifier,
    });

    expect(stored?.name).toBe(OAUTH_TRANSACTION_COOKIE_NAME);
  });

  it("deletes the cookie with the matching /auth path", () => {
    let deletionOptions:
      | Record<string, unknown>
      | undefined;

    const store: OAuthTransactionCookieStore = {
      get: () => undefined,
      set: (
        _name: string,
        _value: string,
        options: Record<string, unknown> = {},
      ) => {
        deletionOptions = options;
      },
    };

    deleteOAuthTransactionCookie(store, validEnvironment);

    expect(deletionOptions).toMatchObject({
      path: "/auth",
      maxAge: 0,
      expires: new Date(0),
    });
  });
});
