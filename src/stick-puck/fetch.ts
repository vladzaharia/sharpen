import { readBody } from "../body-stream";
import { readRetryAfter, retryAfter, USER_AGENT } from "../team/league/feed";
import type { SourceRequest } from "./types";

export type Fetched =
  | { ok: true; body: string; headers: Headers; setCookie?: string[] }
  | {
      ok: false;
      reason: string;
      status?: number;
      setCookie?: string[];
      retryAfterMs?: number;
      /** The wait a usable Retry-After header asked for; absent when the response carried none. */
      holdMs?: number;
      location?: string;
    };

/** The longest cookie the feed stores for a session. */
export const COOKIE_MAX = 4096;

/** The cookie header value after the Set-Cookie lines: `name=value` pairs only, attributes ignored, a `Max-Age` of 0 or less (else an `Expires` at or before `now`) removing the name. Pure: `now` comes from the caller. */
export function cookieJar(
  previous: string,
  setCookie: readonly string[],
  now: number,
): string {
  const jar = new Map<string, string>();
  for (const pair of previous.split(";")) {
    const at = pair.indexOf("=");
    if (at > 0) jar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
  }
  for (const line of setCookie) {
    const [pair = "", ...attributes] = line.split(";");
    const at = pair.indexOf("=");
    if (at <= 0) continue;
    const name = pair.slice(0, at).trim();
    // The last of a repeated attribute is the one that counts (RFC 6265).
    const attribute = (wanted: string) => {
      let found: string | undefined;
      for (const a of attributes) {
        const eq = a.indexOf("=");
        if ((eq < 0 ? a : a.slice(0, eq)).trim().toLowerCase() === wanted)
          found = eq < 0 ? "" : a.slice(eq + 1).trim();
      }
      return found;
    };
    // Max-Age wins over Expires (RFC 6265); an empty or non-numeric one is ignored.
    const maxAge = attribute("max-age");
    const expires = attribute("expires");
    const gone =
      maxAge !== undefined && /^-?\d+$/.test(maxAge)
        ? Number(maxAge) <= 0
        : expires !== undefined && Date.parse(expires) <= now;
    if (gone) jar.delete(name);
    else jar.set(name, pair.slice(at + 1).trim());
  }
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

const TIMEOUT_MS = 30_000;

/** One outbound request with the bot's user agent: no redirects, 30 s, a body cap. */
export async function fetchSource(
  request: Pick<
    SourceRequest,
    "method" | "url" | "body" | "headers" | "maxBytes"
  > & {
    /** Set only by the feed for a request a handshake credential was applied to; any other request loses its cookie header. */
    credentialed?: boolean;
  },
): Promise<Fetched> {
  const headers = new Headers(request.headers);
  if (!request.credentialed) headers.delete("cookie");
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
    const setCookie = response.headers.getSetCookie();
    if (response.status < 200 || response.status > 299) {
      await response.body?.cancel();
      const failed = {
        ok: false as const,
        reason: `status ${response.status}`,
        status: response.status,
        setCookie,
      };
      const location = response.headers.get("Location");
      if (location && response.status >= 300 && response.status < 400)
        return { ...failed, location };
      if (response.status !== 429 && response.status !== 503) return failed;
      const header = response.headers.get("Retry-After");
      const holdMs = readRetryAfter(header, Date.now());
      return {
        ...failed,
        retryAfterMs: retryAfter(header, Date.now()),
        ...(holdMs !== undefined ? { holdMs } : {}),
      };
    }
    const bytes = await readBody(response, request.maxBytes);
    if (!bytes) return { ok: false, reason: "too large" };
    // Only a response that set cookies carries them; a handshake reads them, nothing else does.
    return {
      ok: true,
      body: new TextDecoder().decode(bytes),
      headers: response.headers,
      ...(setCookie.length > 0 ? { setCookie } : {}),
    };
  } catch {
    return { ok: false, reason: abort.signal.aborted ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}
