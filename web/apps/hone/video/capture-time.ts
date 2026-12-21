import { Temporal } from "@js-temporal/polyfill";

type Box = { id: number; type: string; start: number; end: number };
const text = new TextDecoder();
const quickTimeEpoch = 2082844800; // Seconds between UTC 1904 and 1970.

// Seek past mdat, including 64-bit atoms in a long phone recording.
// Never scan the movie bytes for strings that happen to look like dates.
async function boxes(
  file: Blob,
  start: number,
  end: number,
  signal: AbortSignal,
) {
  const result: Box[] = [];
  for (let pos = start; pos + 8 <= end && result.length < 64; ) {
    signal.throwIfAborted();
    const bytes = await file.slice(pos, Math.min(pos + 16, end)).arrayBuffer();
    const v = new DataView(bytes);
    const size = v.getUint32(0);
    const header = size === 1 ? 16 : 8;
    if (bytes.byteLength < header) return [];
    const length = size === 1 ? Number(v.getBigUint64(8)) : size || end - pos;
    if (!Number.isSafeInteger(length) || length < header || length > end - pos)
      return [];
    result.push({
      id: v.getUint32(4),
      type: text.decode(new Uint8Array(bytes, 4, 4)),
      start: pos + header,
      end: pos + length,
    });
    pos += length;
  }
  return result;
}

// QuickTime keeps field names in keys and their values in ilst, indexed
// from one. A date in another field (for example the edit date) is unrelated.
async function taggedTime(file: Blob, meta: Box, signal: AbortSignal) {
  if (meta.end - meta.start < 8 || meta.end - meta.start > 65536) return;
  signal.throwIfAborted();
  const bytes = await file.slice(meta.start, meta.end).arrayBuffer();
  const local = new Blob([bytes]);
  const view = new DataView(bytes);
  // ISO meta is a full box. QuickTime can omit the version and flags.
  const fields = await boxes(
    local,
    view.getUint32(0) === 0 ? 4 : 0,
    local.size,
    signal,
  );
  const keys = fields.find((b) => b.type === "keys");
  const list = fields.find((b) => b.type === "ilst");
  if (!keys || !list || keys.end - keys.start < 8) return;
  const names = await boxes(local, keys.start + 8, keys.end, signal);
  if (view.getUint32(keys.start + 4) !== names.length) return;
  const read = (b: Box, skip = 0) =>
    text.decode(new Uint8Array(bytes, b.start + skip, b.end - b.start - skip));
  const indices = names.flatMap((key, i) =>
    key.type === "mdta" && read(key) === "com.apple.quicktime.creationdate"
      ? [i + 1]
      : [],
  );
  if (indices.length !== 1) return;
  const values = (await boxes(local, list.start, list.end, signal)).filter(
    (b) => b.id === indices[0],
  );
  const value = values[0];
  if (!value || values.length !== 1) return;
  const entries = await boxes(local, value.start, value.end, signal);
  const data = entries[0];
  if (
    !data ||
    entries.length !== 1 ||
    data.type !== "data" ||
    data.end - data.start < 9 ||
    view.getUint32(data.start) !== 1
  )
    return;
  const stamp = read(data, 8).replace(/\0+$/, "").trim();
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:?\d\d)$/.test(
      stamp,
    )
  )
    return;
  try {
    return Temporal.Instant.from(stamp).epochMilliseconds / 1000;
  } catch {
    return;
  }
}

export async function captureTime(file: Blob, signal: AbortSignal) {
  const roots = await boxes(file, 0, file.size, signal);
  const movies = roots.filter((b) => b.type === "moov");
  const movie = movies[0];
  if (!movie || movies.length !== 1) return;
  const children = await boxes(file, movie.start, movie.end, signal);
  // Prefer the original recording time over an export's new movie header.
  const metadata = [...children, ...roots].filter((b) => b.type === "meta");
  const udta = children.find((b) => b.type === "udta");
  if (udta)
    metadata.push(
      ...(await boxes(file, udta.start, udta.end, signal)).filter(
        (b) => b.type === "meta",
      ),
    );
  const meta = metadata[0];
  if (meta && metadata.length === 1) {
    const stamp = await taggedTime(file, meta, signal);
    if (stamp !== undefined) return stamp;
  }
  const h = children.find((b) => b.type === "mvhd");
  if (!h || h.end - h.start < 8) return;
  signal.throwIfAborted();
  const v = new DataView(
    await file.slice(h.start, Math.min(h.end, h.start + 12)).arrayBuffer(),
  );
  const version = v.getUint8(0);
  const time =
    version === 0
      ? v.getUint32(4)
      : version === 1 && v.byteLength >= 12
        ? Number(v.getBigUint64(4))
        : 0;
  if (Number.isSafeInteger(time) && time > quickTimeEpoch)
    return time - quickTimeEpoch;
}
