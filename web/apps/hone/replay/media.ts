import {
  mapBytes,
  movieBytes,
} from "../../../../src/team/coaching/replay-format";

// request() stops forwarding aborts once headers arrive. Stop the body too,
// including a stale response that only reached us after a scrub or dismissal.
export async function readReplayFile(
  response: Response,
  kind: "movie" | "json" | "clip" | { packed: number },
  signal: AbortSignal,
) {
  const map = kind === "json";
  const limit =
    typeof kind === "object" ? kind.packed : map ? mapBytes : movieBytes;
  const reader = response.body?.getReader();
  const cancel = () => void reader?.cancel().catch(() => {});
  if (
    !reader ||
    signal.aborted ||
    response.status !== 200 ||
    response.redirected ||
    Number(response.headers.get("content-length")) > limit
  ) {
    cancel();
    throw response;
  }
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const chunks: BlobPart[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        cancel();
        throw new Error("Oversize replay part");
      }
      chunks.push(value);
    }
    if (!size) throw new Error("Empty replay part");
    const type =
      typeof kind === "object"
        ? "application/octet-stream"
        : kind === "clip"
          ? (response.headers.get("content-type") ?? "video/mp4")
          : map
            ? "application/json"
            : "video/mp4";
    return new Blob(chunks, { type });
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
