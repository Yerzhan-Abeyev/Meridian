import { config } from "../config.js";
import { assertUrlAllowed } from "./ssrfGuard.js";
import { ApiError } from "./errors.js";

export interface HttpFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  retries?: number; // additional attempts after the first; default 1
  signal?: AbortSignal;
}

export async function httpFetch(url: string, options: HttpFetchOptions = {}): Promise<Response> {
  await assertUrlAllowed(url);

  const {
    timeoutMs = config.httpTimeoutMs,
    retries = 1,
    headers,
    signal: externalSignal,
    ...rest
  } = options;
  const mergedHeaders: Record<string, string> = { "user-agent": config.userAgent, ...headers };

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    // Compose the caller's signal (if any) with our per-attempt timeout signal so
    // an external abort still cancels the request.
    const signal = externalSignal
      ? AbortSignal.any([externalSignal, controller.signal])
      : controller.signal;
    try {
      const res = await fetch(url, { ...rest, headers: mergedHeaders, signal });
      if (res.status >= 500 && attempt < retries) {
        lastError = new Error(`upstream ${res.status}`);
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      // fall through to retry (or exhaustion)
    } finally {
      clearTimeout(timer);
    }
  }
  throw new ApiError(502, "UPSTREAM_UNAVAILABLE", `Request to ${url} failed`, lastError);
}
