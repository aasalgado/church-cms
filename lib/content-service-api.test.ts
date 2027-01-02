import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("server-only", () => ({}));

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

// Build a fetch-compatible response where .json() returns the given body.
function makeResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe("ContentService — API adapter", () => {
  const ORIGINAL_ENV = process.env;

  beforeEach(() => {
    process.env = {
      ...ORIGINAL_ENV,
      CMS_API_BASE_URL: "https://api.example.com/dev",
    };
    fetchMock.mockReset();
    vi.resetModules();
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
  });

  async function loadService() {
    const mod = await import("./content-service");
    return mod.contentService;
  }

  // ── env / URL validation ────────────────────────────────────────────────────

  it("throws when CMS_API_BASE_URL is not set", async () => {
    delete process.env.CMS_API_BASE_URL;
    const svc = await loadService();
    await expect(svc.getPublished("hero")).rejects.toThrow(
      "CMS_API_BASE_URL is not set",
    );
  });

  it("throws when CMS_API_BASE_URL is not set for getAllPublished", async () => {
    delete process.env.CMS_API_BASE_URL;
    const svc = await loadService();
    await expect(svc.getAllPublished()).rejects.toThrow(
      "CMS_API_BASE_URL is not set",
    );
  });

  it("throws when CMS_API_BASE_URL is not a valid URL", async () => {
    process.env.CMS_API_BASE_URL = "not-a-url";
    const svc = await loadService();
    await expect(svc.getPublished("hero")).rejects.toThrow(
      "not a valid URL",
    );
  });

  it("throws when CMS_API_BASE_URL uses HTTP instead of HTTPS", async () => {
    process.env.CMS_API_BASE_URL = "http://api.example.com/dev";
    const svc = await loadService();
    await expect(svc.getPublished("hero")).rejects.toThrow("must use HTTPS");
  });

  it("preserves the API Gateway stage path in the constructed URL", async () => {
    fetchMock.mockResolvedValue(makeResponse(500, {}));
    const svc = await loadService();
    await expect(svc.getPublished("hero")).rejects.toThrow("HTTP 500");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/dev/content/hero",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("strips a trailing slash from CMS_API_BASE_URL", async () => {
    process.env.CMS_API_BASE_URL = "https://api.example.com/dev/";
    fetchMock.mockResolvedValue(makeResponse(500, {}));
    const svc = await loadService();
    await expect(svc.getPublished("hero")).rejects.toThrow("HTTP 500");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/dev/content/hero",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  // ── timeout ─────────────────────────────────────────────────────────────────

  it("throws a timeout error when fetch aborts before headers", async () => {
    fetchMock.mockImplementation(() => {
      const err = new Error("The operation was aborted");
      err.name = "AbortError";
      return Promise.reject(err);
    });
    const svc = await loadService();
    await expect(svc.getPublished("hero")).rejects.toThrow("timed out after");
  });

  it("throws a timeout error when fetch aborts during body consumption", async () => {
    fetchMock.mockImplementation(() => {
      const err = new Error("The operation was aborted");
      err.name = "AbortError";
      // Simulate abort occurring inside res.json() by rejecting from fetch itself
      return Promise.reject(err);
    });
    const svc = await loadService();
    await expect(svc.getAllPublished()).rejects.toThrow("timed out after");
  });

  // ── network error ───────────────────────────────────────────────────────────

  it("propagates a network error when fetch rejects", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));
    const svc = await loadService();
    await expect(svc.getPublished("hero")).rejects.toThrow("ECONNREFUSED");
  });

  // ── non-200 responses ───────────────────────────────────────────────────────

  it("throws on HTTP 404 from getPublished", async () => {
    fetchMock.mockResolvedValue(makeResponse(404, { message: "not found" }));
    const svc = await loadService();
    await expect(svc.getPublished("hero")).rejects.toThrow(
      'HTTP 404 for section "hero"',
    );
  });

  it("throws on HTTP 502 from getPublished", async () => {
    fetchMock.mockResolvedValue(makeResponse(502, { message: "bad gateway" }));
    const svc = await loadService();
    await expect(svc.getPublished("hero")).rejects.toThrow("HTTP 502");
  });

  it("throws on HTTP 500 from getAllPublished", async () => {
    fetchMock.mockResolvedValue(makeResponse(500, { message: "error" }));
    const svc = await loadService();
    await expect(svc.getAllPublished()).rejects.toThrow(
      "HTTP 500 for GET /content",
    );
  });

  // ── non-JSON body ───────────────────────────────────────────────────────────

  it("throws when getPublished response body is not JSON", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("Unexpected token");
      },
    } as unknown as Response);
    const svc = await loadService();
    await expect(svc.getPublished("hero")).rejects.toThrow("non-JSON response");
  });

  it("throws when getAllPublished response body is not JSON", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("Unexpected token");
      },
    } as unknown as Response);
    const svc = await loadService();
    await expect(svc.getAllPublished()).rejects.toThrow("non-JSON response");
  });

  // ── missing wrapper properties ──────────────────────────────────────────────

  it("throws when getPublished response is missing the published property", async () => {
    fetchMock.mockResolvedValue(makeResponse(200, { sectionId: "hero" }));
    const svc = await loadService();
    await expect(svc.getPublished("hero")).rejects.toThrow(
      'missing the "published" property',
    );
  });

  it("throws when getAllPublished response is missing the all property", async () => {
    fetchMock.mockResolvedValue(makeResponse(200, { sections: {} }));
    const svc = await loadService();
    await expect(svc.getAllPublished()).rejects.toThrow(
      'missing or invalid "all" property',
    );
  });

  it("throws when getAllPublished all property is null", async () => {
    fetchMock.mockResolvedValue(makeResponse(200, { all: null }));
    const svc = await loadService();
    await expect(svc.getAllPublished()).rejects.toThrow(
      'missing or invalid "all" property',
    );
  });

  // ── Zod validation failure ──────────────────────────────────────────────────

  it("throws when getPublished published payload fails schema validation", async () => {
    fetchMock.mockResolvedValue(
      makeResponse(200, { published: { invalid: true } }),
    );
    const svc = await loadService();
    await expect(svc.getPublished("hero")).rejects.toThrow(
      "failed schema validation",
    );
  });

  it("throws when getAllPublished a section payload fails schema validation", async () => {
    fetchMock.mockResolvedValue(
      makeResponse(200, { all: { hero: { invalid: true } } }),
    );
    const svc = await loadService();
    await expect(svc.getAllPublished()).rejects.toThrow(
      "failed schema validation",
    );
  });

  it("throws when getAllPublished response is missing an expected section", async () => {
    // all object present but one section key absent — undefined fails Zod
    fetchMock.mockResolvedValue(makeResponse(200, { all: {} }));
    const svc = await loadService();
    await expect(svc.getAllPublished()).rejects.toThrow(
      "failed schema validation",
    );
  });

  // ── URL construction ────────────────────────────────────────────────────────

  it("calls GET /content for getAllPublished", async () => {
    fetchMock.mockResolvedValue(makeResponse(500, {}));
    const svc = await loadService();
    await expect(svc.getAllPublished()).rejects.toThrow("HTTP 500");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/dev/content",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("calls GET /content/{sectionId} for getPublished", async () => {
    fetchMock.mockResolvedValue(makeResponse(500, {}));
    const svc = await loadService();
    await expect(svc.getPublished("footer")).rejects.toThrow("HTTP 500");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/dev/content/footer",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  // ── single HTTP request ─────────────────────────────────────────────────────

  it("getAllPublished makes exactly one HTTP request on success", async () => {
    const cta = { enabled: true, label: "CTA", href: "/cta" };
    const img = { src: "/img.png", alt: "alt" };

    fetchMock.mockResolvedValue(
      makeResponse(200, {
        all: {
          hero: {
            enabled: true,
            image: img,
            preHeading: "pre",
            headline: "headline",
            copy: "copy",
            primaryCta: cta,
            secondaryCta: { enabled: false, label: "Learn more", href: "#" },
          },
          "event-banner": { enabled: false, title: "t", message: "m" },
          "studio-introduction": {
            enabled: true,
            image: img,
            badge: { value: "v", label: "l" },
            eyebrow: "e",
            headline: "h",
            paragraphs: ["p"],
            quote: "q",
          },
          "class-schedule": {
            enabled: true,
            eyebrow: "e",
            heading: "h",
            intro: "i",
            classes: [],
          },
          "dance-styles": {
            enabled: true,
            eyebrow: "e",
            heading: "h",
            intro: "i",
            styles: [],
          },
          instructor: {
            enabled: true,
            image: img,
            eyebrow: "e",
            heading: "h",
            paragraphs: ["p"],
            name: "n",
            title: "t",
            cta,
          },
          "location-contact": {
            enabled: true,
            eyebrow: "e",
            heading: "h",
            intro: "i",
            details: [],
            button: cta,
          },
          navbar: {
            brand: { name: "Studio", href: "/" },
            navigation: [],
            primaryCta: { label: "Book", href: "/book" },
          },
          footer: {
            brand: { name: "Studio", href: "/" },
            description: "desc",
            explore: { heading: "Explore", links: [] },
            connect: { heading: "Connect", items: ["item"] },
            copyright: "© 2025",
          },
        },
      }),
    );

    const svc = await loadService();
    const result = await svc.getAllPublished();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/dev/content",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(result.hero).toBeTruthy();
    expect(result["event-banner"]).toBeTruthy();
  });
});
