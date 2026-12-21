import { describe, expect, it } from "vitest";
import {
  inSession,
  splitOffset,
} from "../../../../src/team/coaching/camera-clock";
import { alignFootage } from "./align";
import { captureTime } from "./capture-time";
import {
  activity,
  height,
  hz,
  matchMotion,
  sampleWindow,
  width,
} from "./motion-match";

const text = (s: string) => new TextEncoder().encode(s);
const n32 = (n: number) => {
  const data = new Uint8Array(4);
  new DataView(data.buffer).setUint32(0, n);
  return data;
};
const wide = (n: number) => {
  const data = new Uint8Array(8);
  new DataView(data.buffer).setBigUint64(0, BigInt(n));
  return data;
};
const box = (type: string, ...payload: Uint8Array[]) => {
  const body = payload.flatMap((p) => Array.from(p));
  return new Uint8Array([...n32(body.length + 8), ...text(type), ...body]);
};
const epoch = 2082844800;
const clock = 1779560000;
const get = (...parts: BlobPart[]) =>
  captureTime(new Blob(parts), new AbortController().signal);

describe("Recorded time on the session clock", () => {
  it("reads 32 and 64 bit clocks and skips movie content", async () => {
    const falseTime = box("moov", box("mvhd", n32(0), n32(epoch + 1)));
    const header = new Uint8Array([
      ...n32(1),
      ...text("mdat"),
      ...wide(16 + falseTime.length),
    ]);
    for (const h of [
      box("mvhd", n32(0), n32(epoch + clock)),
      box("mvhd", n32(0x1000000), wide(epoch + clock)),
    ])
      expect(await get(header, falseTime, box("moov", h))).toBe(clock);
    expect(await get(box("mdat", falseTime))).toBeUndefined();
  });
  it("prefers an original timestamp with an explicit offset over an export time", async () => {
    const keys = box(
      "keys",
      n32(0),
      n32(2),
      box("mdta", text("comment")),
      box("mdta", text("com.apple.quicktime.creationdate")),
    );
    const field = (id: number, stamp: string) =>
      box(
        String.fromCharCode(0, 0, 0, id),
        box("data", n32(1), n32(0), text(stamp)),
      );
    const edited = field(1, "2026-12-20T20:24:55Z");
    const captured = field(2, "2026-12-20T12:06:27.500-0800");
    const values = box("ilst", edited, captured);
    for (const meta of [
      box("meta", keys, values),
      box("udta", box("meta", n32(0), keys, values)),
    ])
      expect(
        await get(box("moov", meta, box("mvhd", n32(0), n32(epoch + clock)))),
      ).toBe(Date.parse("2026-12-20T20:06:27.500Z") / 1000);
    for (const bad of [
      box("ilst", edited),
      box("ilst", edited, captured, captured),
      box("ilst", edited, field(2, "2026-11-01T01:15:00")),
      box("ilst", edited, field(2, "2026-02-30T12:05:00Z")),
    ])
      expect(await get(box("moov", box("meta", keys, bad)))).toBeUndefined();
  });
  it("abstains on malformed boxes, no clock, ambiguous metadata or duplicate movies", async () => {
    const good = box("moov", box("mvhd", n32(0), n32(epoch + clock)));
    expect(await get(good, good)).toBeUndefined();
    for (const bad of [
      n32(1),
      box("moov", box("mvhd", n32(0), n32(0))),
      box("moov", box("mvhd", n32(0x1000000), n32(5))),
      box("moov", box("meta", text("2026-11-01T01:15:00"))),
    ])
      expect(await get(bad)).toBeUndefined();
  });
  it("keeps fractional play timing separate from the analysis clock and respects pre-roll", () => {
    expect(splitOffset(8.8)).toEqual({ offset: 9, syncMs: -200 });
    expect(splitOffset(-2.4)).toEqual({ offset: -2, syncMs: -400 });
    expect(splitOffset(7)).toEqual({ offset: 7 });
    expect(inSession(-20, 21, 3600)).toBe(true);
    for (const bad of [-1801, -21, -20.9, 3599.8, 3600, 86400, NaN])
      expect(inSession(bad, 21, 3600)).toBe(false);
  });
});

function signal(n: number) {
  return (
    Math.sin(n * 2.71 + Math.cos(n * 0.8)) * 0.1 +
    Math.sin(n * n * 0.02) * 0.2 +
    0.35
  );
}
const stream = (first: number, n: number, start: number) =>
  Array.from({ length: n }, (_, i) => signal(i + first + start));
describe("Rink and net activity", () => {
  it.each([-36, 0, 18, 60])(
    "matches distinct motion with a %i tick shift across different camera levels",
    (delta) => {
      const start = 71 * hz,
        first = 60 * hz;
      const camera = stream(first, 240, delta).map(
        (v, i) => 0.33 * v + 0.15 + Math.sin(i) * 0.004,
      );
      const rink = stream(start, 96, 0);
      expect(
        matchMotion(
          { first, samples: [camera] },
          { first: start, samples: [rink.map(() => 0), rink] },
          0,
        ),
      ).toBe(delta / hz);
    },
  );
  it("ignores an unrelated, repeating, brief, static or single-flash signal", () => {
    for (const series of [
      Array(280).fill(0.2),
      Array.from({ length: 280 }, (_, i) => (i % 8) * 0.05),
      Array.from({ length: 280 }, (_, i) => Number(i === 128)),
      stream(0, 36, 0),
    ]) {
      const trace = { first: 0, samples: [series] };
      expect(matchMotion(trace, trace, 0)).toBeUndefined();
    }
    expect(
      matchMotion(
        { first: 0, samples: [stream(0, 160, 0)] },
        { first: 0, samples: [stream(0, 92, 2000)] },
        0,
      ),
    ).toBeUndefined();
  });
  it("keeps the reference on one covered part and ignores empty rink frames", () => {
    const index = {
      version: 1 as const,
      seconds: 3600,
      parts: [
        { index: 0, start: 0, seconds: 5 },
        { index: 1, start: 25, seconds: 20 },
      ],
    };
    expect(sampleWindow(index, 0, 20)).toBeUndefined();
    expect(sampleWindow(index, 25, 20)?.part.index).toBe(1);
    const pixels = new Uint8ClampedArray(width * height * 4);
    expect(activity(pixels, pixels)).toEqual([0, 0, 0]);
  });
});
describe("Matching uses the authorized rink archive", () => {
  const file = new File([], "clip.mp4");
  const replay = { id: "rink", seconds: 3600 };
  const index = {
    version: 1,
    seconds: replay.seconds,
    parts: [{ index: 8, start: 100, seconds: 10 }],
  };
  it("never requests video when there is no overlap or the index has changed", async () => {
    for (const manifest of [
      index,
      { ...index, seconds: 1800 },
      { ...index, parts: [] },
    ]) {
      const reads: unknown[] = [];
      const result = await alignFootage(
        file,
        30,
        manifest === index ? 0 : 100,
        replay,
        async (id, part) => {
          reads.push([id, part]);
          return Response.json(manifest);
        },
        new AbortController().signal,
      );
      expect(reads).toEqual([[replay.id, {}]]);
      expect(result).toBeUndefined();
    }
  });
  it("cancels a returning part even if a file was changed after response headers", async () => {
    const controller = new AbortController();
    const calls: unknown[] = [];
    let cancelled = false;
    const read = alignFootage(
      file,
      30,
      100,
      replay,
      async (id, part, signal) => {
        expect(signal).toBe(controller.signal);
        calls.push([id, part]);
        if (part.part === undefined) return Response.json(index);
        const media = new Response(
          new ReadableStream<Uint8Array>({
            cancel() {
              cancelled = true;
            },
          }),
        );
        controller.abort();
        return media;
      },
      controller.signal,
    );
    await expect(read).rejects.toBeDefined();
    expect(cancelled).toBe(true);
    expect(calls).toEqual([
      [replay.id, {}],
      [replay.id, { part: 8 }],
    ]);
  });
});
