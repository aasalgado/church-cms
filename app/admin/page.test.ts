import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  redirect: vi.fn(),
  getPublished: vi.fn(),
}));

vi.mock("@/lib/auth/require-admin", () => ({
  requireAdmin: mocks.requireAdmin,
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("@/lib/content-service", () => ({
  default: { getPublished: mocks.getPublished },
}));

vi.mock("./page.client", () => ({
  default: () => null,
}));

import AdminPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.redirect.mockImplementation((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  });
  mocks.getPublished.mockResolvedValue({});
});

describe("AdminPage authentication guard", () => {
  it("loads content and renders the editor for authenticated requests", async () => {
    mocks.requireAdmin.mockResolvedValue({
      status: "authenticated",
      identity: { sub: "synthetic-sub", email: "admin@example.com", groups: ["cms-admin"] },
    });

    await expect(AdminPage()).resolves.not.toThrow();

    expect(mocks.getPublished).toHaveBeenCalledTimes(9);
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("redirects to /auth/login without loading content for unauthenticated requests", async () => {
    mocks.requireAdmin.mockResolvedValue({ status: "unauthenticated" });

    await expect(AdminPage()).rejects.toThrow("NEXT_REDIRECT:/auth/login");

    expect(mocks.redirect).toHaveBeenCalledWith("/auth/login");
    expect(mocks.getPublished).not.toHaveBeenCalled();
  });

  it("throws a generic error without loading content for infrastructure failures", async () => {
    mocks.requireAdmin.mockResolvedValue({ status: "infrastructure-error" });

    await expect(AdminPage()).rejects.toThrow(
      "Administrator authentication unavailable",
    );

    expect(mocks.getPublished).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
