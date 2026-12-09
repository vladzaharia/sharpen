import { readBody, retryAfter, USER_AGENT } from "../team/league/feed";
import type { SourceRequest } from "./types";

export type Fetched =
  | { ok: true; body: string }
  | { ok: false; reason: string; retryAfterMs?: number; location?: string };

const TIMEOUT_MS = 30_000;

/** One outbound request with the bot's user agent: no redirects, 30 s, a body cap. */
export async function fetchSource(
  request: Pick<
    SourceRequest,
    "method" | "url" | "body" | "headers" | "maxBytes"
  >,
): Promise<Fetched> {
  const headers = new Headers(request.headers);
  headers.set("User-Agent", USER_AGENT);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers,
      body: request.body,
      redirect: "manual",
      signal: abort.signal,
    });
    if (response.status < 200 || response.status > 299) {
      await response.body?.cancel();
      const reason = `status ${response.status}`;
      const location = response.headers.get("Location");
      if (location && response.status >= 300 && response.status < 400)
        return { ok: false, reason, location };
      return response.status === 429 || response.status === 503
        ? {
            ok: false,
            reason,
            retryAfterMs: retryAfter(
              response.headers.get("Retry-After"),
              Date.now(),
            ),
          }
        : { ok: false, reason };
    }
    const bytes = await readBody(response, request.maxBytes);
    if (!bytes) return { ok: false, reason: "too large" };
    return { ok: true, body: new TextDecoder().decode(bytes) };
  } catch {
    return { ok: false, reason: abort.signal.aborted ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}
