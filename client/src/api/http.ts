import type { ZodType } from "zod";
import { apiError } from "@meridian/shared";

// The one HTTP boundary of the app. Every response is parsed with a shared Zod
// schema before it enters the app — a malformed response is an error state,
// never a silently-wrong render. No component ever calls fetch directly.

export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

async function toApiRequestError(res: Response): Promise<ApiRequestError> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // non-JSON body (proxy error page, empty body, …) — fall through
  }
  const parsed = apiError.safeParse(body);
  if (parsed.success) {
    const e = parsed.data.error;
    return new ApiRequestError(res.status, e.code, e.message, e.requestId);
  }
  return new ApiRequestError(res.status, "UNKNOWN", `Request failed with HTTP ${res.status}`);
}

// Absolute URL from the page origin: relative fetch works in the browser (the
// Vite dev proxy forwards /api → the server) but Node's fetch under jsdom
// rejects relative URLs, so we resolve against window.location.origin — same
// behavior in both environments.
function toUrl(path: string): URL {
  return new URL(path, window.location.origin);
}

export async function request<T>(path: string, schema: ZodType<T>, init?: RequestInit): Promise<T> {
  const res = await fetch(toUrl(path), {
    ...init,
    headers: {
      accept: "application/json",
      ...(init?.body != null ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  if (!res.ok) throw await toApiRequestError(res);
  return schema.parse(await res.json());
}

/** For endpoints that return no body (204). */
export async function requestVoid(path: string, init?: RequestInit): Promise<void> {
  const res = await fetch(toUrl(path), init);
  if (!res.ok) throw await toApiRequestError(res);
}
