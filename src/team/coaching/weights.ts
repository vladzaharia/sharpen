import manifest from "../../../video/weights.json";

type Part = {
  live: string | null;
  versions: Record<string, { bytes: number; file: string }>;
};
export type Weight = {
  part: string;
  sha256: string;
  bytes: number;
  file: string;
};
// A model that takes longer than this to arrive is done without.
const patience = 120_000;

export function liveWeights(
  parts: Record<string, Part> = manifest as Record<string, Part>,
): Weight[] {
  return Object.entries(parts).flatMap(([part, { live, versions }]) => {
    const version = live ? versions[live] : undefined;
    return live && version
      ? [{ part, sha256: live, bytes: version.bytes, file: version.file }]
      : [];
  });
}

/**
 * Hands the container the next model file the store holds, one a call, and says
 * where to go on from. Undefined when there was nothing left to hand over. A
 * model that does not arrive never stops a review: the image's runs instead.
 */
export async function handWeights(
  bucket: R2Bucket | undefined,
  fetch: (path: string, init: RequestInit) => Promise<Response>,
  from = 0,
  list = liveWeights(),
): Promise<number | undefined> {
  if (!bucket) return;
  for (const [index, { part, sha256, bytes, file }] of list.entries()) {
    if (index < from) continue;
    const object = await bucket.get(sha256).catch(() => null);
    if (!object) continue;
    if (object.size !== bytes) {
      await object.body.cancel();
      continue;
    }
    try {
      const reply = await fetch(`/weights/${sha256}`, {
        method: "PUT",
        headers: {
          "Content-Length": String(bytes),
          "Content-Type": "application/octet-stream",
          "X-Hone-Part": part,
          "X-Hone-File": file,
        },
        body: object.body,
        signal: AbortSignal.timeout(patience),
      });
      await reply.body?.cancel();
    } catch {
      // The container checks what it was given. Nothing here depends on it.
    }
    return index + 1;
  }
}
