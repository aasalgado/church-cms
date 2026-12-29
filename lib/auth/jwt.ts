import "server-only";

import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTPayload,
} from "jose";

import type { CognitoConfig } from "./cognito";

export interface ValidatedAdministratorIdentity {
  sub: string;
  email: string;
  groups: string[];
}

export class CognitoJwtVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CognitoJwtVerificationError";
  }
}

export const COGNITO_CLOCK_TOLERANCE_SECONDS = 30;

const REMOTE_JWKS_TIMEOUT_MS = 5_000;
const REMOTE_JWKS_COOLDOWN_MS = 30_000;
const REMOTE_JWKS_CACHE_MAX_AGE_MS = 10 * 60 * 1000;
const ADMINISTRATOR_GROUP = "cms-admin";

type RemoteJwksResolver = ReturnType<typeof createRemoteJWKSet>;

const remoteJwksResolvers = new Map<string, RemoteJwksResolver>();

export function clearCognitoJwksCache(): void {
  remoteJwksResolvers.clear();
}

function getRemoteJwksResolver(config: CognitoConfig): RemoteJwksResolver {
  const cached = remoteJwksResolvers.get(config.jwksUrl);
  if (cached) {
    return cached;
  }

  let jwksUrl: URL;

  try {
    jwksUrl = new URL(config.jwksUrl);
  } catch {
    throw new CognitoJwtVerificationError("Cognito JWKS endpoint is invalid");
  }

  if (jwksUrl.protocol !== "https:") {
    throw new CognitoJwtVerificationError("Cognito JWKS endpoint must use HTTPS");
  }

  const resolver = createRemoteJWKSet(jwksUrl, {
    timeoutDuration: REMOTE_JWKS_TIMEOUT_MS,
    cooldownDuration: REMOTE_JWKS_COOLDOWN_MS,
    cacheMaxAge: REMOTE_JWKS_CACHE_MAX_AGE_MS,
  });

  remoteJwksResolvers.set(config.jwksUrl, resolver);
  return resolver;
}

function requireNonemptyClaim(
  payload: JWTPayload,
  claimName: string,
): string {
  const value = payload[claimName];

  if (typeof value !== "string" || value.trim() === "") {
    throw new CognitoJwtVerificationError(
      `Missing required ${claimName} claim`,
    );
  }

  return value;
}

function validateIssuedAtAndExpiration(payload: JWTPayload): void {
  const nowSeconds = Math.floor(Date.now() / 1000);

  if (
    typeof payload.iat !== "number" ||
    !Number.isSafeInteger(payload.iat)
  ) {
    throw new CognitoJwtVerificationError(
      "Missing valid issued-at claim",
    );
  }

  if (
    typeof payload.exp !== "number" ||
    !Number.isSafeInteger(payload.exp)
  ) {
    throw new CognitoJwtVerificationError(
      "Missing valid expiration claim",
    );
  }

  if (payload.iat > nowSeconds + COGNITO_CLOCK_TOLERANCE_SECONDS) {
    throw new CognitoJwtVerificationError(
      "Token was issued in the future",
    );
  }

  if (
    payload.exp <= nowSeconds - COGNITO_CLOCK_TOLERANCE_SECONDS
  ) {
    throw new CognitoJwtVerificationError(
      "Token has expired",
    );
  }

  if (payload.exp <= payload.iat) {
    throw new CognitoJwtVerificationError(
      "Token expiration is invalid",
    );
  }
}

export async function verifyCognitoTokens(
  idToken: string,
  accessToken: string,
  nonce: string,
  config: CognitoConfig,
): Promise<ValidatedAdministratorIdentity> {
  if (typeof idToken !== "string" || idToken.trim() === "") {
    throw new CognitoJwtVerificationError("ID token is missing");
  }

  if (typeof accessToken !== "string" || accessToken.trim() === "") {
    throw new CognitoJwtVerificationError("Access token is missing");
  }

  if (typeof nonce !== "string" || nonce.trim() === "") {
    throw new CognitoJwtVerificationError("Expected nonce is missing");
  }

  const resolver = getRemoteJwksResolver(config);

  let idPayload: JWTPayload;
  let accessPayload: JWTPayload;

  try {
    const idResult = await jwtVerify(idToken, resolver, {
      algorithms: ["RS256"],
      issuer: config.issuer,
      audience: config.appClientId,
      clockTolerance: COGNITO_CLOCK_TOLERANCE_SECONDS,
    });

    idPayload = idResult.payload;
  } catch {
    throw new CognitoJwtVerificationError(
      "ID token verification failed",
    );
  }

  validateIssuedAtAndExpiration(idPayload);

  if (idPayload.token_use !== "id") {
    throw new CognitoJwtVerificationError(
      "ID token use is invalid",
    );
  }

  if (idPayload.nonce !== nonce) {
    throw new CognitoJwtVerificationError(
      "ID token nonce mismatch",
    );
  }

  const idSubject = requireNonemptyClaim(idPayload, "sub");
  const email = requireNonemptyClaim(idPayload, "email");

  if (idPayload.email_verified !== true) {
    throw new CognitoJwtVerificationError(
      "ID token email is not verified",
    );
  }

  try {
    const accessResult = await jwtVerify(accessToken, resolver, {
      algorithms: ["RS256"],
      issuer: config.issuer,
      clockTolerance: COGNITO_CLOCK_TOLERANCE_SECONDS,
    });

    accessPayload = accessResult.payload;
  } catch {
    throw new CognitoJwtVerificationError(
      "Access token verification failed",
    );
  }

  validateIssuedAtAndExpiration(accessPayload);

  if (accessPayload.token_use !== "access") {
    throw new CognitoJwtVerificationError(
      "Access token use is invalid",
    );
  }

  if (accessPayload.client_id !== config.appClientId) {
    throw new CognitoJwtVerificationError(
      "Access token client ID mismatch",
    );
  }

  const accessSubject = requireNonemptyClaim(accessPayload, "sub");

  if (accessSubject !== idSubject) {
    throw new CognitoJwtVerificationError(
      "ID and access tokens belong to different users",
    );
  }

  const groupsClaim = accessPayload["cognito:groups"];

  if (!Array.isArray(groupsClaim)) {
    throw new CognitoJwtVerificationError(
      "Administrator groups claim is missing or malformed",
    );
  }

  const groups: string[] = [];

  for (const group of groupsClaim) {
    if (typeof group !== "string" || group.trim() === "") {
      throw new CognitoJwtVerificationError(
        "Administrator groups claim is malformed",
      );
    }

    groups.push(group);
  }

  if (!groups.includes(ADMINISTRATOR_GROUP)) {
    throw new CognitoJwtVerificationError(
      "Administrator membership (cms-admin) is required",
    );
  }

  return {
    sub: idSubject,
    email,
    groups,
  };
}
