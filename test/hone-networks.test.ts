import { env, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import type { LiveNet, Word } from "../src/team/coaching/places/networks";
import {
  handover,
  handWeights,
  liveWeights,
} from "../src/team/coaching/weights";
import manifest from "../video/weights.json";
import { expectLogs } from "./setup";

const coordinator = () =>
  (env as unknown as Env).HONE_COORDINATOR.getByName("installation");
const sha = (c: string) => c.repeat(64);
const numbers: LiveNet = {
  part: "numbers",
  floor: manifest.numbers.live,
  net: { sha256: sha("a"), bytes: 5, form: { sha256: sha("b"), bytes: 4 } },
  since: 7,
  settled: true,
};
const judge: LiveNet = {
  part: "puck-judge",
  floor: manifest["puck-judge"].live,
  net: { sha256: sha("c"), bytes: 5 },
  since: 7,
  settled: true,
};
const answer = (...networks: unknown[]) => ({ v: 1, networks, count: null });

type Inside = { env: Env };
const said: Word[] = [];
/** The store says this; none: it is down. */
const store = (says?: unknown) =>
  runInDurableObject(coordinator(), (instance) => {
    (instance as unknown as Inside).env.HONE_LEARNING = {
      networks: async (word: Word) => {
        said.push(word);
        if (says === undefined) throw new Error("down");
        return says;
      },
    } as unknown as Env["HONE_LEARNING"];
  });
const asks = async (says?: unknown) => {
  await store(says);
  await coordinator().wake();
  return coordinator().netsNow();
};

afterEach(async () => {
  said.length = 0;
  await runInDurableObject(coordinator(), (_, { storage }) =>
    storage.deleteAll(),
  );
});

describe("the list of networks a job takes", () => {
  it.each([
    ["a wrong floor", { ...numbers, floor: sha("d") }],
    ["a part that is none", { ...numbers, part: "puck" }],
    ["a short hash", { ...numbers, net: { ...numbers.net, sha256: "a" } }],
    [
      "a network too large",
      { ...numbers, net: { ...numbers.net, bytes: 25_000_001 } },
    ],
    ["a key too many", { ...numbers, file: "x" }],
    [
      "a number reader without a form",
      { ...numbers, net: { sha256: sha("a"), bytes: 5 } },
    ],
  ])("drops a row with %s", async (_, row) => {
    expect(await asks(answer(row, judge))).toEqual([judge]);
  });

  it("drops a part named twice", async () => {
    expect(await asks(answer(numbers, judge, numbers))).toEqual([judge]);
  });

  it("is what was kept while the store is down, and nothing before that", async () => {
    expect(await asks()).toEqual([]);
    expect(await asks(answer(numbers, judge))).toEqual([numbers, judge]);
    expect(await asks()).toEqual([numbers, judge]);
    expectLogs("film_networks_failed");
  });

  it("says for each part whether it is learned and since when", async () => {
    await asks(
      answer(numbers, { ...judge, net: { sha256: judge.floor, bytes: 5 } }),
    );
    expect((await coordinator().networksNow()).parts).toEqual([
      { part: "numbers", learned: true, since: 7 },
      { part: "puck", learned: false, since: 7 },
    ]);
  });

  it("is empty under the word released", async () => {
    await asks(answer(numbers, judge));
    await runInDurableObject(coordinator(), (_, { storage }) =>
      storage.kv.put("networks-word", "released"),
    );
    expect(await asks(answer(numbers, judge))).toEqual([]);
    expect(said.at(-1)?.word).toBe("released");
  });

  it("leaves a network out after two failures in a row, and tells the store at once", async () => {
    await asks(answer(numbers, judge));
    said.length = 0;
    const nets = [numbers, judge];
    const ran = (job: string, part: "failed" | "nothing" | string) =>
      coordinator().netsRan(job, {
        nets,
        said: { numbers: part, "puck-judge": judge.net.sha256 },
      });
    await ran("1", "failed");
    // Nothing to read says nothing, and a job said again counts once.
    await ran("2", "nothing");
    await ran("3", "nothing");
    await ran("1", "failed");
    expect(await coordinator().netsNow()).toEqual(nets);
    expect(said).toEqual([]);
    await ran("4", "failed");
    expect(await coordinator().netsNow()).toEqual([judge]);
    expect(said.at(-1)?.failed).toEqual([
      { part: "numbers", sha256: numbers.net.sha256, inRow: 2 },
    ]);
  });

  it("never leaves the released network out, names it, and lets a good run clear it", async () => {
    const released = {
      ...numbers,
      net: { ...numbers.net, sha256: manifest.numbers.live },
    };
    await asks(answer(released));
    said.length = 0;
    const ran = (job: string, word: string) =>
      coordinator().netsRan(job, {
        nets: [released],
        said: { numbers: word },
      });
    const named = async () => (await coordinator().learned())?.exceptions;
    await ran("1", "failed");
    await ran("2", "failed");
    expect(await coordinator().netsNow()).toEqual([released]);
    expect(said.at(-1)?.failed).toEqual([
      { part: "numbers", sha256: released.net.sha256, inRow: 2 },
    ]);
    expect(await named()).toContainEqual({ what: "released", part: "numbers" });
    // A learned one takes its place, and then the way back.
    await asks(answer(numbers));
    expect((await named()) ?? []).not.toContainEqual(
      expect.objectContaining({ what: "released" }),
    );
    await asks(answer(released));
    expect(await named()).toContainEqual({ what: "released", part: "numbers" });
    await ran("3", released.net.sha256);
    expect((await named()) ?? []).not.toContainEqual(
      expect.objectContaining({ what: "released" }),
    );
    // This store answers for the list alone.
    expectLogs("film_learning_failed");
  });

  it("counts a judge that failed, and never one that had nothing to read", async () => {
    await asks(answer(judge));
    const ran = (job: string, part: "failed" | "nothing") =>
      coordinator().netsRan(job, {
        nets: [judge],
        said: { "puck-judge": part },
      });
    for (const job of ["1", "2", "3"]) await ran(job, "nothing");
    expect(await coordinator().netsNow()).toEqual([judge]);
    await ran("4", "failed");
    await ran("5", "failed");
    expect(await coordinator().netsNow()).toEqual([]);
  });

  it("counts what is read off a broken job once in 24 hours", async () => {
    await asks(answer(judge));
    const broke = (job: string) =>
      coordinator().netsRan(job, {
        nets: [judge],
        refused: ["puck-judge"],
        inferred: true,
      });
    // 23:55 and 00:05 in Los Angeles.
    const night = Date.parse("2030-01-16T07:55:00Z");
    vi.useFakeTimers({ toFake: ["Date"], now: night });
    try {
      await broke("one");
      vi.setSystemTime(night + 10 * 60 * 1000);
      await broke("two");
      expect(await coordinator().netsNow()).toEqual([judge]);
      vi.setSystemTime(night + 24 * 60 * 60 * 1000);
      await broke("three");
      expect(await coordinator().netsNow()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops an answer of the store that comes after a later one", async () => {
    await runInDurableObject(coordinator(), async (instance) => {
      let late = (_: unknown) => {};
      let asked = 0;
      (instance as unknown as Inside).env.HONE_LEARNING = {
        networks: () =>
          asked++
            ? Promise.resolve(answer(judge))
            : new Promise((done) => {
                late = done;
              }),
      } as unknown as Env["HONE_LEARNING"];
      const first = instance.wake();
      await instance.wake();
      late(answer(numbers, judge));
      await first;
    });
    expect(await coordinator().netsNow()).toEqual([judge]);
  });

  it("starts the count anew when the network ran", async () => {
    await asks(answer(judge));
    const ran = (job: string, refused: string[]) =>
      coordinator().netsRan(job, {
        nets: [judge],
        said: { "puck-judge": judge.net.sha256 },
        refused,
      });
    await ran("1", ["puck-judge"]);
    await ran("2", []);
    await ran("3", ["puck-judge"]);
    expect(await coordinator().netsNow()).toEqual([judge]);
  });
});

describe("a network the film program refuses", () => {
  const bucket = () => env.HONE_WEIGHTS;
  const parts = {
    numbers: {
      job: "review",
      live: "floor",
      versions: {
        floor: {
          bytes: 5,
          file: "numbers.onnx",
          chip: { sha256: "shape", bytes: 4 },
        },
      },
    },
  };
  const list = liveWeights("review", parts, [
    {
      ...numbers,
      net: { sha256: "new", bytes: 3, form: { sha256: "form", bytes: 4 } },
    },
  ]);
  const run = async (status: (path: string) => number) => {
    await bucket().put("floor", "floor");
    await bucket().put("shape", "chip");
    await bucket().put("new", "new");
    await bucket().put("form", "form");
    const sent: [string, string | null][] = [];
    const state = handover(60_000);
    while (
      await handWeights(
        bucket(),
        async (path, init) => {
          sent.push([path, new Headers(init.headers).get("X-Hone-Of")]);
          return new Response(null, { status: status(path) });
        },
        state,
        () => {},
        list,
        true,
        liveWeights("review", parts),
      )
    );
    return { sent, refused: state.refused };
  };

  it("has the released one and its form sent instead", async () => {
    const { sent, refused } = await run((path) =>
      path === "/weights/new" ? 400 : 204,
    );
    expect(refused).toEqual(["numbers"]);
    expect(sent).toEqual([
      ["/weights/new", null],
      ["/weights/floor", null],
      ["/weights/shape", "floor"],
    ]);
  });

  it("stays where the line broke", async () => {
    const { sent, refused } = await run((path) =>
      path === "/weights/new" ? 503 : 204,
    );
    expect(refused).toBeUndefined();
    // No form follows a network that is not there.
    expect(sent).toEqual([["/weights/new", null]]);
  });
});
