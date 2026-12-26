// The moving win: the score from the first frame, then the stub torn off. A GIF
// that plays once, written here from raw frames.

/**
 * How far the stub is torn in each frame, and how long it stands in hundredths of a second.
 * The first is the torn ticket too: a phone that shows no motion shows only that one.
 */
export const TEAR_FRAMES: readonly { at: number; delay: number }[] = [
  { at: 1, delay: 2 },
  ...Array.from({ length: 11 }, (_, i) => ({
    at: 1 - (1 - i / 10) ** 3,
    delay: i ? 6 : 40,
  })),
];

export type Frame = { pixels: Uint8Array; delay: number };

/** The palette's last entry: no paint. */
const CLEAR = 255;

/** A pixel's colour in five bits a channel, or -1 where there is none. The pixels come premultiplied. */
function bucketAt(pixels: Uint8Array, i: number): number {
  const alpha = pixels[i + 3] as number;
  if (alpha < 128) return -1;
  const at = (c: number) =>
    Math.min(255, Math.round(((pixels[i + c] as number) * 255) / alpha)) >> 3;
  return (at(0) << 10) | (at(1) << 5) | at(2);
}

const channels = (bucket: number) =>
  [bucket >> 10, (bucket >> 5) & 31, bucket & 31].map(
    (v) => (v << 3) | (v >> 2),
  );

/** The 255 most used colours of the frames, and each bucket's nearest of them. */
function palette(frames: readonly Frame[]) {
  const used = new Uint32Array(1 << 15);
  for (const { pixels } of frames)
    for (let i = 0; i < pixels.length; i += 4) {
      const bucket = bucketAt(pixels, i);
      if (bucket >= 0) used[bucket] = (used[bucket] as number) + 1;
    }
  const colors = [...used.keys()]
    .filter((bucket) => used[bucket])
    .sort((a, b) => (used[b] as number) - (used[a] as number))
    .slice(0, CLEAR)
    .map(channels);
  const known = new Int16Array(1 << 15).fill(-1);
  const nearest = (bucket: number) => {
    let found = known[bucket] as number;
    if (found >= 0) return found;
    const [r, g, b] = channels(bucket) as [number, number, number];
    let least = Number.POSITIVE_INFINITY;
    colors.forEach(([x, y, z], i) => {
      const far =
        (r - (x as number)) ** 2 +
        (g - (y as number)) ** 2 +
        (b - (z as number)) ** 2;
      if (far < least) {
        least = far;
        found = i;
      }
    });
    known[bucket] = found;
    return found;
  };
  return { colors, nearest };
}

/** GIF's LZW over one frame's palette indices, in blocks of at most 255 bytes. */
function compress(indices: Uint8Array, out: number[]) {
  const clear = 256;
  const block: number[] = [];
  let held = 0;
  let bits = 0;
  let size = 9;
  let next = clear + 2;
  const table = new Map<number, number>();
  const flush = () => {
    out.push(block.length);
    for (const byte of block) out.push(byte);
    block.length = 0;
  };
  const put = (byte: number) => {
    block.push(byte);
    if (block.length === 255) flush();
  };
  const write = (code: number) => {
    held |= code << bits;
    bits += size;
    while (bits >= 8) {
      put(held & 255);
      held >>>= 8;
      bits -= 8;
    }
  };
  out.push(8);
  write(clear);
  let prefix = indices[0] as number;
  for (let i = 1; i < indices.length; i++) {
    const byte = indices[i] as number;
    const key = (prefix << 8) | byte;
    const code = table.get(key);
    if (code !== undefined) {
      prefix = code;
      continue;
    }
    write(prefix);
    if (next < 4096) {
      if (next === 1 << size) size++;
      table.set(key, next++);
    } else {
      write(clear);
      table.clear();
      size = 9;
      next = clear + 2;
    }
    prefix = byte;
  }
  write(prefix);
  write(clear + 1);
  if (bits) put(held & 255);
  if (block.length) flush();
  out.push(0);
}

/** A GIF of whole frames that plays once and rests on the last. */
export function gif(
  frames: readonly Frame[],
  width: number,
  height: number,
): Uint8Array {
  const { colors, nearest } = palette(frames);
  const out: number[] = [];
  const word = (n: number) => out.push(n & 255, (n >> 8) & 255);
  out.push(...new TextEncoder().encode("GIF89a"));
  word(width);
  word(height);
  out.push(0xf7, CLEAR, 0);
  for (let i = 0; i < 256; i++) out.push(...(colors[i] ?? [0, 0, 0]));
  const indices = new Uint8Array(width * height);
  frames.forEach(({ pixels, delay }, n) => {
    for (let i = 0; i < indices.length; i++) {
      const bucket = bucketAt(pixels, i * 4);
      indices[i] = bucket < 0 ? CLEAR : nearest(bucket);
    }
    // Each frame clears for the next, so that what the stub left does not stay; the last one stays.
    out.push(0x21, 0xf9, 4, n === frames.length - 1 ? 0x05 : 0x09);
    word(delay);
    out.push(CLEAR, 0, 0x2c);
    word(0);
    word(0);
    word(width);
    word(height);
    out.push(0);
    compress(indices, out);
  });
  out.push(0x3b);
  return new Uint8Array(out);
}
