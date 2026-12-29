import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import {
  type Ask,
  opened,
  type Put,
  stored,
} from "../src/team/coaching/places/lease";
import { validVersions } from "../src/team/coaching/run-evidence";
import {
  handover,
  handWeights,
  liveWeights,
} from "../src/team/coaching/weights";
import manifest from "../video/weights.json";

const weight = (part: string, sha256: string, bytes: number) => ({
  part,
  sha256,
  bytes,
  file: `${part}.onnx`,
});
const bucket = () => env.HONE_WEIGHTS;

function container(status = 204) {
  const put: { path: string; headers: Headers; body: string }[] = [];
  const fetch = async (path: string, init: Ask) => {
    put.push({
      path,
      headers: new Headers(init.headers),
      body: await new Response((await opened(init)).body).text(),
    });
    return new Response(null, { status });
  };
  return { put, fetch };
}

it("reads a file anew for every try after the first", async () => {
  await env.HONE_WEIGHTS.put("again", "x");
  const file = (await env.HONE_WEIGHTS.get("again")) as R2ObjectBody;
  const put = stored(env.HONE_WEIGHTS, "again", file);
  await (await put.open()).cancel();
  expect(await new Response(await put.open()).text()).toBe("x");
  expect(await new Response(await put.open()).text()).toBe("x");
});

describe("handing model files to the container", () => {
  it("names a version that exists, and goes back by one line", () => {
    for (const [part, { live, previous, versions }] of Object.entries<{
      live: string | null;
      previous: string | null;
      versions: Record<string, unknown>;
    }>(manifest)) {
      for (const named of [live, previous])
        if (named !== null)
          expect(Object.keys(versions), part).toContain(named);
    }
    // Only what the job opens is fetched. For a review what every film needs
    // comes first, then the finder that only a wide one opens, then what only a
    // place with Apple's chip has time for.
    const review = liveWeights("review");
    const bodies = liveWeights("bodies");
    expect(review.map((w) => w.part)).toEqual([
      "finder",
      "numbers-first",
      "numbers",
      "finder-wide",
      "puck-b",
      "puck-c",
      "puck-judge",
      "ink",
      "board-starbucks",
      "board-smartsheet",
      "board-kent",
      "board-olympic",
      "board-iceplex-3",
    ]);
    expect(bodies.map((w) => w.part)).toEqual(["bodies"]);
    // A live network of no job would never be handed to anybody.
    expect(review.length + bodies.length).toBe(
      Object.values(manifest).filter(({ live }) => live).length,
    );
    for (const { part, sha256, bytes, file } of [...review, ...bodies]) {
      expect(sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file).toMatch(
        part.startsWith("board-") ? /^[a-z0-9-]+\.npz$/ : /^[a-z0-9-]+\.onnx$/,
      );
      expect(bytes).toBeGreaterThan(0);
      expect(bytes).toBeLessThanOrEqual(120_000_000);
    }
    const versions = {
      old: { bytes: 1, file: "a.onnx" },
      new: { bytes: 2, file: "a.onnx" },
    };
    for (const live of ["new", "old"] as const)
      expect(
        liveWeights("review", { finder: { job: "review", live, versions } }),
      ).toEqual([{ part: "finder", sha256: live, ...versions[live] }]);
    expect(
      liveWeights("review", {
        finder: { job: "review", live: null, versions },
      }),
    ).toEqual([]);
  });

  it("goes back to the wide finder for every film by naming the previous one", () => {
    const { finder } = manifest;
    expect(finder.previous).toBe(manifest["finder-wide"].live);
    const back = liveWeights("review", {
      ...manifest,
      finder: { ...finder, live: finder.previous },
    });
    expect(back[0]).toEqual({
      ...liveWeights("review").find((w) => w.part === "finder-wide"),
      part: "finder",
    });
  });

  it("sends every other file when the wide finder is not in the store", async () => {
    const list = liveWeights("review");
    const wide = list.find((w) => w.part === "finder-wide");
    const partly = {
      get: async (key: string) =>
        key === wide?.sha256
          ? null
          : {
              size: list.find((w) => w.sha256 === key)?.bytes,
              body: new Response("x").body,
            },
    } as unknown as R2Bucket;
    const { put, fetch } = container();
    const state = run();
    while (await handWeights(partly, fetch, state, saved, list));
    expect(state.tried).toEqual(list.map((w) => w.part));
    expect(put.map((p) => p.headers.get("X-Hone-Part"))).toEqual(
      list.map((w) => w.part).filter((part) => part !== "finder-wide"),
    );
  });

  it("lets a review name the file that ran for any part, and no other", () => {
    const image = Object.fromEntries(
      ["prompts", "topics", "rules"].map((k) => [k, "0".repeat(64)]),
    );
    const versions = { ...image, reader: "a", checker: "b" };
    expect(validVersions(versions)).toBe(true);
    for (const part of Object.keys(manifest))
      expect(validVersions({ ...versions, [part]: "1".repeat(64) })).toBe(true);
    expect(
      validVersions({ ...versions, "numbers-stopped": "1".repeat(64) }),
    ).toBe(true);
    expect(validVersions({ ...versions, other: "1".repeat(64) })).toBe(false);
  });

  const run = () => handover(60_000);
  const saved = () => {};

  it("sends one file a call, under its hash, by name", async () => {
    await bucket().put("one", "first");
    await bucket().put("two", "second");
    const list = [weight("finder", "one", 5), weight("numbers", "two", 6)];
    const { put, fetch } = container();
    const state = run();
    const hand = (parts = list) =>
      handWeights(bucket(), fetch, state, saved, parts);
    expect(await hand(list.slice(1))).toBe(true);
    // A release in the middle put another part ahead of the one already sent.
    expect(await hand()).toBe(true);
    expect(await hand()).toBe(false);
    expect(put.map((p) => [p.path, p.body])).toEqual([
      ["/weights/two", "second"],
      ["/weights/one", "first"],
    ]);
    expect(put[1]?.headers.get("Content-Length")).toBe("5");
    expect(put[1]?.headers.get("X-Hone-Part")).toBe("finder");
    expect(put[1]?.headers.get("X-Hone-File")).toBe("finder.onnx");
  });

  it("goes past a missing or wrong file, a refusal and a lost container", async () => {
    await bucket().put("short", "cu");
    await bucket().put("one", "first");
    const list = [
      weight("finder", "absent", 5),
      weight("numbers-first", "short", 5),
      weight("numbers", "one", 5),
    ];
    const { put, fetch } = container(400);
    const state = run();
    while (await handWeights(bucket(), fetch, state, saved, list));
    expect(state.tried).toEqual(["finder", "numbers-first", "numbers"]);
    expect(put.map((p) => p.path)).toEqual(["/weights/one"]);
    const lost = () => Promise.reject(new Error("lost"));
    expect(await handWeights(bucket(), lost, run(), saved, list)).toBe(true);
    expect(await handWeights(undefined, fetch, run(), saved, list)).toBe(false);
  });

  it("hands the forms for the chip to a place of our own only, after the networks", async () => {
    await bucket().put("one", "first");
    await bucket().put("shape", "chip");
    const list = [
      { ...weight("numbers", "one", 5), form: { sha256: "shape", bytes: 4 } },
      { ...weight("finder", "absent", 5), form: { sha256: "none", bytes: 4 } },
    ];
    const said = vi.spyOn(console, "log");
    const container_ = container();
    const there = run();
    while (await handWeights(bucket(), container_.fetch, there, saved, list));
    expect(container_.put.map((p) => p.path)).toEqual(["/weights/one"]);

    const calls: { path: string; file: string; put: Put }[] = [];
    const of: (string | null)[] = [];
    const place = async (path: string, init: Ask) => {
      const file = new Headers(init.headers).get("X-Hone-File") ?? "";
      calls.push({ path, file, put: init.body as Put });
      of.push(new Headers(init.headers).get("X-Hone-Of"));
      return new Response(null, { status: 204 });
    };
    const home = run();
    while (await handWeights(bucket(), place, home, saved, list, true));
    expect(home.tried).toEqual([
      "numbers",
      "finder",
      "numbers.coreml",
      "finder.coreml",
    ]);
    expect(calls.map((c) => [c.path, c.file])).toEqual([
      ["/weights/one", "numbers.onnx"],
      ["/weights/shape", "shape.coreml"],
    ]);
    // A form says which network it is of.
    expect(of).toEqual([null, "one"]);
    const put = calls[1]?.put;
    expect([put?.length, put?.sha]).toEqual([4, "shape"]);
    // Every opening reads the store again.
    for (let n = 0; n < 2; n++)
      expect(await new Response(await put?.open()).text()).toBe("chip");
    // Here each file has its own time, as long as the job has some to spare.
    const none = handover(-1);
    expect(await handWeights(bucket(), place, none, saved, list, true)).toBe(
      false,
    );
    const late = { ...handover(3_600_000), until: 0 };
    while (await handWeights(bucket(), place, late, saved, list, true));
    expect(late.tried).toEqual([
      "numbers",
      "finder",
      "numbers.coreml",
      "finder.coreml",
    ]);
    // One that is missing is said in fixed words.
    expect(said.mock.calls).toContainEqual([
      "A form for the chip did not arrive.",
    ]);
    // What the job may hand lists a form wherever weights.json does.
    const listed = liveWeights("review").filter((w) => w.form);
    expect(listed.map((w) => w.part)).toEqual([
      "numbers-first",
      "numbers",
      "ink",
    ]);
  });

  it("keeps one short time limit, within what the job has to spare", async () => {
    const before = Date.now();
    expect(handover(3_600_000).until - before).toBeLessThanOrEqual(31_000);
    const list = [weight("finder", "one", 5)];
    const { put, fetch } = container();
    expect(await handWeights(bucket(), fetch, handover(-1), saved, list)).toBe(
      false,
    );
    // A store that never answers is given up on.
    const silent = { get: () => new Promise(() => {}) } as unknown as R2Bucket;
    expect(await handWeights(silent, fetch, handover(100), saved, list)).toBe(
      true,
    );
    expect(put).toEqual([]);
  });
});
