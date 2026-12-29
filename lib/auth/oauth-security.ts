import "server-only";

import { createHash, randomBytes } from "node:crypto";

export class OAuthSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OAuthSecurityError";
  }
}

const SECURITY_RANDOM_BYTES = 32;
const PKCE_VERIFIER_MIN_LENGTH = 43;
const PKCE_VERIFIER_MAX_LENGTH = 128;

function generateRandomValue(): string {
  return randomBytes(SECURITY_RANDOM_BYTES).toString("base64url");
}

export function generateState(): string {
  return generateRandomValue();
}

export function generateNonce(): string {
  return generateRandomValue();
}

export function generateCodeVerifier(): string {
  return generateRandomValue();
}

export function isValidCodeVerifier(verifier: unknown): verifier is string {
  if (typeof verifier !== "string") {
    return false;
  }

  if (
    verifier.length < PKCE_VERIFIER_MIN_LENGTH ||
    verifier.length > PKCE_VERIFIER_MAX_LENGTH
  ) {
    return false;
  }

  for (let index = 0; index < verifier.length; index += 1) {
    if (!isRFC7636UnreservedCharacter(verifier.charCodeAt(index))) {
      return false;
    }
  }

  return true;
}

function isRFC7636UnreservedCharacter(characterCode: number): boolean {
  return (
    (characterCode >= 65 && characterCode <= 90) ||
    (characterCode >= 97 && characterCode <= 122) ||
    (characterCode >= 48 && characterCode <= 57) ||
    characterCode === 45 ||
    characterCode === 46 ||
    characterCode === 95 ||
    characterCode === 126
  );
}

export function generateCodeChallenge(verifier: unknown): string {
  if (typeof verifier !== "string") {
    throw new OAuthSecurityError(
      "PKCE code verifier must be a string",
    );
  }

  if (
    verifier.length < PKCE_VERIFIER_MIN_LENGTH ||
    verifier.length > PKCE_VERIFIER_MAX_LENGTH
  ) {
    throw new OAuthSecurityError(
      "PKCE code verifier must contain between 43 and 128 characters",
    );
  }

  if (!isValidCodeVerifier(verifier)) {
    throw new OAuthSecurityError(
      "PKCE code verifier contains invalid characters",
    );
  }

  return createHash("sha256")
    .update(verifier, "ascii")
    .digest("base64url");
}
