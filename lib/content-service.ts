import "server-only";
import { SectionSchemas } from "@/lib/schemas";
import type { SectionId } from "@/lib/schemas";

type ContentMap = {
  [K in SectionId]: ReturnType<(typeof SectionSchemas)[K]["parse"]>;
};

export type ContentFor<K extends SectionId> = ContentMap[K];

export interface ContentService {
  getPublished<K extends SectionId>(sectionId: K): Promise<ContentFor<K>>;
  getAllPublished(): Promise<{ [K in SectionId]: ContentFor<K> }>;
}

const TIMEOUT_MS = 10_000;

function getBaseUrl(): string {
  const url = process.env.CMS_API_BASE_URL;
  if (!url) {
    throw new Error(
      "CMS_API_BASE_URL is not set. Add it to .env.local (see .env.example).",
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(
      `CMS_API_BASE_URL is not a valid URL: "${url}"`,
    );
  }
  if (parsed.protocol !== "https:") {
    throw new Error(
      `CMS_API_BASE_URL must use HTTPS (got "${parsed.protocol}"): "${url}"`,
    );
  }
  return url.replace(/\/$/, "");
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const body = await res.json().catch(() => {
      throw new Error(
        `Content API returned non-JSON response (HTTP ${res.status}) from ${url}`,
      );
    });
    return { ok: res.ok, status: res.status, json: async () => body } as Response;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`Content API request timed out after ${TIMEOUT_MS}ms: ${url}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export const contentService: ContentService = {
  async getPublished<K extends SectionId>(
    sectionId: K,
  ): Promise<ContentFor<K>> {
    const url = `${getBaseUrl()}/content/${sectionId}`;
    const res = await fetchWithTimeout(url, { cache: "no-store" });

    if (!res.ok) {
      throw new Error(
        `Content API returned HTTP ${res.status} for section "${sectionId}"`,
      );
    }

    const body = await res.json();

    if (
      typeof body !== "object" ||
      body === null ||
      !("published" in body)
    ) {
      throw new Error(
        `Content API response for section "${sectionId}" is missing the "published" property`,
      );
    }

    const result = SectionSchemas[sectionId].safeParse(
      (body as { published: unknown }).published,
    );

    if (!result.success) {
      throw new Error(
        `Content API response for section "${sectionId}" failed schema validation: ${result.error.message}`,
      );
    }

    return result.data as ContentFor<K>;
  },

  async getAllPublished(): Promise<{ [K in SectionId]: ContentFor<K> }> {
    const url = `${getBaseUrl()}/content`;
    const res = await fetchWithTimeout(url, { cache: "no-store" });

    if (!res.ok) {
      throw new Error(
        `Content API returned HTTP ${res.status} for GET /content`,
      );
    }

    const body = await res.json();

    if (
      typeof body !== "object" ||
      body === null ||
      !("all" in body) ||
      typeof (body as { all: unknown }).all !== "object" ||
      (body as { all: unknown }).all === null
    ) {
      throw new Error(
        `Content API response for GET /content is missing or invalid "all" property`,
      );
    }

    const all = (body as { all: Record<string, unknown> }).all;
    const sectionIds = Object.keys(SectionSchemas) as SectionId[];
    const result: Record<string, unknown> = {};

    for (const sectionId of sectionIds) {
      const parsed = SectionSchemas[sectionId].safeParse(all[sectionId]);

      if (!parsed.success) {
        throw new Error(
          `Content API response for section "${sectionId}" in GET /content failed schema validation: ${parsed.error.message}`,
        );
      }

      result[sectionId] = parsed.data;
    }

    return result as { [K in SectionId]: ContentFor<K> };
  },
};

export default contentService;
