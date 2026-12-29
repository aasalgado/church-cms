import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  generateCodeChallenge,
  generateCodeVerifier,
  generateNonce,
  generateState,
  isValidCodeVerifier,
  OAuthSecurityError,
} from "./oauth-security";

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const RFC7636_VERIFIER =
  "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const RFC7636_CHALLENGE =
  "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

describe("OAuth security values", () => {
  it("generates state with 32 bytes of unpadded Base64URL randomness", () => {
    const state = generateState();

    expect(state).toMatch(BASE64URL_PATTERN);
    expect(state).toHaveLength(43);
    expect(state).not.toContain("=");
    expect(Buffer.from(state, "base64url")).toHaveLength(32);
  });

  it("generates nonce with 32 bytes of unpadded Base64URL randomness", () => {
    const nonce = generateNonce();

    expect(nonce).toMatch(BASE64URL_PATTERN);
    expect(nonce).toHaveLength(43);
    expect(nonce).not.toContain("=");
    expect(Buffer.from(nonce, "base64url")).toHaveLength(32);
  });

  it("generates a 43-character Base64URL verifier that decodes to 32 bytes", () => {
    const verifier = generateCodeVerifier();

    expect(verifier).toMatch(BASE64URL_PATTERN);
    expect(verifier).toHaveLength(43);
    expect(verifier).not.toContain("=");
    expect(Buffer.from(verifier, "base64url")).toHaveLength(32);
  });

  it("generates independent state, nonce, and verifier values", () => {
    const values = new Set([
      generateState(),
      generateNonce(),
      generateCodeVerifier(),
      generateState(),
      generateNonce(),
      generateCodeVerifier(),
    ]);

    expect(values.size).toBe(6);
  });

  it("accepts an RFC 7636 verifier at exactly 43 characters", () => {
    expect(generateCodeChallenge("a".repeat(43))).toBe(
      generateCodeChallenge("a".repeat(43)),
    );
  });

  it("accepts an RFC 7636 verifier at exactly 128 characters", () => {
    expect(generateCodeChallenge("A".repeat(128))).toBe(
      generateCodeChallenge("A".repeat(128)),
    );
  });

  it("accepts hyphen, period, underscore, and tilde punctuation", () => {
    const verifier = `${"a".repeat(39)}-._~`;

    expect(verifier).toHaveLength(43);
    expect(() => generateCodeChallenge(verifier)).not.toThrow();
  });

  it("accepts all RFC-permitted punctuation in the 128-character range", () => {
    const verifier = "a".repeat(124) + "-._~";

    expect(verifier).toHaveLength(128);
    expect(() => generateCodeChallenge(verifier)).not.toThrow();
  });

  it("derives the official RFC 7636 known challenge", () => {
    expect(generateCodeChallenge(RFC7636_VERIFIER)).toBe(
      RFC7636_CHALLENGE,
    );
  });

  it("derives a challenge deterministically across repeated calls", () => {
    const first = generateCodeChallenge(RFC7636_VERIFIER);
    const second = generateCodeChallenge(RFC7636_VERIFIER);
    const third = generateCodeChallenge(RFC7636_VERIFIER);

    expect(first).toBe(RFC7636_CHALLENGE);
    expect(second).toBe(first);
    expect(third).toBe(first);
  });

  it("generates a valid 32-byte Base64URL challenge for generated verifiers", () => {
    const verifier = generateCodeVerifier();
    const challenge = generateCodeChallenge(verifier);

    expect(challenge).toMatch(BASE64URL_PATTERN);
    expect(challenge).toHaveLength(43);
    expect(challenge).not.toContain("=");
    expect(Buffer.from(challenge, "base64url")).toHaveLength(32);
  });

  it("rejects empty and short code verifiers", () => {
    expect(() => generateCodeChallenge("")).toThrow(OAuthSecurityError);
    expect(() => generateCodeChallenge("a".repeat(42))).toThrow(
      /between 43 and 128/,
    );
  });

  it("rejects code verifiers longer than 128 characters", () => {
    expect(() => generateCodeChallenge("a".repeat(129))).toThrow(
      /between 43 and 128/,
    );
  });

  it("rejects every character outside the RFC 7636 unreserved set", () => {
    const invalidVerifiers = [
      "a".repeat(42) + " ",
      "a".repeat(42) + "\n",
      "a".repeat(42) + "\r",
      "a".repeat(42) + "\r\n",
      "a".repeat(42) + "+",
      "a".repeat(42) + "=",
      "a".repeat(42) + "/",
      "a".repeat(42) + "%",
    ];

    for (const verifier of invalidVerifiers) {
      expect(() => generateCodeChallenge(verifier)).toThrow(
        OAuthSecurityError,
      );
    }
  });

  it("rejects trailing newlines and carriage returns explicitly", () => {
    expect(() =>
      generateCodeChallenge(RFC7636_VERIFIER + "\n"),
    ).toThrow(/invalid characters/);

    expect(() =>
      generateCodeChallenge(RFC7636_VERIFIER + "\r"),
    ).toThrow(/invalid characters/);
  });

  it("rejects non-string verifier inputs at runtime", () => {
    const invalidValues: unknown[] = [
      undefined,
      null,
      43,
      true,
      {},
      [],
    ];

    for (const value of invalidValues) {
      expect(() => generateCodeChallenge(value)).toThrow(
        /must be a string/,
      );
    }
  });

  describe("isValidCodeVerifier", () => {
    it("accepts an RFC 7636 verifier at exactly 43 characters", () => {
      expect(isValidCodeVerifier("a".repeat(43))).toBe(true);
    });

    it("accepts an RFC 7636 verifier at exactly 128 characters", () => {
      expect(isValidCodeVerifier("A".repeat(128))).toBe(true);
    });

    it("accepts hyphen, period, underscore, and tilde punctuation", () => {
      const verifier = `${"a".repeat(39)}-._~`;

      expect(verifier).toHaveLength(43);
      expect(isValidCodeVerifier(verifier)).toBe(true);
    });

    it("accepts all RFC-permitted punctuation in the 128-character range", () => {
      const verifier = "a".repeat(124) + "-._~";

      expect(verifier).toHaveLength(128);
      expect(isValidCodeVerifier(verifier)).toBe(true);
    });

    it("rejects empty and short code verifiers", () => {
      expect(isValidCodeVerifier("")).toBe(false);
      expect(isValidCodeVerifier("a".repeat(42))).toBe(false);
    });

    it("rejects code verifiers longer than 128 characters", () => {
      expect(isValidCodeVerifier("a".repeat(129))).toBe(false);
    });

    it("rejects every character outside the RFC 7636 unreserved set", () => {
      const invalidVerifiers = [
        "a".repeat(42) + " ",
        "a".repeat(42) + "\n",
        "a".repeat(42) + "\r",
        "a".repeat(42) + "\r\n",
        "a".repeat(42) + "+",
        "a".repeat(42) + "=",
        "a".repeat(42) + "/",
        "a".repeat(42) + "%",
      ];

      for (const verifier of invalidVerifiers) {
        expect(isValidCodeVerifier(verifier)).toBe(false);
      }
    });

    it("rejects trailing newlines and carriage returns explicitly", () => {
      expect(isValidCodeVerifier(RFC7636_VERIFIER + "\n")).toBe(false);
      expect(isValidCodeVerifier(RFC7636_VERIFIER + "\r")).toBe(false);
    });

    it("rejects non-string verifier inputs at runtime", () => {
      const invalidValues: unknown[] = [
        undefined,
        null,
        43,
        true,
        {},
        [],
      ];

      for (const value of invalidValues) {
        expect(isValidCodeVerifier(value)).toBe(false);
      }
    });

    it("validates RFC 7636 strings through the reusable validator", () => {
      expect(isValidCodeVerifier("a".repeat(43))).toBe(true);
      expect(isValidCodeVerifier("A".repeat(128))).toBe(true);
      expect(isValidCodeVerifier(`${"a".repeat(39)}-._~`)).toBe(true);

      expect(isValidCodeVerifier(undefined)).toBe(false);
      expect(isValidCodeVerifier("a".repeat(42))).toBe(false);
      expect(isValidCodeVerifier("a".repeat(42) + "\n")).toBe(false);
      expect(isValidCodeVerifier("a".repeat(42) + "\r")).toBe(false);
    });
  });
});
