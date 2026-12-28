// Keeps one previous generation of hashed client files in each deploy.
// A Worker version only serves the files it was uploaded with, so during a rollout (and for pages left open) a request for last
// build's file can reach a version that does not hold it. Each build lists its files in asset-generations.json; the next build
// fetches the files that list names from the live site and ships them too. Older generations are dropped.
// Everything here is best effort: any failure means this build ships alone.
export const MANIFEST = "asset-generations.json";
// Far above a build's size: a file that is left out breaks the pages people have open. The deploy warns when one is.
export const MAX_FILES = 4000;
export const MAX_BYTES = 100 * 1024 * 1024;
export const MAX_LIST_BYTES = 1024 * 1024;
const AT_ONCE = 8;

export type Generations = { current: string[]; previous: string[] };
export type Init = { signal: AbortSignal; redirect: "error" };
export type Fetch = (url: string, init: Init) => Promise<Response>;
export type Limits = {
  files: number;
  bytes: number;
  /** One shared deadline for every request. */
  signal: AbortSignal;
};

// Vite's names: a name, a dash, an 8 character hash, an extension. No directories.
const hashed = /^\w[\w.-]*-[\w-]{8}\.(js|css|woff2?|png|svg|webp|wasm|bin)$/;
const clean = (name: unknown): name is string =>
  typeof name === "string" && hashed.test(name);

/** The body as bytes, or null when it is over the limit or the deadline passes first. */
export async function readCapped(
  response: Response,
  limit: number,
  signal: AbortSignal,
): Promise<Uint8Array | null> {
  if (Number(response.headers.get("Content-Length")) > limit) return null;
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const stop = async () => {
    await reader.cancel().catch(() => {});
    return null;
  };
  const aborted = new Promise<null>((resolve) =>
    signal.addEventListener("abort", () => resolve(null), { once: true }),
  );
  while (true) {
    if (signal.aborted) return stop();
    const next = await Promise.race([reader.read(), aborted]);
    if (!next) return stop();
    if (next.done) break;
    total += next.value.length;
    if (total > limit) return stop();
    chunks.push(next.value);
  }
  const body = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.length;
  }
  return body;
}

const secure = (origin: string) => {
  try {
    return new URL(origin).protocol === "https:";
  } catch {
    return false;
  }
};

async function get(
  url: string,
  fetchUrl: Fetch,
  signal: AbortSignal,
): Promise<Response | null> {
  const response = await fetchUrl(url, { signal, redirect: "error" });
  return response.ok && !response.redirected ? response : null;
}

/** The live site's list of files, or null when it is missing or unreadable. Never throws. */
export async function liveGenerations(
  origin: string,
  fetchUrl: Fetch,
  signal: AbortSignal,
): Promise<Generations | null> {
  try {
    if (!secure(origin)) return null;
    const response = await get(`${origin}/${MANIFEST}`, fetchUrl, signal);
    const bytes =
      response && (await readCapped(response, MAX_LIST_BYTES, signal));
    if (!bytes) return null;
    const body = JSON.parse(
      new TextDecoder().decode(bytes),
    ) as Partial<Generations>;
    if (!Array.isArray(body.current)) return null;
    return {
      current: body.current.filter(clean).slice(0, MAX_FILES),
      previous: [],
    };
  } catch {
    return null;
  }
}

/**
 * Fetches the live build's hashed files that this build no longer has.
 * Every attempt counts toward the file cap, bodies are read up to the byte cap, and the shared deadline ends the whole step.
 * A file that cannot be fetched is skipped.
 */
export async function carryPrevious(
  currentNames: string[],
  live: Generations | null,
  origin: string,
  fetchUrl: Fetch,
  limits: Limits,
): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  if (!secure(origin)) return files;
  const have = new Set(currentNames);
  const wanted = (live?.current ?? [])
    .filter((name) => !have.has(name) && clean(name))
    .slice(0, limits.files);
  let bytes = 0;
  const load = async (name: string) => {
    try {
      const response = await get(
        `${origin}/assets/${name}`,
        fetchUrl,
        limits.signal,
      );
      if (
        !response ||
        (response.headers.get("Content-Type") ?? "").startsWith("text/html")
      )
        return null;
      return await readCapped(response, limits.bytes - bytes, limits.signal);
    } catch {
      return null;
    }
  };
  for (let at = 0; at < wanted.length; at += AT_ONCE) {
    if (limits.signal.aborted) break;
    const names = wanted.slice(at, at + AT_ONCE);
    const bodies = await Promise.all(names.map(load));
    for (const [index, name] of names.entries()) {
      const body = bodies[index];
      if (!body || bytes + body.length > limits.bytes) continue;
      bytes += body.length;
      files.set(name, body);
    }
  }
  return files;
}
