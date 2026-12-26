import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import {
  type Head,
  headKey,
  partBytes,
  recordBytes,
} from "../src/team/coaching/record/form";
import {
  keysForRecord,
  storeWait,
  transferRecord,
} from "../src/team/coaching/record/store";
import madeUp from "./fixtures/record/made-up.json";

const bucket = () => (env as Env).HONE_FILM;
const made = madeUp.head as unknown as Head;
type Files = Record<string, Record<string, Uint8Array>>;
const bytes = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const files = (): Files =>
  Object.fromEntries(
    Object.entries(madeUp.files).map(([part, minutes]) => [
      part,
      Object.fromEntries(
        Object.entries(minutes).map(([n, text]) => [n, bytes(text)]),
      ),
    ]),
  );
const gz = async (value: unknown) =>
  new Uint8Array(
    await new Response(
      new Blob([JSON.stringify(value)])
        .stream()
        .pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer(),
  );
const container = (from: Files) =>
  vi.fn(async (path: string, _init?: RequestInit) => {
    const [, , part, n] = path.split("/");
    const file = from[part as string]?.[n as string];
    return file
      ? new Response(file, {
          headers: { "Content-Length": String(file.byteLength) },
        })
      : new Response(null, { status: 404 });
  });
let games = 0;
const folder = () => `replays/${"c".repeat(64)}/game-${++games}/`;
const stored = async (prefix: string) =>
  (await bucket().list({ prefix: `${prefix}record/` })).objects.map(
    (o) => o.key,
  );
/** Enough minutes that one step does not hold them all. */
async function long() {
  const head = {
    ...made,
    seconds: 1800,
    parts: {
      places: { ...made.parts.places, files: 30 },
      movement: { ...made.parts.movement, files: 30 },
      paths: made.parts.paths,
    },
  } as Head;
  const empty = await gz([]);
  const each = Object.fromEntries(
    Array.from({ length: 30 }, (_, n) => [String(n), empty]),
  );
  return {
    head,
    from: { places: each, movement: each, paths: { "0": empty } },
  };
}

afterEach(() => vi.restoreAllMocks());

describe("keeping a record", () => {
  it("stores every file, the head last, and names each of them", async () => {
    const prefix = folder();
    const put = vi.spyOn(bucket(), "put");
    await expect(
      transferRecord(bucket(), container(files()), prefix, made, 0),
    ).resolves.toBe("done");
    expect(put.mock.calls.at(-1)?.[0]).toBe(headKey(prefix));
    const keys = await stored(prefix);
    expect(keys).toHaveLength(9);
    expect(keysForRecord(prefix, made)).toEqual(expect.arrayContaining(keys));
    expect(keysForRecord(prefix)).toEqual([headKey(prefix)]);
  });

  it("goes on where it stopped and changes nothing the second time", async () => {
    const prefix = folder();
    const { head, from } = await long();
    const fetch = container(from);
    await expect(
      transferRecord(bucket(), fetch, prefix, head, 0),
    ).resolves.toBe(24);
    expect(fetch).toHaveBeenCalledTimes(24);
    expect(await stored(prefix)).not.toContain(headKey(prefix));
    // Evicted before the place was saved: the same step again.
    await expect(
      transferRecord(bucket(), fetch, prefix, head, 0),
    ).resolves.toBe(24);
    await expect(
      transferRecord(bucket(), fetch, prefix, head, 24),
    ).resolves.toBe(48);
    await expect(
      transferRecord(bucket(), fetch, prefix, head, 48),
    ).resolves.toBe("done");
    expect(await stored(prefix)).toHaveLength(62);
    fetch.mockClear();
    const put = vi.spyOn(bucket(), "put");
    await expect(
      transferRecord(bucket(), fetch, prefix, head, 48),
    ).resolves.toBe("done");
    expect(fetch).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it("leaves nothing when a file the head names is missing", async () => {
    const prefix = folder();
    const from = files();
    delete from.clock;
    await expect(
      transferRecord(bucket(), container(from), prefix, made, 0),
    ).resolves.toBe("refused");
    expect(await stored(prefix)).toEqual([]);
  });

  it.each([
    ["a file that is not of the form", "plays", () => gz({ no: "plays" })],
    [
      "a file over the limit",
      "plays",
      async () => new Uint8Array(partBytes("plays").packed + 1),
    ],
    ["parts that do not fit each other", "paths", () => gz([])],
  ])("leaves nothing after %s", async (_, part, wrong) => {
    const prefix = folder();
    const from = files();
    from[part] = { "0": await wrong() };
    await expect(
      transferRecord(bucket(), container(from), prefix, made, 0),
    ).resolves.toBe("refused");
    expect(await stored(prefix)).toEqual([]);
  });

  it("refuses a record that is too large altogether", async () => {
    const prefix = folder();
    const half = new Uint8Array(recordBytes / 2 + 1);
    const { make } = made.parts.places;
    for (const n of [0, 1])
      await bucket().put(`${prefix}record/places-${make}/${n}.gz`, half);
    await expect(
      transferRecord(bucket(), container(files()), prefix, made, 2),
    ).resolves.toBe("refused");
    expect(await stored(prefix)).toEqual([]);
  });

  it("keeps no part it cannot check", async () => {
    const prefix = folder();
    const head = {
      ...made,
      parts: { ...made.parts, facing: made.parts.places },
      prior: made.parts,
    } as unknown as Head;
    await transferRecord(bucket(), container(files()), prefix, head, 0);
    await expect(
      (await bucket().get(headKey(prefix)))?.json(),
    ).resolves.toEqual(made);
  });

  it.each(["answer", "content"])(
    "gives up on a slow container's %s, and the step may be tried again",
    async (slow) => {
      const prefix = folder();
      const late = new AbortController();
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      const wait = vi.spyOn(AbortSignal, "timeout").mockImplementation(timeout);
      const fetch = async (_path: string, init?: RequestInit) => {
        // The time runs out while the request or the body is still open.
        expect(init?.signal).toBe(late.signal);
        if (slow === "answer") {
          late.abort();
          return new Promise<Response>(() => {});
        }
        return new Response(new ReadableStream({ pull: () => late.abort() }), {
          headers: { "Content-Length": "30" },
        });
      };
      // The first is the bucket's, the second the container's.
      wait.mockImplementationOnce(timeout).mockReturnValueOnce(late.signal);
      await expect(
        transferRecord(bucket(), fetch, prefix, made, 0),
      ).rejects.toThrow("Took too long");
      expect(wait).toHaveBeenCalledWith(storeWait);
      wait.mockRestore();
      expect(await stored(prefix)).toEqual([]);
      await expect(
        transferRecord(bucket(), container(files()), prefix, made, 0),
      ).resolves.toBe("done");
    },
  );
});
