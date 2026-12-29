import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { CognitoConfigurationError, getCognitoConfig } from "./cognito";

const validEnvironment: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  APP_ENV: "test",
  AWS_REGION: "us-west-1",
  COGNITO_USER_POOL_ID: "us-west-1_examplepool",
  COGNITO_APP_CLIENT_ID: "exampleappclientid",
  COGNITO_DOMAIN_PREFIX: "example-cms-login",
  APP_BASE_URL: "http://localhost:3000",
};

function environmentWith(
  values: Partial<NodeJS.ProcessEnv>,
): NodeJS.ProcessEnv {
  return { ...validEnvironment, ...values };
}

describe("Cognito configuration", () => {
  it("does not validate environment variables when the module is imported", () => {
    expect(getCognitoConfig).toBeTypeOf("function");
  });

  it("constructs the exact localhost callback and logout URLs", () => {
    const config = getCognitoConfig(validEnvironment);

    expect(config.callbackUrl).toBe("http://localhost:3000/auth/callback");
    expect(config.logoutCallbackUrl).toBe("http://localhost:3000/");
  });

  it("constructs Cognito authorization, token, logout, issuer, and JWKS URLs", () => {
    const config = getCognitoConfig(validEnvironment);

    expect(config.authorizationEndpoint).toBe(
      "https://example-cms-login.auth.us-west-1.amazoncognito.com/oauth2/authorize",
    );
    expect(config.tokenEndpoint).toBe(
      "https://example-cms-login.auth.us-west-1.amazoncognito.com/oauth2/token",
    );
    expect(config.issuer).toBe(
      "https://cognito-idp.us-west-1.amazonaws.com/us-west-1_examplepool",
    );
    expect(config.jwksUrl).toBe(
      "https://cognito-idp.us-west-1.amazonaws.com/us-west-1_examplepool/.well-known/jwks.json",
    );
    expect(config.logoutEndpoint).toContain("/logout?");
    expect(config.logoutEndpoint).toContain("client_id=exampleappclientid");
  });

  it("reports missing required environment variables", () => {
    expect(() =>
      getCognitoConfig(environmentWith({ AWS_REGION: undefined })),
    ).toThrow(/AWS_REGION/);
    expect(() =>
      getCognitoConfig(environmentWith({ COGNITO_USER_POOL_ID: undefined })),
    ).toThrow(/COGNITO_USER_POOL_ID/);
  });

  it("rejects malformed and region-mismatched user pool IDs", () => {
    expect(() =>
      getCognitoConfig(environmentWith({ COGNITO_USER_POOL_ID: "malformed" })),
    ).toThrow(CognitoConfigurationError);
    expect(() =>
      getCognitoConfig(
        environmentWith({ COGNITO_USER_POOL_ID: "us-east-1_examplepool" }),
      ),
    ).toThrow(/does not belong to AWS_REGION/);
  });

  it("rejects malformed regions and app client IDs", () => {
    expect(() =>
      getCognitoConfig(environmentWith({ AWS_REGION: "not-a-region" })),
    ).toThrow(/AWS_REGION/);
    expect(() =>
      getCognitoConfig(environmentWith({ COGNITO_APP_CLIENT_ID: "bad value" })),
    ).toThrow(/COGNITO_APP_CLIENT_ID/);
  });

  it("rejects malformed Cognito domain prefixes", () => {
    expect(() =>
      getCognitoConfig(
        environmentWith({ COGNITO_DOMAIN_PREFIX: "Bad_Domain" }),
      ),
    ).toThrow(/COGNITO_DOMAIN_PREFIX/);
  });

  it("rejects credentials, query parameters, fragments, and URL paths", () => {
    expect(() =>
      getCognitoConfig(
        environmentWith({ APP_BASE_URL: "http://user:pass@localhost:3000" }),
      ),
    ).toThrow(/credentials/);
    expect(() =>
      getCognitoConfig(
        environmentWith({ APP_BASE_URL: "http://localhost:3000?foo=bar" }),
      ),
    ).toThrow(/query parameters/);
    expect(() =>
      getCognitoConfig(
        environmentWith({ APP_BASE_URL: "http://localhost:3000/#fragment" }),
      ),
    ).toThrow(/fragment/);
    expect(() =>
      getCognitoConfig(
        environmentWith({ APP_BASE_URL: "http://localhost:3000/app" }),
      ),
    ).toThrow(/URL path/);
  });

  it("rejects unsupported application URL protocols", () => {
    expect(() =>
      getCognitoConfig(
        environmentWith({ APP_BASE_URL: "ftp://localhost:3000" }),
      ),
    ).toThrow(/HTTP or HTTPS/);
  });

  it("requires HTTPS outside loopback in local/test environments", () => {
    expect(() =>
      getCognitoConfig(environmentWith({ APP_BASE_URL: "http://example.com" })),
    ).toThrow(/HTTPS outside localhost development/);
  });

  it("rejects loopback hosts and HTTP in actual production deployments", () => {
    expect(() =>
      getCognitoConfig(
        environmentWith({
          APP_ENV: "production",
          NODE_ENV: "production",
          APP_BASE_URL: "https://localhost:3000",
        }),
      ),
    ).toThrow(/loopback host/);
    expect(() =>
      getCognitoConfig(
        environmentWith({
          APP_ENV: "production",
          NODE_ENV: "production",
          APP_BASE_URL: "http://studio.example.com",
        }),
      ),
    ).toThrow(/HTTPS in production/);
  });

  it("allows HTTPS production hosts and HTTP loopback test hosts", () => {
    expect(
      getCognitoConfig(
        environmentWith({
          APP_ENV: "production",
          NODE_ENV: "production",
          APP_BASE_URL: "https://studio.example.com",
        }),
      ).appBaseUrl,
    ).toBe("https://studio.example.com");

    expect(
      getCognitoConfig(
        environmentWith({
          APP_ENV: "test",
          APP_BASE_URL: "http://127.0.0.1:3000",
        }),
      ).callbackUrl,
    ).toBe("http://127.0.0.1:3000/auth/callback");
  });

  it("requires APP_ENV", () => {
    expect(() =>
      getCognitoConfig(environmentWith({ APP_ENV: undefined })),
    ).toThrow(/APP_ENV/);
  });

  it("rejects empty and whitespace-only APP_ENV values", () => {
    expect(() =>
      getCognitoConfig(environmentWith({ APP_ENV: "" })),
    ).toThrow(/APP_ENV/);
    expect(() =>
      getCognitoConfig(environmentWith({ APP_ENV: "   " })),
    ).toThrow(/APP_ENV/);
  });

  it("allows explicit local, test, and production environments", () => {
    expect(
      getCognitoConfig(
        environmentWith({
          APP_ENV: "local",
          APP_BASE_URL: "http://localhost:3000",
        }),
      ).callbackUrl,
    ).toBe("http://localhost:3000/auth/callback");

    expect(
      getCognitoConfig(
        environmentWith({
          APP_ENV: "test",
          APP_BASE_URL: "http://127.0.0.1:3000",
        }),
      ).callbackUrl,
    ).toBe("http://127.0.0.1:3000/auth/callback");

    expect(
      getCognitoConfig(
        environmentWith({
          APP_ENV: "production",
          APP_BASE_URL: "https://studio.example.com",
        }),
      ).appBaseUrl,
    ).toBe("https://studio.example.com");
  });

  it("allows APP_ENV=local in a production-mode process", () => {
    expect(
      getCognitoConfig(
        environmentWith({
          APP_ENV: "local",
          NODE_ENV: "production",
          APP_BASE_URL: "http://localhost:3000",
        }),
      ).callbackUrl,
    ).toBe("http://localhost:3000/auth/callback");
  });

  it("rejects invalid APP_ENV values", () => {
    expect(() =>
      getCognitoConfig(environmentWith({ APP_ENV: "preview" })),
    ).toThrow(/APP_ENV/);
  });
});
