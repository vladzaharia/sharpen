// Keeps one previous generation of hashed client files in each deploy.
// A Worker version only serves the files it was uploaded with, so during a rollout (and for pages left open) a request for last
// build's file can reach a version that does not hold it. Each build lists its files in asset-generations.json; the next build
// fetches the files that list names from the live site and ships them too. Older generations are dropped.
export const MANIFEST = "asset-generations.json";
export const MAX_FILES = 400;
export const MAX_BYTES = 20 * 1024 * 1024;

export type Generations = { current: string[]; previous: string[] };
export type Fetch = (url: string) => Promise<Response>;

const safeName = /^[\w.-]+(\/[\w.-]+)*$/;
const clean = (name: unknown): name is string =>
  typeof name === "string" &&
  safeName.test(name) &&
  !name.split("/").includes("..");

/** The live site's list of files, or null when it is missing or unreadable. Never throws. */
export async function liveGenerations(
  origin: string,
  fetchUrl: Fetch,
): Promise<Generations | null> {
  try {
    const response = await fetchUrl(`${origin}/${MANIFEST}`);
    if (!response.ok) return null;
    const body = (await response.json()) as Partial<Generations>;
    if (!Array.isArray(body.current)) return null;
    return { current: body.current.filter(clean), previous: [] };
  } catch {
    return null;
  }
}

/**
 * Fetches the live build's hashed files that this build no longer has.
 * Returns the carried files and the list to write: this build's files as current, the carried ones as previous.
 * A file that cannot be fetched is skipped; stopping at the size or count cap keeps the upload bounded.
 */
export async function carryPrevious(
  currentNames: string[],
  live: Generations | null,
  origin: string,
  fetchUrl: Fetch,
  limits = { files: MAX_FILES, bytes: MAX_BYTES },
): Promise<{ files: Map<string, Uint8Array>; generations: Generations }> {
  const files = new Map<string, Uint8Array>();
  const have = new Set(currentNames);
  let bytes = 0;
  for (const name of live?.current ?? []) {
    if (have.has(name) || files.size >= limits.files) continue;
    try {
      const response = await fetchUrl(`${origin}/assets/${name}`);
      const type = response.headers.get("Content-Type") ?? "";
      // A fallback page answering for a missing file is not the file.
      if (!response.ok || type.startsWith("text/html")) continue;
      const body = new Uint8Array(await response.arrayBuffer());
      if (bytes + body.length > limits.bytes) continue;
      bytes += body.length;
      files.set(name, body);
    } catch {}
  }
  return {
    files,
    generations: { current: [...currentNames], previous: [...files.keys()] },
  };
}
