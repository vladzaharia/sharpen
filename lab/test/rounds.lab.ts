import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Networks } from "../../src/team/coaching/places/networks";
import openSet from "../../video/open-set.json";
import manifest from "../../video/weights.json";
import type { TeachOrder } from "../src/orders";
import { nextSet } from "../src/rounds";
import {
  ALIKE,
  BARS,
  begins,
  CANDIDATE,
  CHOOSE,
  DAY,
  EXAM,
  films,
  free,
  gameOf,
  LIVE,
  laid,
  lessons,
  NET,
  NO_PUCK,
  networks,
  OPEN,
  passed,
  Reader,
  read,
  ready,
  round,
  SIDES,
  second,
  sql,
  TEACH,
  Teacher,
  turn,
  wants,
} from "./games";
import {
  bytesOf,
  call,
  env,
  HOUR,
  idle,
  inBucket,
  lab,
  learned,
  NOW,
  type Program,
  rows,
  saved,
  sha,
  taken,
  told,
} from "./machine";

/** What the teaching program opens of a second reading. */
const OPENED = ["head.json", "numbers.json", "record.tar", "solver.json"];

describe("whose turn an exam is", () => {
  it("is the last set until it was used three times, then the oldest free games", () => {
    const stock = ["5", "4", "3", "2", "1"];
    expect(nextSet([], stock)).toEqual(["4", "5"]);
    const set = ["4", "5"];
    expect(nextSet([set], stock)).toEqual(set);
    expect(nextSet([set, set, set], stock)).toEqual(["2", "3"]);
    // One of its games was taken out.
    expect(nextSet([set], ["5", "3", "2"])).toEqual(["2", "3"]);
    expect(nextSet([["2", "3"]], ["3", "1"])).toBeNull();
  });
});

describe("a round of teaching", () => {
  beforeEach(() => ready());

  it("never orders a lesson of an exam game the app saved", async () => {
    await sql(`UPDATE films SET purpose = 'scouting'`);
    const order = await turn(await wants("wants reading", [CHOOSE]), {
      ...laid,
      "state-1": "state one",
    });
    expect(order.games.map(({ game }) => game)).toEqual([...TEACH, CHOOSE]);
    expect(order.lessons).toEqual([]);
  });

  // Every step of a round one after the other, so it may take long.
  it("goes from the first turn to a candidate that waits to go live", async () => {
    const first = await turn(await wants("wants reading", [CHOOSE]), {
      ...lessons,
      ...laid,
      "state-1": "state one",
    });
    expect(first).toMatchObject({
      v: 1,
      round: "numbers-1",
      part: "numbers",
      do: "round",
      night: "2036-01-10",
      until: new Date(NOW + 100 * 60_000).toISOString(),
      base: { net: { sha256: NET }, onnx: { sha256: LIVE }, taught: [] },
      open: { sha256: OPEN },
      history: [{ round: "numbers-1", games: [], base: NET }],
      lessons: [],
    });
    expect(first.stock.map(({ game }) => game).sort()).toEqual(EXAM);
    expect(first.games.map(({ game, side }) => [game, side])).toEqual([
      ...TEACH.map((game) => [game, "teach"]),
      [CHOOSE, "choose"],
    ]);
    expect(first.games.at(-1)?.dressed).toEqual({
      home: [7, 9, 1],
      away: [7, 9, 1],
    });
    // The exam stays closed, and nobody is told of a team.
    expect(first).not.toHaveProperty("exam");
    expect(JSON.stringify(first)).not.toMatch(/Shoresy|Hanson/);

    const again = await second();
    expect(again).toMatchObject({
      keep: ["record"],
      weights: { numbers: { sha256: await sha(CANDIDATE) } },
    });
    const next = await turn(await wants("wants exam", EXAM));
    expect(next.state?.name).toBe("state-1");
    expect(next.lessons.map(({ name }) => name).sort()).toEqual(
      Object.keys(lessons).sort(),
    );
    const choose = next.games.at(-1);
    // Everything that the program opens there: video/tests/test_teach_round.py.
    expect(choose?.again?.map(({ name }) => name)).toEqual(OPENED);
    // The exam is written before one of its games is handed out.
    expect(await round()).toMatchObject({
      exam: JSON.stringify(EXAM),
      exam_night: "2036-01-10",
    });
    await second();
    await second();
    // A pass in another night leaves no night without a step behind.
    vi.setSystemTime(NOW + DAY);
    const last = await turn(
      {
        state: "passed",
        before: { answered: 41.5, line: "words are not kept" },
        after: { answered: 60 },
        bars: BARS,
        taught_on: TEACH,
      },
      {
        "numbers-reader.safetensors": "the same in teaching form",
        "package.json": "{}",
      },
    );
    expect(last.exam?.games.map(({ game }) => game)).toEqual(EXAM);
    const onnx = await sha(CANDIDATE);
    expect(await round()).toMatchObject({
      state: "passed",
      still: 0,
      onnx,
      taught_on: JSON.stringify(TEACH),
      counted: JSON.stringify({
        before: { answered: 41.5 },
        after: { answered: 60 },
        bars: BARS,
      }),
    });
    expect(await networks()).toContain(onnx);
    expect(await inBucket("rounds/")).toEqual([]);
    expect(told.at(-1)).toEqual({
      event: "round_over",
      part: "numbers",
      passed: true,
      failed_bar: null,
    });
    // A round that waits to go live is nobody's concern.
    expect((await learned()).exceptions).toEqual([NO_PUCK]);
    // Before its trial it is brought into the form of Apple's chip.
    expect(await turn({ state: "failed" })).toMatchObject({
      do: "form",
      base: { onnx: { sha256: onnx } },
    });
    // Nothing is taught while it waits.
    await idle();
  });

  it("goes on from its last state on the next night, and keeps two", async () => {
    for (const n of [1, 2, 3]) {
      const order = await turn(
        { state: "goes on" },
        { ...lessons, [`state-${n}`]: `state ${n}` },
      );
      expect(order.state?.name).toBe(n > 1 ? `state-${n - 1}` : undefined);
      vi.setSystemTime(NOW + n * DAY);
    }
    expect(await inBucket("rounds/")).toEqual([
      "rounds/numbers-1/state-2",
      "rounds/numbers-1/state-3",
    ]);
    expect(await rows("rounds")).toHaveLength(1);
  });

  it("keeps the lessons and the state of a turn that is cut short", async () => {
    const program = new Teacher();
    const courier = await taken(program);
    await courier.begin();
    await courier.until(() => !!program.turn);
    const [name, state] = [`lesson-${TEACH[0]}.tar`, "state-1"];
    const made = async (one: string) => {
      program.files[one] = bytesOf(one);
      const bytes = bytesOf(one);
      return { name: one, bytes: bytes.length, sha256: await sha(bytes) };
    };
    program.status = {
      state: "running",
      step: "Teaching, run 1.",
      done: 1,
      of: 9,
      files: [await made(name)],
      checkpoint: await made(state),
    };
    const stored = async () =>
      (await rows("files")).some(
        ({ kind, stored_at }) => kind === "lesson" && stored_at,
      ) && (await rows("states")).some(({ stored_at }) => stored_at);
    await courier.until(stored);
    await courier.end("busy");
    await courier.until(free);
    expect(await round()).toMatchObject({ state: "open", same: 0, done: 1 });
    // The cuts of a game that is a lesson are not needed any more.
    const kept = (await rows("files")).filter(
      ({ film_id, kind }) =>
        film_id === films[TEACH[0] as string] && kind === "kept",
    );
    expect(kept.map(({ name }) => name)).not.toContain("numbers-0.tar");
    const order = await turn({ state: "goes on" }, { "state-2": "two" });
    expect(order.state?.name).toBe(state);
    expect(order.lessons.map(({ name }) => name)).toEqual([name]);
  });

  it("stops when it breaks three times the same way, and says so", async () => {
    await turn(null);
    await turn(null);
    await idle();
    vi.setSystemTime(NOW + DAY);
    await turn(null);
    expect(await round()).toMatchObject({ state: "stopped", word: "broken" });
    expect((await learned()).exceptions).toEqual([
      { what: "failed", part: "numbers", bar: null },
      NO_PUCK,
    ]);
    vi.setSystemTime(NOW + 2 * DAY);
    await idle();
    // An exam entered by hand meanwhile is no reason to try it again.
    const used = [{ games: EXAM, night: "2026-12-25" }];
    expect((await begins({ used })).status).toBe(200);
    expect(await rows("rounds")).toHaveLength(2);
    await idle();
  });

  it("is tried again after it stopped only with three games that were not in it", async () => {
    await turn(null);
    await turn(null);
    await idle();
    vi.setSystemTime(NOW + DAY);
    await turn(null);
    expect(await round()).toMatchObject({ state: "stopped" });
    vi.setSystemTime(NOW + 2 * DAY);
    await read(gameOf("teach", "numbers", 0), "2026-12-07");
    await read(gameOf("teach", "numbers", 1), "2026-12-08");
    await idle();
    expect(await rows("rounds")).toHaveLength(1);
    await read(gameOf("teach", "numbers", 2), "2026-12-09");
    expect((await taken(new Teacher())).handed).toMatchObject({
      kind: "teach",
    });
    expect(await round(1)).toMatchObject({ name: "numbers-2", state: "open" });
  });

  it.each(["trial", "watch"])(
    "begins no other round of its part while one is in its %s",
    async (state) => {
      await passed();
      await sql(`UPDATE rounds SET state = ?, form_at = 1`, state);
      await idle();
      expect(await rows("rounds")).toHaveLength(1);
    },
  );

  it("stops after three nights in which it silenced the machine", async () => {
    for (const n of [1, 2, 3]) {
      const program = new Teacher();
      const courier = await taken(program);
      await courier.begin();
      vi.setSystemTime(Date.now() + HOUR / 4);
      await courier.until(free);
      expect(await round()).toMatchObject({
        state: n < 3 ? "open" : "stopped",
      });
      vi.setSystemTime(NOW + n * DAY);
    }
    await idle();
  });

  /** One night in which the work is cut off before anything came of it. */
  const cutOff = async (n: number, program: Program = new Teacher()) => {
    vi.setSystemTime(NOW + n * DAY);
    const courier = await taken(program);
    expect((await courier.begin()).status).toBe(200);
    await courier.end("busy");
    await courier.until(free);
  };
  it("is named after three nights without a finished turn, and ends after fourteen", async () => {
    for (let n = 0; n < 14; n++) {
      await cutOff(n);
      expect(await round()).toMatchObject({ state: "open", still: n + 1 });
      expect((await learned()).exceptions).toEqual([
        ...(n < 2
          ? []
          : [{ what: "teaching", part: "numbers", nights: n + 1 }]),
        NO_PUCK,
      ]);
    }
    vi.setSystemTime(NOW + 14 * DAY);
    await idle();
    expect(await rows("rounds")).toMatchObject([
      { state: "stopped", word: "nights", onnx: null },
    ]);
    expect((await learned()).exceptions).toEqual([
      { what: "failed", part: "numbers", bar: "stuck" },
      NO_PUCK,
    ]);
    // The next begins like after any that stopped: with three games that were not in it.
    for (const n of [0, 1, 2])
      await read(gameOf("teach", "numbers", n), "2026-12-20");
    await turn({ state: "goes on" }, { "state-1": "one" });
    expect(await round(1)).toMatchObject({ name: "numbers-2", state: "open" });
  });

  it("is named too when its second reading is cut every night", async () => {
    await turn(await wants("wants reading", [CHOOSE]), {
      ...lessons,
      ...laid,
      "state-1": "one",
    });
    expect(await round()).toMatchObject({ wait: "reading", still: 0 });
    for (const n of [1, 2, 3]) await cutOff(n, new Reader());
    expect(await round()).toMatchObject({ wait: "reading", still: 3 });
    expect((await learned()).exceptions).toEqual([
      { what: "teaching", part: "numbers", nights: 3 },
      NO_PUCK,
    ]);
    await second();
    expect(await round()).toMatchObject({ still: 0 });
  });

  it("stands still in no night that left a lesson or a state", async () => {
    await cutOff(0);
    vi.setSystemTime(NOW + DAY);
    const program = new Teacher();
    const courier = await taken(program);
    await courier.begin();
    await courier.until(() => !!program.turn);
    const [name, bytes] = [`lesson-${TEACH[0]}.tar`, bytesOf("a lesson")];
    program.files[name] = bytes;
    program.status = {
      state: "running",
      step: "Teaching, run 1.",
      done: 1,
      of: 9,
      files: [{ name, bytes: bytes.length, sha256: await sha(bytes) }],
    };
    await courier.until(async () =>
      (await rows("files")).some(
        ({ kind, stored_at }) => kind === "lesson" && stored_at,
      ),
    );
    await courier.end("busy");
    await courier.until(free);
    expect(await round()).toMatchObject({ state: "open", still: 0 });
    await cutOff(2);
    expect(await round()).toMatchObject({ still: 1 });
  });

  it.each([
    ["no answer", {}],
    ["no state to go on from", { state: "goes on" }],
    ["a game that it was not given", { state: "failed", taught_on: ["1"] }],
    ["an exam that is not due", { state: "wants exam", games: TEACH }],
    ["a reading of nothing", { state: "wants reading", games: [] }],
    ["a reading of its lessons", { state: "wants reading", games: TEACH }],
    ["a candidate without an exam", { state: "passed", bars: BARS }],
  ])(
    "does not believe %s",
    async (_, { games, ...said }: { games?: string[]; state?: string }) => {
      const state = said.state ?? "";
      await turn(games ? await wants(state, games) : said, laid);
      expect(await round()).toMatchObject({
        state: "open",
        same: 1,
        exam: null,
      });
    },
  );

  it("reads again only the choosing games that the program found worth it", async () => {
    const number = gameOf("choose");
    await read(number, "2026-12-08");
    const first = await turn(
      {
        ...(await wants("wants reading", [CHOOSE])),
        line: "The choosing games are to be read again with the new weights.",
      },
      { ...lessons, ...laid, "state-1": "state one" },
    );
    const chosen = ({ games }: TeachOrder) =>
      games.filter(({ side }) => side === "choose");
    expect(chosen(first).map(({ game }) => game)).toEqual([CHOOSE, number]);
    expect(await round()).toMatchObject({ wait: "reading", same: 0 });
    await second();
    // The next is a turn again, and the round still knows every game it was given.
    const next = await turn({ state: "goes on" }, { "state-2": "two" });
    expect(chosen(next).map(({ again }) => !!again)).toEqual([true, false]);
  });

  it("reads a choosing game once more of which too little was kept", async () => {
    await turn(await wants("wants reading", [CHOOSE]), {
      ...lessons,
      ...laid,
      "state-1": "one",
    });
    // As an earlier release left the round after its reading: two files, and two turns that broke on them.
    const film = films[CHOOSE] as string;
    const candidate = await sha(CANDIDATE);
    const old = await Promise.all(
      ["record.tar", "solver.json"].map(async (name) => {
        const id = crypto.randomUUID();
        // The same bytes as the next reading makes, the worst case.
        const bytes = new Reader().files[name] as Uint8Array;
        await sql(
          `INSERT INTO files (id, film_id, kind, place, bytes, sha256, name, stored_at, made_by) VALUES (?, ?, 'record', 'bucket', ?, ?, ?, ?, ?)`,
          id,
          film,
          bytes.length,
          await sha(bytes),
          name,
          NOW,
          candidate,
        );
        await env.FILMS.put(`${film}/${id}`, bytes);
        return `${film}/${id}`;
      }),
    );
    await sql(
      `UPDATE rounds SET word = 'broken', same = 2, cuts = 2, gave_way = 0, done = 0, whole = 1, still = 0, night = '2036-01-09', still_night = '2036-01-09'`,
    );
    expect(await round()).toMatchObject({
      state: "open",
      wait: "reading",
      again: JSON.stringify([CHOOSE]),
      onnx: candidate,
    });

    // The first step is the reading, with that network. One that breaks does not end the round.
    const program = new Reader();
    const courier = await taken(program);
    expect(courier.handed).not.toHaveProperty("kind");
    await courier.begin();
    await courier.until(() => !!program.order);
    expect(program.order).toMatchObject({
      keep: ["record"],
      weights: { numbers: { sha256: candidate } },
    });
    program.status = { state: "failed", error: "broken" };
    await courier.until(free);
    expect(await round()).toMatchObject({
      state: "open",
      wait: "reading",
      same: 1,
    });

    await second();
    expect(await round()).toMatchObject({ state: "open", word: null, same: 0 });
    // Then the turn, with the whole reading and nothing of the old one.
    const next = await turn({ state: "goes on" }, { "state-2": "two" });
    expect(next.state?.name).toBe("state-1");
    expect(next.games.at(-1)).toMatchObject({
      game: CHOOSE,
      again: OPENED.map((name) => ({ name })),
      again_with: candidate,
    });
    const records = (await rows("files")).filter(
      ({ kind }) => kind === "record",
    );
    expect(records.map(({ name }) => name).sort()).toEqual(OPENED);
    const stored = await inBucket();
    for (const key of old) expect(stored).not.toContain(key);
  });

  /** What ends a turn cannot be written down. */
  const torn = () =>
    sql(
      `CREATE TRIGGER torn BEFORE UPDATE OF gave_way ON rounds BEGIN SELECT RAISE(ABORT, 'torn'); END`,
    );
  const again = async () =>
    (await rows("files"))
      .filter(({ kind }) => kind === "record")
      .map(({ name }) => name)
      .sort();
  it.each([
    ["is told", async () => {}, "patience"],
    ["cannot be written down", torn, "broken"],
  ])(
    "stops when a second reading breaks three times after its first file, and the end %s",
    async (_, tear, word) => {
      await turn(await wants("wants reading", [CHOOSE]), {
        ...lessons,
        ...laid,
        "state-1": "one",
      });
      await tear();
      for (const [n, day] of [0, 0, 1].entries()) {
        vi.setSystemTime(NOW + day * DAY);
        const program = new Reader();
        const courier = await taken(program);
        expect(courier.handed).not.toHaveProperty("kind");
        await courier.begin();
        await program.finish();
        // Of all that it names it hands over one.
        const { "head.json": head } = program.files;
        program.files = { "head.json": head as Uint8Array };
        await courier.until(async () => (await again()).length > 0);
        await courier.until(free);
        expect(await round()).toMatchObject({
          state: n < 2 ? "open" : "stopped",
          word,
          same: n + 1,
        });
        expect(await again()).toEqual([]);
      }
    },
  );

  it("keeps a whole second reading whose end cannot be written down", async () => {
    await turn(await wants("wants reading", [CHOOSE]), {
      ...lessons,
      ...laid,
      "state-1": "one",
    });
    await torn();
    await second();
    await sql(`DROP TRIGGER torn`);
    expect(await again()).toEqual(OPENED);
    expect(await round()).toMatchObject({ state: "open", same: 1 });
    const next = await turn({ state: "goes on" }, { "state-2": "two" });
    expect(next.games.at(-1)?.again?.map(({ name }) => name)).toEqual(OPENED);
  });

  it("waits no longer for a network that is online", async () => {
    await passed();
    await sql(
      `UPDATE rounds SET state = 'live', teach = '[]', taught_on = NULL`,
    );
    const { history, base } = await turn({ state: "goes on" });
    expect(history).toMatchObject([
      { round: "numbers-1", exam: EXAM },
      { round: "numbers-2" },
    ]);
    // As the program asks it: "Round X passed and waits to go live."
    const waits = history.filter(
      (one) => one.passed && one.base === base.net.sha256,
    );
    expect(waits).toEqual([]);
  });

  it("is not blamed for a night that ends while its files are handed over", async () => {
    const program = new Teacher();
    const courier = await taken(program);
    await courier.begin();
    await courier.until(() => program.gifts.length > 1);
    vi.setSystemTime(NOW + 5 * HOUR);
    await courier.until(free);
    expect(program.turn).toBeUndefined();
    expect(await round()).toMatchObject({
      state: "open",
      word: null,
      cuts: 0,
      gave_way: 1,
    });
  });

  it("rests for the night after it gave way five times", async () => {
    for (let n = 0; n < 5; n += 1) {
      const courier = await taken(new Teacher());
      await courier.end("busy");
      await courier.until(free);
    }
    expect(await round()).toMatchObject({ state: "open", same: 0, cuts: 0 });
    await idle();
    vi.setSystemTime(NOW + DAY);
    await turn({ state: "nothing" });
  });

  it("ends when a film of its exam has expired", async () => {
    await turn({ state: "goes on" }, { "state-1": "state one" });
    await sql(
      `UPDATE rounds SET onnx = ?, exam = ?, exam_night = '2036-01-10'`,
      await sha(CANDIDATE),
      JSON.stringify(EXAM),
    );
    await sql(
      `UPDATE films SET state = 'expired' WHERE id = ?`,
      films[EXAM[0] as string],
    );
    // Another begins in its place, once there are two exam games that were never opened.
    await idle();
    expect(await rows("rounds")).toHaveLength(1);
    await read("401398", "2026-12-08");
    await read("401835", "2026-12-09");
    expect((await turn({ state: "nothing" })).round).toBe("numbers-2");
    expect(await round()).toMatchObject({ state: "closed" });
  });

  it("keeps the numbers of one that failed, and lets its networks go", async () => {
    const bars = { ...BARS, "the open exam": false };
    const said = { state: "failed", after: { open: 12 }, bars };
    await turn({ ...said, taught_on: TEACH }, laid);
    expect(await round()).toMatchObject({ state: "failed" });
    expect(told.at(-1)).toMatchObject({ passed: false, failed_bar: "open" });
    expect(await networks()).not.toContain(await sha(CANDIDATE));
    // Its games have taught, so no other is due.
    await idle();
  });

  it.each(["nothing", "failed"])(
    "leaves no second reading behind when it ends with %s",
    async (state) => {
      await turn(await wants("wants reading", [CHOOSE]), {
        ...lessons,
        ...laid,
        "state-1": "one",
      });
      await second();
      const again = async () =>
        (await rows("files")).filter(({ kind }) => kind === "record");
      expect(await again()).toHaveLength(OPENED.length);
      await turn({ state: "goes on" }, { "state-2": "two" });
      expect(await again()).toHaveLength(OPENED.length);
      const bars = { ...BARS, "the open exam": false };
      await turn(
        state === "failed" ? { state, bars, taught_on: [] } : { state },
      );
      expect(await round()).toMatchObject({ state });
      expect(await again()).toEqual([]);
    },
  );

  it("ends in the same moment as a game of it is taken out", async () => {
    await turn({ state: "goes on" }, { ...laid, "state-1": "state one" });
    const program = new Teacher();
    const courier = await taken(program);
    await courier.begin();
    await courier.until(() => !!program.turn);
    const film = films[TEACH[1] as string] as string;
    await call("remove", { film, reason: "person_asked" });
    expect(await round()).toMatchObject({ state: "withdrawn" });
    await program.says({ state: "goes on" }, { "state-2": "late" });
    await courier.until(free);
    await runDurableObjectAlarm(lab());
    expect(await round()).toMatchObject({ state: "withdrawn" });
    expect(await inBucket("rounds/")).toEqual([]);
    expect(await inBucket(film)).toEqual([]);
    expect(await networks()).toEqual(
      [LIVE, `nets/${NET}`, `sets/numbers/${OPEN}`].sort(),
    );
    expect(await rows("leaving")).toEqual([]);
  });

  it("starts from no network that has seen a game taken out", async () => {
    await sql(`UPDATE nets SET taught = '["5"]'`);
    await runInDurableObject(lab(), (_, state) => state.abort()).catch(
      () => {},
    );
    const film = await saved(5, "2026-12-09");
    await call("remove", { film, reason: "person_asked" });
    expect(await rows("nets")).toMatchObject([{ marked: NOW }]);
    expect((await learned()).exceptions).toEqual([
      { what: "empty", part: "numbers" },
      NO_PUCK,
    ]);
    await idle();
  });

  it("is not due before its network and its open exam are laid down", async () => {
    await sql(`DELETE FROM nets`);
    await idle();
    await env.HONE_WEIGHTS.delete(`nets/${NET}`);
    expect((await begins()).status).toBe(404);
    expect(await rows("rounds")).toEqual([]);
    // Nobody waits in silence for a part that was never entered.
    expect((await learned()).exceptions).toEqual([
      { what: "empty", part: "numbers" },
      NO_PUCK,
    ]);
  });

  it("says it has nothing to start from without its open set", async () => {
    await sql(`DELETE FROM sets`);
    await idle();
    expect((await learned()).exceptions).toEqual([
      { what: "empty", part: "numbers" },
      NO_PUCK,
    ]);
  });

  it("starts from the network that is online, and forgets nothing it was taught", async () => {
    await env.HONE_WEIGHTS.put(OPEN, "x");
    expect(await begins({ onnx: OPEN })).toMatchObject({ error: "not_live" });
    expect(await rows("nets")).toHaveLength(1);
    const taught = async () => (await rows("nets"))[0]?.taught;
    await begins({ taught: ["6", "5"] });
    await begins({ taught: ["7"] });
    expect(await taught()).toBe('["5","6","7"]');
    expect(await rows("nets")).toMatchObject([{ marked: null }]);
  });

  it("knows a game that was taken out before its network was entered", async () => {
    const film = await saved(5, "2026-12-09");
    await call("remove", { film, reason: "person_asked" });
    await begins({ taught: ["15"] });
    expect(await rows("nets")).toMatchObject([{ marked: null }]);
    await begins({ taught: ["5"] });
    expect(await rows("nets")).toMatchObject([{ marked: NOW }]);
    await idle();
  });

  it("counts an exam that was opened by hand like its own", async () => {
    const use = (night: string) => ({ games: [...EXAM].reverse(), night });
    const nights = ["2026-12-25", "2026-12-26"];
    expect(
      (await begins({ used: [{ games: [], night: "2026-12-25" }] })).status,
    ).toBe(400);
    // Whoever enters them sees which counted, also when one stands there twice.
    const two = nights.map((night) => ({ games: EXAM, night }));
    expect(
      await begins({ used: [...nights, "2026-12-26"].map(use) }),
    ).toMatchObject({ status: 200, used: { entered: two, there: [two[1]] } });
    expect(await begins({ used: nights.map(use) })).toMatchObject({
      used: { entered: [], there: two },
    });
    expect(await rows("rounds")).toHaveLength(2);
    // The third use of the set is a round's.
    const files = { ...laid, "state-1": "state one" };
    const { history } = await turn(await wants("wants exam", EXAM), files);
    expect(history).toEqual([
      ...nights.map((night, n) => ({
        round: `numbers-${n + 1}`,
        part: "numbers",
        night,
        games: [],
        base: NET,
        exam: EXAM,
        candidate: LIVE,
      })),
      expect.objectContaining({ round: "numbers-3" }),
    ]);
    expect(await round(2)).toMatchObject({ exam: JSON.stringify(EXAM) });
  });

  it("does not open a set again that was used three times by hand", async () => {
    const nights = ["2026-12-25", "2026-12-26", "2026-12-27"];
    await begins({ used: nights.map((night) => ({ games: EXAM, night })) });
    await idle();
    expect(await rows("rounds")).toHaveLength(3);
  });
});

describe("the two sides of a record", () => {
  const [oldest, newest] = EXAM as [string, string];
  const later = gameOf("exam");
  /** A round that has written down its exam. */
  const examined = async () =>
    turn(await wants("wants exam", EXAM), { ...laid, "state-1": "state one" });
  const older = (game: string) =>
    sql(
      `UPDATE readings SET made = 'an older version' WHERE film_id = ?`,
      films[game] ?? "",
    );
  /** A film is read, by the program as it is and not with a candidate. */
  const anew = async (sides: object = SIDES) => {
    const courier = await taken(new Reader(sides));
    expect(courier.handed).not.toHaveProperty("kind");
    await courier.begin();
    await courier.program.finish();
    await courier.until(
      async () =>
        !(await rows("readings")).some(({ runner }) => runner !== null),
    );
    expect(courier.program.order).not.toMatchObject({ keep: ["record"] });
    return courier.program.order;
  };
  /** Another number reader goes live and is held, as a round of its own does it. */
  const switched = async (onnx: string) => {
    const [net, form] = ["8".repeat(64), "7".repeat(64)];
    for (const key of [onnx, `nets/${net}`, form])
      await env.HONE_WEIGHTS.put(key, "x");
    await sql(
      `INSERT INTO nets (part, onnx, onnx_bytes, net, net_bytes, taught, at) VALUES ('numbers', ?, 1, ?, 1, '[]', ?)`,
      onnx,
      net,
      NOW,
    );
    await sql(
      `INSERT INTO rounds (name, part, n, state, began, ended, base, base_net, program, judge, package, teach, choose,
         onnx, onnx_bytes, form, form_bytes, form_at, share, count_set, floor, yes_at)
       VALUES ('numbers-1', 'numbers', 1, 'trial', ?1, ?1, ?2, ?3, 'program-1', 'j', 'x', '[]', '[]',
         ?4, 1, ?5, 1, ?1, 20, ?6, ?2, ?1)`,
      NOW,
      LIVE,
      NET,
      onnx,
      form,
      openSet.sha256,
    );
    await (exports as unknown as { Learning: Networks }).Learning.networks({
      v: 1,
      word: "itself",
      failed: [],
      counted: null,
    });
    await runInDurableObject(lab(), (instance) => {
      const { rounds } = instance as unknown as {
        rounds: {
          held(part: string): boolean;
        };
      };
      expect(rounds.held("numbers")).toBe(true);
    });
  };
  /** The store as it starts again: it knows no head. */
  const restarted = () =>
    runInDurableObject(lab(), (_, state) => state.abort()).catch(() => {});
  /** The store starts again, and the bucket does not give the head of this game until it is mended. */
  const headless = async (game: string) => {
    await restarted();
    const get = env.FILMS.get.bind(env.FILMS);
    const [head] = await sql(
      `SELECT film_id || '/' || id AS key FROM files WHERE film_id = ? AND name = 'head.json'`,
      films[game] ?? "",
    );
    let broken = true;
    await runInDurableObject(lab(), (store) => {
      const its = store as unknown as { env: typeof env };
      const FILMS = {
        get: async (key: string) => {
          if (broken && key === head?.key) throw new Error("get: (10001)");
          return get(key);
        },
        put: env.FILMS.put.bind(env.FILMS),
        head: env.FILMS.head.bind(env.FILMS),
        delete: env.FILMS.delete.bind(env.FILMS),
      };
      its.env = { ...its.env, FILMS } as unknown as typeof env;
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    return () => {
      broken = false;
    };
  };

  it("are asked of a game before it is set aside or chosen", async () => {
    const [choose, day] = [gameOf("choose"), "2026-12-08"];
    await ready({ [oldest]: ALIKE });
    await read(later, day);
    await read(choose, day, ALIKE);
    const { games, stock } = await turn({ state: "goes on" });
    expect(stock.map(({ game }) => game)).toEqual([newest, later]);
    expect(games.map(({ game }) => game)).toEqual([...TEACH, CHOOSE]);
  });

  it("put off a round while too few games have them", async () => {
    await ready({ [oldest]: { a: 11, b: null } });
    // Whoever looks sees why, whether or not a night was planned since.
    const lacks = [
      { what: "games", part: "numbers", side: "exam", needed: 1 },
      NO_PUCK,
    ];
    expect((await learned()).exceptions).toEqual(lacks);
    await idle();
    expect(await rows("rounds")).toEqual([]);
    expect((await learned()).exceptions).toEqual(lacks);
    await read(later, "2026-12-08");
    expect((await turn({ state: "goes on" })).round).toBe("numbers-1");
  });

  it.each(["teach", "choose"])(
    "put off a round while a game to %s with is missing, and say so after 14 days",
    async (side) => {
      await ready(side === "choose" ? { [CHOOSE]: ALIKE } : {});
      // The games the rules list teach whatever their sides, so one of them expires.
      if (side === "teach")
        await sql(
          `UPDATE films SET state = 'expired' WHERE id = ?`,
          films[TEACH[0] ?? ""] ?? "",
        );
      await idle();
      expect(await rows("rounds")).toEqual([]);
      for (const day of [0, 13]) {
        vi.setSystemTime(NOW + day * DAY);
        expect((await learned()).exceptions).toEqual([NO_PUCK]);
      }
      vi.setSystemTime(NOW + 14 * DAY);
      expect((await learned()).exceptions).toEqual([
        { what: "games", part: "numbers", side, needed: 1 },
        NO_PUCK,
      ]);
    },
  );

  it("are not looked at again while a round goes on, and no game is swapped", async () => {
    await ready();
    await turn({ state: "goes on" }, { "state-1": "state one" });
    // An older one, which would come first if the round chose now.
    await read(later, "2026-11-30");
    const { stock } = await examined();
    expect(stock.map(({ game }) => game)).toEqual(EXAM);
    expect(await round()).toMatchObject({ exam: JSON.stringify(EXAM) });
  });

  it("are not swapped for another game's when a film set aside expires", async () => {
    await ready();
    await read(later, "2026-12-08");
    await turn({ state: "goes on" }, { "state-1": "state one" });
    await sql(
      `UPDATE films SET state = 'expired' WHERE id = ?`,
      films[oldest] ?? "",
    );
    expect((await turn({ state: "nothing" })).round).toBe("numbers-2");
    expect(await round()).toMatchObject({ state: "closed", exam: null });
  });

  it("are never taken from what the candidate made", async () => {
    await ready();
    await examined();
    await second(ALIKE);
    await second(ALIKE);
    const { exam } = await turn({ state: "failed", bars: BARS });
    expect(exam?.games.map(({ game }) => game)).toEqual(EXAM);
  });

  it("are read again by the number reader that went live since, before a use is spent", async () => {
    await ready();
    const live = "6".repeat(64);
    await switched(live);
    for (const _ of EXAM)
      expect((await anew())?.weights?.numbers).toMatchObject({ sha256: live });
    expect(await round(1)).toMatchObject({ base: live, exam: null });
    await examined();
    expect(await round(1)).toMatchObject({ exam: JSON.stringify(EXAM) });
  });

  it("are read again by an older network once two newer ones saw a game taken out", async () => {
    await ready();
    const [first, second, third] = ["6", "a", "b"].map((n) => n.repeat(64));
    await switched(first as string);
    await sql(`UPDATE nets SET at = at + 1 WHERE onnx = ?`, first);
    for (const [at, onnx] of [second, third].entries())
      await sql(
        `INSERT INTO nets (part, onnx, onnx_bytes, net, net_bytes, taught, marked, at)
         VALUES ('numbers', ?, 1, 'n', 1, '[]', ?, ?)`,
        onnx,
        NOW,
        NOW + 2 + at,
      );
    await sql(
      `UPDATE live SET onnx = ?, before = ?`,
      third,
      JSON.stringify({ sha256: second, bytes: 1 }),
    );
    expect((await anew())?.weights?.numbers).toMatchObject({
      sha256: first,
      bytes: 1,
      chip: { sha256: "7".repeat(64), bytes: 1 },
    });
    expect(await round(1)).toMatchObject({ base: first, state: "open" });
  });

  it("are read with the version of today before a use is spent", async () => {
    await ready();
    await older(oldest);
    await older(newest);
    await anew();
    await anew();
    expect(await round()).toMatchObject({ state: "open", exam: null });
    await examined();
    expect(await round()).toMatchObject({ exam: JSON.stringify(EXAM) });
  });

  it("close a round unspent when a set-aside game loses them, or cannot be read", async () => {
    await ready();
    await older(oldest);
    await anew(ALIKE);
    await idle();
    const unspent = { state: "closed", exam: null, exam_night: null };
    expect(await round()).toMatchObject(unspent);
    expect((await learned()).exceptions).toEqual([
      { what: "games", part: "numbers", side: "exam", needed: 1 },
      NO_PUCK,
    ]);
    await read(later, "2026-12-08");
    expect((await turn({ state: "goes on" })).round).toBe("numbers-2");
    await sql(
      `UPDATE readings SET read_at = NULL, tries = 3, package = ? WHERE film_id = ?`,
      env.HONE_PACKAGE ?? "",
      films[later] ?? "",
    );
    await idle();
    expect(await round(1)).toMatchObject(unspent);
  });

  it("are looked at again before a use is spent when a release comes during the turn", async () => {
    await ready();
    const program = new Teacher();
    const courier = await taken(program);
    await courier.begin();
    await courier.until(() => !!program.turn);
    await older(newest);
    await program.says(await wants("wants exam", EXAM), laid);
    await courier.until(free);
    expect(await round()).toMatchObject({ state: "open", exam: null, same: 0 });
    await anew();
    await examined();
    expect(await round()).toMatchObject({ exam: JSON.stringify(EXAM) });
  });

  it("wait for a head that cannot be read, and hold up nothing else", async () => {
    await ready();
    await examined();
    const film = await saved(Number(later), "2026-12-08");
    const mend = await headless(oldest);
    // A film is read all the same.
    await anew();
    expect(await rows("readings")).toContainEqual(
      expect.objectContaining({ film_id: film, read_at: NOW }),
    );
    // The round is neither closed nor goes on.
    await idle();
    expect(await round()).toMatchObject({ state: "open", wait: "exam" });
    mend();
    expect(await second()).toMatchObject({ keep: ["record"] });
  });

  it("begin no round and leave no set behind while a head cannot be read", async () => {
    await ready();
    await read(later, "2026-12-08");
    await read(gameOf("exam", "numbers", 1), "2026-12-08");
    await begins({ used: [{ games: EXAM, night: "2026-12-28" }] });
    const before = await rows("rounds");
    const mend = await headless(oldest);
    await idle();
    expect(await rows("rounds")).toEqual(before);
    expect((await learned()).exceptions).toEqual([NO_PUCK]);
    mend();
    const { round: name } = await turn({ state: "goes on" });
    expect(await rows("rounds")).toContainEqual(
      expect.objectContaining({ name, aside: JSON.stringify(EXAM) }),
    );
  });

  it("count as missing when a head cannot be read in five nights in a row", async () => {
    await ready();
    await turn({ state: "goes on" }, { "state-1": "state one" });
    await headless(oldest);
    for (const n of [1, 2, 3, 4]) {
      vi.setSystemTime(NOW + n * DAY);
      // However often it is asked for, a night counts once, and a look by day not at all.
      await idle();
      await idle();
      await learned();
      expect(await round()).toMatchObject({ state: "open" });
    }
    expect((await learned()).exceptions).toEqual([NO_PUCK]);
    // What was counted outlives a new start.
    const mend = await headless(oldest);
    vi.setSystemTime(NOW + 5 * DAY);
    await idle();
    expect(await round()).toMatchObject({ state: "closed", exam: null });
    expect((await learned()).exceptions).toEqual([
      { what: "games", part: "numbers", side: "exam", needed: 1 },
      NO_PUCK,
      { what: "heads", missing: 1 },
    ]);
    mend();
    expect((await learned()).exceptions).toEqual([NO_PUCK]);
    expect((await turn({ state: "goes on" })).round).toBe("numbers-2");
  });

  it("count the nights without a head anew once it was read", async () => {
    await ready();
    await turn({ state: "goes on" }, { "state-1": "state one" });
    for (const from of [1, 5]) {
      const mend = await headless(oldest);
      for (const n of [0, 1, 2, 3]) {
        vi.setSystemTime(NOW + (from + n) * DAY);
        await idle();
      }
      mend();
      await learned();
    }
    expect(await round()).toMatchObject({ state: "open" });
  });

  it("are looked up without gathering the films once for each head", async () => {
    await ready({ [oldest]: ALIKE });
    await restarted();
    let gathered = 0;
    await runInDurableObject(lab(), (store) => {
      const its = store as unknown as { shelf: () => unknown };
      const shelf = its.shelf.bind(store);
      its.shelf = () => {
        gathered += 1;
        return shelf();
      };
    });
    await idle();
    const first = gathered;
    expect(first).toBeGreaterThan(0);
    await idle();
    // Every head is known by now.
    expect(gathered - first).toBe(first);
  });

  it("end the round at once when a game set aside is taken out", async () => {
    await ready();
    await turn({ state: "goes on" }, { "state-1": "state one" });
    await call("remove", { film: films[oldest], reason: "person_asked" });
    expect(await round()).toMatchObject({ state: "withdrawn", exam: null });
  });

  it("end the exam without a pass when a later reading loses them", async () => {
    await ready();
    await examined();
    await older(oldest);
    await anew(ALIKE);
    await idle();
    // Nothing went online or waits for it, and the set stays spent.
    expect(await round()).toMatchObject({
      state: "closed",
      exam: JSON.stringify(EXAM),
    });
    expect(await rows("rounds")).toHaveLength(1);
  });

  it("are nothing to the judge of the puck", async () => {
    await ready(
      Object.fromEntries(
        [...TEACH, CHOOSE, ...EXAM].map((one) => [one, ALIKE]),
      ),
    );
    await read("398917", "2026-12-08", ALIKE);
    const onnx = manifest["puck-judge"].live;
    for (const key of [onnx, `sets/puck/${OPEN}`])
      await env.HONE_WEIGHTS.put(key, "x");
    expect((await begins({ part: "puck", onnx })).status).toBe(200);
    const { part, stock } = await turn({ state: "goes on" });
    expect(part).toBe("puck");
    expect(stock.map(({ game }) => game)).toEqual(EXAM);
  });
});

describe("an exception in a part", () => {
  /** An open round of the puck that comes before those of the numbers, with a row that nobody can read. */
  const torn = async () => {
    const puck = manifest["puck-judge"].live;
    await sql(
      `INSERT INTO nets (part, onnx, onnx_bytes, net, net_bytes, taught, at) VALUES ('puck', ?, 1, 'n', 1, '[]', ?)`,
      puck,
      NOW,
    );
    await env.HONE_WEIGHTS.put(puck, "x");
    await sql(`INSERT INTO sets VALUES ('puck', ?, 1)`, OPEN);
    await env.HONE_WEIGHTS.put(`sets/puck/${OPEN}`, "x");
    await env.HONE_WEIGHTS.put("nets/n", "x");
    await sql(
      `INSERT INTO rounds (name, part, n, state, began, base, base_net, program, judge, package, teach, choose)
       VALUES ('puck-1', 'puck', 1, 'open', 1, ?, 'n', 'program-1', 'j', 'x', '{', '[]')`,
      puck,
    );
  };
  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await ready();
  });

  it("holds up nothing of the other, is named after three nights and ends its round after fourteen", async () => {
    await torn();
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await turn({ state: "nothing" })).part).toBe("numbers");
    // The part, the step and the error's name; never its message.
    const failed = said.mock.calls.filter(
      ([event]) => event === "round_failed",
    );
    expect(failed).not.toEqual([]);
    for (const call of failed)
      expect(call).toEqual([
        "round_failed",
        "puck",
        expect.stringMatching(/^[a-z]+$/),
        "SyntaxError",
      ]);
    for (let n = 1; n < 14; n++) {
      expect((await learned()).exceptions).toEqual(
        n < 3 ? [] : [{ what: "broken", part: "puck", nights: n }],
      );
      vi.setSystemTime(NOW + n * DAY);
      await idle();
      await idle();
    }
    expect(await round()).toMatchObject({ name: "puck-1", state: "open" });
    vi.setSystemTime(NOW + 14 * DAY);
    await idle();
    expect(await round()).toMatchObject({ state: "stopped", word: "nights" });
    expect((await learned()).exceptions).toEqual([
      { what: "failed", part: "puck", bar: "stuck" },
    ]);
  });

  it("is forgotten once it is gone", async () => {
    await torn();
    await turn({ state: "nothing" });
    await sql(`UPDATE rounds SET teach = '[]' WHERE part = 'puck'`);
    vi.setSystemTime(NOW + DAY);
    expect((await turn({ state: "nothing" })).part).toBe("puck");
    expect(await rows("broken")).toEqual([]);
  });

  it("is told no more once it has not come again for two days, and counts from one after that", async () => {
    await torn();
    await turn({ state: "nothing" });
    for (const n of [1, 2]) {
      vi.setSystemTime(NOW + n * DAY);
      await idle();
    }
    const broken = { what: "broken", part: "puck", nights: 3 };
    await sql(
      `UPDATE rounds SET state = 'closed', ended = 1 WHERE part = 'puck'`,
    );
    vi.setSystemTime(NOW + 4 * DAY);
    expect((await learned()).exceptions).toContainEqual(broken);
    vi.setSystemTime(NOW + 5 * DAY);
    expect((await learned()).exceptions).not.toContainEqual(broken);
    await sql(
      `UPDATE rounds SET state = 'open', ended = NULL WHERE part = 'puck'`,
    );
    await idle();
    expect(await rows("broken")).toMatchObject([{ what: "step", days: 1 }]);
  });

  it.each(["told", "beside", "stale"])(
    "ends no round where only %s broke off for fourteen days",
    async (what) => {
      await turn({ state: "goes on" }, { "state-1": "one" });
      await sql(
        `INSERT INTO broken (part, what, day, days) VALUES ('numbers', ?, '2036-01-10', 14)`,
        what,
      );
      vi.setSystemTime(NOW + DAY);
      await turn({ state: "goes on" }, { "state-2": "two" });
      expect(await round()).toMatchObject({ state: "open", word: null });
    },
  );

  it("leaves no turn behind when an answer cannot be taken in", async () => {
    const program = new Teacher();
    const courier = await taken(program);
    await courier.begin();
    await courier.until(() => !!program.turn);
    await sql(`UPDATE rounds SET teach = '{'`);
    await program.says({ state: "goes on" });
    await courier.until(free);
    expect(await round()).toMatchObject({ word: "broken", same: 1, cuts: 1 });
  });

  it("is named at once where nothing else can be told of its part", async () => {
    await passed();
    await sql(`UPDATE rounds SET state = 'failed', counted = '{'`);
    // Those of last week are over, also when it is this step that throws again.
    await sql(
      `INSERT INTO broken (part, what, day, days) VALUES ('numbers', 'told', '2036-01-03', 7)`,
    );
    expect((await learned()).exceptions).toEqual([
      { what: "broken", part: "numbers", nights: 1 },
      NO_PUCK,
    ]);
  });
});

describe("a network that passed", () => {
  it("is online as soon as a release has taken it", async () => {
    await ready();
    await passed();
    await sql(`UPDATE rounds SET onnx = ?`, LIVE);
    await learned();
    expect(await round()).toMatchObject({ state: "live" });
    expect(await networks()).toContain(LIVE);
  });

  it("is lost when a game it was taught on is taken out", async () => {
    await ready();
    await passed();
    const film = films[TEACH[0] as string] as string;
    await call("remove", { film, reason: "person_asked" });
    expect(await round()).toMatchObject({ state: "withdrawn" });
    expect(await networks()).not.toContain(await sha(CANDIDATE));
  });
});
