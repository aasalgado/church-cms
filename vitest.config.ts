import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: [
      "lib/content-service-api.test.ts",
      "lib/auth/sessions.test.ts",
      "services/content-read/test/handler.test.ts",
      "lib/auth/cognito.test.ts",
      "lib/auth/oauth-security.test.ts",
      "lib/auth/oauth-transaction.test.ts",
      "app/auth/login/route.test.ts",
      "lib/auth/oauth-tokens.test.ts",
      "lib/auth/jwt.test.ts",
      "lib/auth/admin-session.test.ts",
      "app/auth/callback/route.test.ts",
      "lib/auth/require-admin.test.ts",
      "app/admin/page.test.ts",
      "app/auth/logout/route.test.ts",
    ],
  },
});
