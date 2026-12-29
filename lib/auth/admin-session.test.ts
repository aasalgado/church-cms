import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { Buffer } from "node:buffer";
import {
  ADMIN_SESSION_COOKIE_NAME,
  deleteAdminSessionCookie,
  getAdminSessionCookieName,
  getAdminSessionCookieOptions,
  HOST_ADMIN_SESSION_COOKIE_NAME,
  readAdminSessionCookie,
  setAdminSessionCookie,
  type AdminSessionCookieStore,
  AdminSessionCookieError,
} from "./admin-session";

const NOW = 1_700_000_000_000;
const SESSION_ID = Buffer.alloc(32, 9).toString("base64url");

const validEnvironment: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  APP_ENV: "local",
};

function environmentWith(
  values: Partial<NodeJS.ProcessEnv>,
): NodeJS.ProcessEnv {
  return { ...validEnvironment, ...values };
}

const environmentKeys = ["NODE_ENV", "APP_ENV"] as const;
const originalEnvironment = new Map<string, string | undefined>();

beforeEach(() => {
  for (const key of environmentKeys) {
    originalEnvironment.set(key, process.env[key]);
  }
  Reflect.set(process.env, "NODE_ENV", "test");
  Reflect.set(process.env, "APP_ENV", "local");
});

afterEach(() => {
  for (const key of environmentKeys) {
    const original = originalEnvironment.get(key);
    if (original === undefined) {
      delete process.env[key];
    } else {
      Reflect.set(process.env, key, original);
    }
  }
  originalEnvironment.clear();
});

describe("administrator session cookies", () => {
  it("uses the local cookie name and attributes", () => {
    expect(getAdminSessionCookieName(environmentWith({ APP_ENV: "local" }))).toBe(
      ADMIN_SESSION_COOKIE_NAME,
    );

    const options = getAdminSessionCookieOptions(
      NOW + 24 * 60 * 60 * 1000,
      environmentWith({ APP_ENV: "local" }),
      NOW,
    );

    expect(options).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
      maxAge: 86_400,
      expires: new Date(NOW + 24 * 60 * 60 * 1000),
    });
  });

  it("uses the production Host cookie name and Secure attribute", () => {
    expect(getAdminSessionCookieName(environmentWith({ APP_ENV: "production" }))).toBe(
      HOST_ADMIN_SESSION_COOKIE_NAME,
    );

    const options = getAdminSessionCookieOptions(
      NOW + 24 * 60 * 60 * 1000,
      environmentWith({ APP_ENV: "production" }),
      NOW,
    );

    expect(options.secure).toBe(true);
    expect(options.path).toBe("/");
    expect(options.httpOnly).toBe(true);
    expect(options.sameSite).toBe("lax");
  });

  it("requires explicit APP_ENV", () => {
    expect(() => getAdminSessionCookieName(environmentWith({ APP_ENV: undefined }))).toThrow(
      AdminSessionCookieError,
    );
  });

  it("rejects invalid, already expired, and overextended expiration timestamps", () => {
    expect(() =>
      getAdminSessionCookieOptions(NOW - 1, environmentWith({ APP_ENV: "local" }), NOW),
    ).toThrow(/expiration/i);

    expect(() =>
      getAdminSessionCookieOptions(NOW + 24 * 60 * 60 * 1000 + 1, environmentWith({ APP_ENV: "local" }), NOW),
    ).toThrow(/lifetime/i);

    expect(() =>
      getAdminSessionCookieOptions(Number.NaN, environmentWith({ APP_ENV: "local" }), NOW),
    ).toThrow(/expiration/i);
  });

  it("aligns Max-Age with remaining actual DynamoDB expiration", () => {
    const options = getAdminSessionCookieOptions(
      NOW + 60 * 60 * 1000,
      environmentWith({ APP_ENV: "local" }),
      NOW,
    );

    expect(options.maxAge).toBe(3600);
    expect(options.expires).toEqual(new Date(NOW + 60 * 60 * 1000));
  });

  it("creates and reads a canonical opaque session ID", () => {
    let stored:
      | { name: string; value: string; options: object }
      | undefined;

    const store: AdminSessionCookieStore = {
      get: (name: string) =>
        stored?.name === name
          ? { name, value: stored.value }
          : undefined,
      set: (name: string, value: string, options: object = {}) => {
        stored = { name, value, options };
      },
    };

    setAdminSessionCookie(
      store,
      SESSION_ID,
      NOW + 24 * 60 * 60 * 1000,
      environmentWith({ APP_ENV: "local" }),
      NOW,
    );

    expect(readAdminSessionCookie(store, environmentWith({ APP_ENV: "local" }))).toBe(SESSION_ID);
  });

  it("returns null for a missing incoming session cookie", () => {
    const store: AdminSessionCookieStore = {
      get: () => undefined,
      set: () => undefined,
    };

    expect(readAdminSessionCookie(store, environmentWith({ APP_ENV: "local" }))).toBeNull();
  });

  it("returns null for malformed incoming session cookies", () => {
    const malformedIds = [
      "A".repeat(42),
      "A".repeat(42) + "+",
      "A".repeat(42) + "B",
      "A".repeat(43) + "\n",
    ];

    for (const malformedId of malformedIds) {
      const store: AdminSessionCookieStore = {
        get: () => ({ name: HOST_ADMIN_SESSION_COOKIE_NAME, value: malformedId }),
        set: () => undefined,
      };

      expect(readAdminSessionCookie(store, environmentWith({ APP_ENV: "local" }))).toBeNull();
    }
  });

  it("rejects noncanonical session IDs", () => {
    expect(() =>
      setAdminSessionCookie(
        { get: () => undefined, set: () => undefined },
        "not-a-session-id",
        NOW + 24 * 60 * 60 * 1000,
        environmentWith({ APP_ENV: "local" }),
        NOW,
      ),
    ).toThrow(AdminSessionCookieError);
  });

  it("deletes the cookie using the matching name and root path", () => {
    let deletion:
      | { name: string; value: string; options: Record<string, unknown> }
      | undefined;

    const store: AdminSessionCookieStore = {
      get: () => undefined,
      set: (
        name: string,
        value: string,
        options: Record<string, unknown> = {},
      ) => {
        deletion = { name, value, options };
      },
    };

    deleteAdminSessionCookie(store, environmentWith({ APP_ENV: "production" }));

    expect(deletion).toMatchObject({
      name: HOST_ADMIN_SESSION_COOKIE_NAME,
      value: "",
      options: {
        path: "/",
        maxAge: 0,
        secure: true,
      },
    });
  });
});
