import "server-only";

export interface CognitoConfig {
  region: string;
  userPoolId: string;
  appClientId: string;
  domainPrefix: string;
  appBaseUrl: string;
  callbackUrl: string;
  logoutCallbackUrl: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  logoutEndpoint: string;
  issuer: string;
  jwksUrl: string;
}

export class CognitoConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CognitoConfigurationError";
  }
}

const COMMERCIAL_AWS_REGION_PATTERN =
  /^(?:af|ap|ca|eu|il|me|mx|sa|us)-[a-z0-9]+-\d$/;

const COGNITO_DOMAIN_PREFIX_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const COGNITO_APP_CLIENT_PATTERN = /^[A-Za-z0-9]{1,128}$/;

const LOOPBACK_HOSTNAMES = new Set([
  "localhost",
  "127.0.0.1",
  "[::1]",
  "::1",
]);

function requireEnvironmentValue(
  env: NodeJS.ProcessEnv,
  name: string,
): string {
  const value = env[name]?.trim();

  if (!value) {
    throw new CognitoConfigurationError(
      `Missing required environment variable: ${name}`,
    );
  }

  return value;
}

function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname);
}

function validateAppBaseUrl(
  rawUrl: string,
  appEnvironment: string,
): URL {
  let url: URL;

  try {
    url = new URL(rawUrl);
  } catch {
    throw new CognitoConfigurationError(
      "APP_BASE_URL must be a valid absolute URL",
    );
  }

  if (url.username || url.password) {
    throw new CognitoConfigurationError(
      "APP_BASE_URL must not contain credentials",
    );
  }

  if (url.search) {
    throw new CognitoConfigurationError(
      "APP_BASE_URL must not contain query parameters",
    );
  }

  if (url.hash) {
    throw new CognitoConfigurationError(
      "APP_BASE_URL must not contain a fragment",
    );
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new CognitoConfigurationError(
      "APP_BASE_URL must use HTTP or HTTPS",
    );
  }

  if (url.pathname !== "/" && url.pathname !== "") {
    throw new CognitoConfigurationError(
      "APP_BASE_URL must not include a URL path",
    );
  }

  const loopback = isLoopbackHostname(url.hostname);

  if (appEnvironment === "production") {
    if (loopback) {
      throw new CognitoConfigurationError(
        "APP_BASE_URL must not use a loopback host in production",
      );
    }

    if (url.protocol !== "https:") {
      throw new CognitoConfigurationError(
        "APP_BASE_URL must use HTTPS in production",
      );
    }
  } else {
    if (url.protocol === "http:" && !loopback) {
      throw new CognitoConfigurationError(
        "APP_BASE_URL must use HTTPS outside localhost development",
      );
    }
  }

  return url;
}

type AppEnvironment = "local" | "test" | "production";

function requireAppEnvironment(env: NodeJS.ProcessEnv): AppEnvironment {
  const value = requireEnvironmentValue(env, "APP_ENV");

  if (value !== "local" && value !== "test" && value !== "production") {
    throw new CognitoConfigurationError(
      "APP_ENV must be one of: local, test, production",
    );
  }

  return value;
}

export function getCognitoConfig(
  env: NodeJS.ProcessEnv = process.env,
): CognitoConfig {
  const region = requireEnvironmentValue(env, "AWS_REGION");
  const userPoolId = requireEnvironmentValue(env, "COGNITO_USER_POOL_ID");
  const appClientId = requireEnvironmentValue(env, "COGNITO_APP_CLIENT_ID");
  const domainPrefix = requireEnvironmentValue(env, "COGNITO_DOMAIN_PREFIX");
  const appBaseUrl = requireEnvironmentValue(env, "APP_BASE_URL");
  const appEnvironment = requireAppEnvironment(env);

  if (!COMMERCIAL_AWS_REGION_PATTERN.test(region)) {
    throw new CognitoConfigurationError(
      "AWS_REGION is not a supported Cognito commercial-region format",
    );
  }

  if (!/^[a-z0-9-]+_[A-Za-z0-9]+$/.test(userPoolId)) {
    throw new CognitoConfigurationError(
      "COGNITO_USER_POOL_ID is malformed",
    );
  }

  const poolRegion = userPoolId.split("_", 1)[0];

  if (poolRegion !== region) {
    throw new CognitoConfigurationError(
      "COGNITO_USER_POOL_ID does not belong to AWS_REGION",
    );
  }

  if (!COGNITO_APP_CLIENT_PATTERN.test(appClientId)) {
    throw new CognitoConfigurationError(
      "COGNITO_APP_CLIENT_ID is malformed",
    );
  }

  if (!COGNITO_DOMAIN_PREFIX_PATTERN.test(domainPrefix)) {
    throw new CognitoConfigurationError(
      "COGNITO_DOMAIN_PREFIX is malformed",
    );
  }

  const appBase = validateAppBaseUrl(appBaseUrl, appEnvironment);
  appBase.pathname = "/";
  appBase.search = "";
  appBase.hash = "";

  const normalizedAppBaseUrl = appBase.toString().replace(/\/$/, "");
  const callbackUrl = new URL("/auth/callback", `${normalizedAppBaseUrl}/`).toString();
  const logoutCallbackUrl = new URL("/", `${normalizedAppBaseUrl}/`).toString();

  const cognitoDomain = new URL(
    `https://${domainPrefix}.auth.${region}.amazoncognito.com`,
  );

  const authorizationEndpoint = new URL(
    "/oauth2/authorize",
    cognitoDomain,
  ).toString();

  const tokenEndpoint = new URL(
    "/oauth2/token",
    cognitoDomain,
  ).toString();

  const logoutEndpoint = new URL("/logout", cognitoDomain);
  logoutEndpoint.searchParams.set("client_id", appClientId);
  logoutEndpoint.searchParams.set("logout_uri", logoutCallbackUrl);

  const issuer = `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`;
  const jwksUrl = `${issuer}/.well-known/jwks.json`;

  return {
    region,
    userPoolId,
    appClientId,
    domainPrefix,
    appBaseUrl: normalizedAppBaseUrl,
    callbackUrl,
    logoutCallbackUrl,
    authorizationEndpoint,
    tokenEndpoint,
    logoutEndpoint: logoutEndpoint.toString(),
    issuer,
    jwksUrl,
  };
}
