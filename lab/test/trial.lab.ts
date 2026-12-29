import { runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import type {
  Answer,
  Net,
  Word,
} from "../../src/team/coaching/places/networks";
import openSet from "../../video/open-set.json";
import manifest from "../../video/weights.json";
import { floorOf } from "../src/networks";
import type { TeachOrder } from "../src/orders";
import type { Part } from "../src/rules";
import {
  BARS,
  CANDIDATE,
  DAY,
  free,
  gameOf,
  LIVE,
  NO_PUCK,
  networks,
  passed,
  Reader,
  ready,
  round,
  SIDES,
  sql,
  Teacher,
  turn,
} from "./games";
import {
  bytesOf,
  type Courier,
  call,
  env,
  idle,
  inBucket,
  lab,
  learned,
  NOW,
  rows,
  saved,
  sha,
  taken,
} from "./machine";

const FORM = "a network for Apple's chip";
const formed = async () => ({
  [`${await sha(new TextEncoder().encode(FORM))}.coreml`]: FORM,
});
const night = (n: number) => vi.setSystemTime(NOW + n * DAY);

describe("the form of a network for Apple's chip", () => {
  it("is asked for once the round passed, and kept with it", async () => {
    await ready();
    await passed();
    const order = await turn(
      { state: "passed", bars: { misread: 0.4, tensors: 12 } },
      { ...(await formed()), "package.json": "{}" },
    );
    expect(order).toMatchObject({
      do: "form",
      round: "numbers-1",
      base: { onnx: { sha256: await sha(CANDIDATE) } },
      games: [],
      history: [],
      stock: [],
      lessons: [],
    });
    expect(order).not.toHaveProperty("open");
    const [name = ""] = Object.keys(await formed());
    const form = name.slice(0, 64);
    expect(await networks()).toContain(form);
    expect(await round()).toMatchObject({ form, form_bytes: FORM.length });
    expect((await round()).form_at).not.toBeNull();
    // Where one lies, none is ordered.
    await idle();
    night(1);
    await idle();
  });

  it("is tried once a night, named after three and given up after fourteen", async () => {
    await ready();
    await passed();
    for (let n = 0; n < 14; n++) {
      night(n);
      expect(await round()).toMatchObject({ state: "passed", form_nights: n });
      expect((await learned()).exceptions).toEqual(
        n < 3
          ? [NO_PUCK]
          : [{ what: "form", part: "numbers", nights: n }, NO_PUCK],
      );
      // One that says no and one that breaks count the same.
      await turn(n % 2 ? { state: "failed" } : null);
      await idle();
    }
    night(14);
    await idle();
    expect(await round()).toMatchObject({ state: "failed", word: "form" });
    // Its files go with the next look.
    await idle();
    expect(await networks()).not.toContain(await sha(CANDIDATE));
    expect(await networks()).toContain(LIVE);
  }, 60_000);

  it("is dropped when the turn that brought it did not pass", async () => {
    await ready();
    await passed();
    const before = await networks();
    await turn({ state: "failed" }, await formed());
    expect(await round()).toMatchObject({ state: "passed", form_at: null });
    expect(await networks()).toEqual(before);
    night(1);
    // A file by any other name is no form.
    await turn({ state: "passed" }, { "numbers.coreml": FORM });
    expect(await round()).toMatchObject({ state: "passed", form: null });
    expect(await networks()).toEqual(before);
  });

  it("goes on after a restart in the middle of its turn", async () => {
    await ready();
    await passed();
    const program = new Teacher();
    const courier = await taken(program);
    await courier.begin();
    await courier.until(() => !!program.turn);
    await courier.restart();
    await program.says({ state: "passed" }, await formed());
    const [name] = Object.keys(await formed());
    courier.cutAt = `/made/${name}`;
    await courier.until(free);
    expect((await round()).form_at).not.toBeNull();
    expect(await round()).toMatchObject({ form_nights: 1 });
  });
});

const JUDGE = manifest["puck-judge"].live;
const OTHER = "e".repeat(64);

/** The film program: its head names the networks of its order. */
class Films extends Reader {
  constructor(
    /** Networks and forms it does not take, with its word. */
    readonly refuses: Record<string, string> = {},
    /** What its head says instead. */
    readonly says: object = {},
  ) {
    super();
  }
  override answer(
    one: Parameters<Reader["answer"]>[0],
    body: Uint8Array,
  ): [number, Uint8Array] {
    const given = /^\/weights\/(\w+)$/.exec(one.path)?.[1];
    if (!given) return super.answer(one, body);
    const error = this.refuses[given];
    return error
      ? [400, bytesOf(JSON.stringify({ error }))]
      : [204, new Uint8Array()];
  }
  async read() {
    const { numbers, puck } = this.order?.weights ?? {};
    const nets = {
      numbers: numbers?.sha256,
      "puck-judge": puck?.sha256,
      ...this.says,
    };
    this.files["head.json"] = bytesOf(JSON.stringify({ sides: SIDES, nets }));
    await this.finish();
  }
}
const over = async () =>
  (await free()) &&
  (await rows("readings")).every(({ runner }) => runner === null);
/** One reading, from its order to its end. */
async function reading(program = new Films()) {
  const courier = await taken(program);
  expect(courier.handed).not.toHaveProperty("kind");
  await courier.begin();
  await courier.until(() => !!program.order);
  await program.read();
  await courier.until(over);
  return program.order;
}
const line = (sure: number) => ({
  ran: true,
  complete: true,
  sure_players: sure,
});
const COUNTS = { old: line(60), new: line(64) };
/** The bars of a yes. */
const YES = { better: true };
const counts = (
  verdict: "on" | "passed" | "failed",
  bars: Record<string, boolean> = {},
  of: object = COUNTS,
) => ({ state: "counted", counts: of, verdict, bars });
const compare = (...said: Parameters<typeof counts>) => turn(counts(...said));
/** A game that the live network has read is read by the new one, and compared. */
async function pair(...said: Parameters<typeof counts>) {
  await reading();
  return compare(...said);
}

/** A league game that is saved now. */
async function game(nth: number, part: Part = "numbers", side = "teach") {
  vi.setSystemTime(Date.now() + 1000);
  const film = await saved(Number(gameOf(side, part, nth)), "2026-12-08");
  const team = { skaters: [7, 9], goalies: [1] };
  await sql(
    `INSERT INTO dressed (film_id, numbers) VALUES (?, ?)`,
    film,
    JSON.stringify({ home: team, away: team }),
  );
  return film;
}
const say = (more: Partial<Word> = {}) =>
  (
    exports as unknown as {
      Learning: { networks(said: Word): Promise<Answer> };
    }
  ).Learning.networks({
    v: 1,
    word: "itself",
    failed: [],
    counted: null,
    ...more,
  });
const CUTS = openSet.cuts;
const counted = async (share = 20, cuts = CUTS) => ({
  counted: { sha256: await sha(CANDIDATE), share, cuts },
});
/** A round that passed and has its form, and so many games saved since and read by the live network. `word`: the app asked, and has counted its network. */
async function trial(films = 0, word = true) {
  await ready();
  await passed();
  const [name = ""] = Object.keys(await formed());
  const form = name.slice(0, 64);
  await env.HONE_WEIGHTS.put(form, FORM);
  await sql(
    `UPDATE rounds SET form = ?, form_bytes = ?, form_at = ?, share = ?, count_cuts = ?`,
    form,
    FORM.length,
    NOW,
    word ? 20 : null,
    word ? CUTS : null,
  );
  vi.setSystemTime(NOW + 60_000);
  if (word) await say();
  const saved = [];
  for (let n = 0; n < films; n++) {
    saved.push(await game(n));
    await reading();
  }
  return saved as [string, string, string, string, string];
}
type Inside = {
  rounds: {
    live: {
      write(
        part: Part,
        net: Net,
        floor: string,
        before: Net,
        now: number,
      ): void;
    };
  };
};
/** This part has another network live, as a switch leaves it. */
async function other(part: Part) {
  await runInDurableObject(lab(), (instance) =>
    (instance as unknown as Inside).rounds.live.write(
      part,
      { ...floorOf(part), sha256: OTHER },
      floorOf(part).sha256,
      floorOf(part),
      Date.now(),
    ),
  );
  await sql(
    `INSERT INTO nets (part, onnx, onnx_bytes, net, net_bytes, taught, at) VALUES (?, ?, 1, 'o', 1, '[]', ?)`,
    part,
    OTHER,
    NOW,
  );
}
const live = async (part: Part = "numbers") =>
  (await rows("live")).find((one) => one.part === part)?.onnx;
const files = async (kind: string) =>
  (await rows("files")).filter((one) => one.kind === kind);

describe("the trial of a new network", { timeout: 60_000 }, () => {
  it("reads a game with both networks, and counts them against each other", async () => {
    await trial();
    const film = await game(0);
    const candidate = await sha(CANDIDATE);
    const first = await reading();
    expect(first?.keep).toEqual(["numbers", "puck"]);
    expect(first?.weights).toMatchObject({
      numbers: { sha256: LIVE },
      puck: { sha256: JUDGE },
    });
    const second = await reading();
    expect(second?.keep).toEqual(["record"]);
    expect(second?.weights).toEqual({
      ...first?.weights,
      numbers: {
        sha256: candidate,
        bytes: CANDIDATE.length,
        chip: { sha256: (await round()).form, bytes: FORM.length },
      },
    });
    expect((await files("record")).length).toBe(4);

    const order = await compare("on");
    expect(order).toMatchObject({
      do: "compare",
      round: "numbers-1",
      base: { onnx: { sha256: LIVE } },
      games: [{ side: "teach", from: "league", answers: "own" }],
      beside: {
        stage: "trial",
        readings: { old: { net: LIVE }, new: { net: candidate } },
        earlier: [],
      },
    });
    const { old, new: next } = order.beside?.readings ?? {};
    expect(old?.made).toBe(next?.made);
    expect(old?.minutes).toEqual(expect.any(Number));
    expect(next?.minutes).toEqual(expect.any(Number));
    expect(order.beside?.readings).not.toHaveProperty("floor");
    const names = ["head.json", "numbers.json", "record.tar", "solver.json"];
    const of = (list?: { name: string }[]) =>
      list?.map(({ name }) => name).sort();
    expect(of(order.games[0]?.files)).toEqual(names);
    expect(of(order.games[0]?.again)).toEqual(names);

    expect(await round()).toMatchObject({ state: "trial", yes_at: null });
    expect(await rows("beside")).toMatchObject([
      { round: "numbers-1", film, role: "old", net: LIVE },
      { round: "numbers-1", film, role: "new", net: candidate },
    ]);
    expect(JSON.parse(`${(await rows("beside"))[1]?.counts}`)).toEqual(
      COUNTS.new,
    );
    // The live one's reading stays, and no game is counted twice.
    expect(await files("record")).toEqual([]);
    await idle();
    expect((await inBucket(film)).length).toBe(
      (await rows("files")).filter((one) => one.film_id === film).length,
    );
  });

  it.each([2, 3, 5])("goes live with a yes after %i games", async (last) => {
    await trial(last + 1);
    for (let n = 1; n < last; n++) {
      const order = await pair("on");
      expect(order.beside?.earlier).toEqual(Array(n - 1).fill(COUNTS));
      expect(await live()).toBeUndefined();
    }
    await pair("passed", YES);
    expect(await round()).toMatchObject({ state: "watch" });
    expect(await live()).toBe(await sha(CANDIDATE));
    expect(await files("record")).toEqual([]);
    const [now] = (await say()).networks;
    expect(now?.net).toEqual({
      sha256: await sha(CANDIDATE),
      bytes: CANDIDATE.length,
      form: { sha256: (await round()).form, bytes: FORM.length },
    });
  });

  it("ends with a no, and the bar's name", async () => {
    await trial(2);
    await pair("on");
    await pair("failed", { better: true, "off the roster by far": false });
    expect(await round()).toMatchObject({
      state: "failed",
      word: "off the roster by far",
    });
    expect((await learned()).exceptions).toContainEqual({
      what: "failed",
      part: "numbers",
      bar: "offRoster",
    });
    await idle();
    expect(await networks()).not.toContain(await sha(CANDIDATE));
    expect(await networks()).not.toContain((await round()).form);
    expect(await live()).toBeUndefined();
  });

  it("takes no verdict it cannot read", async () => {
    await trial(2);
    await reading();
    // No answer, a no without its bar, and one without the counts of the new network.
    await turn({ state: "unfit" });
    expect(await rows("beside")).toMatchObject([{ counts: null }]);
    await turn(counts("failed", { better: true }));
    expect(await round()).toMatchObject({ state: "trial" });
    // That was enough for one night.
    await idle();
    night(1);
    await compare("on");
    expect((await rows("beside")).length).toBe(2);
    await reading();
    await turn(counts("passed", YES, { old: line(60) }));
    expect(await round()).toMatchObject({ yes_at: null });
    expect(await live()).toBeUndefined();
    await compare("on");
    expect((await rows("beside")).length).toBe(4);
  });

  it("stops when its comparison breaks three times in a row, whatever the word", async () => {
    await trial(1);
    await reading();
    await turn(null);
    await turn({ state: "unfit" });
    await idle();
    expect(await round()).toMatchObject({ state: "trial", same: 2 });
    night(1);
    await turn(null);
    expect(await round()).toMatchObject({ state: "stopped" });
    await idle();
    expect(await networks()).not.toContain(await sha(CANDIDATE));
  });

  it.each([
    ["with a bar that does not hold", 2, { better: true, longer: false }],
    ["without any bar", 2, {}],
    ["after a single game", 1, YES],
  ])("takes no yes %s", async (_, games, bars) => {
    await trial(games);
    if (games === 2) await pair("on");
    await pair("passed", bars);
    expect(await round()).toMatchObject({ state: "trial", yes_at: null });
    expect(await live()).toBeUndefined();
    expect((await rows("beside")).filter((one) => !one.counts).length).toBe(1);
    // It is asked again, and what it says then counts.
    await compare("on");
    expect((await rows("beside")).length).toBe(2 * games);
  });

  it("does not count a game that shows nothing towards a yes", async () => {
    await trial(2);
    await pair("on", {}, { old: { ran: false }, new: line(64) });
    await pair("passed", YES);
    expect(await round()).toMatchObject({ state: "trial", yes_at: null });
  });

  it("names nights without a step after three, and stops after fourteen in a row", async () => {
    await trial(1);
    // The film program never finds room for the new network.
    const full = () =>
      reading(new Films({ [candidate]: "disk" }, { numbers: LIVE }));
    const candidate = await sha(CANDIDATE);
    for (let n = 0; n < 14; n++) {
      night(n);
      expect(await round()).toMatchObject({ still: n });
      expect((await learned()).exceptions).toEqual(
        n < 3
          ? [NO_PUCK]
          : [{ what: "trial", part: "numbers", nights: n }, NO_PUCK],
      );
      await full();
      await full();
      await idle();
    }
    night(14);
    await idle();
    expect(await round()).toMatchObject({ state: "stopped", word: "nights" });
    await idle();
    expect(await networks()).not.toContain(candidate);
  });

  it("begins to count its nights anew with every step", async () => {
    await trial(1);
    const candidate = await sha(CANDIDATE);
    await reading(new Films({ [candidate]: "disk" }, { numbers: LIVE }));
    night(1);
    await reading(new Films({ [candidate]: "disk" }, { numbers: LIVE }));
    expect(await round()).toMatchObject({ still: 2 });
    await reading();
    expect(await round()).toMatchObject({ still: 0 });
  });

  it("does not count a reading whose form did not arrive", async () => {
    await trial(1);
    const form = `${(await round()).form}`;
    await reading(new Films({ [form]: "disk" }));
    expect(await rows("beside")).toMatchObject([{ minutes: null }]);
    expect(await files("record")).toEqual([]);
    // The form is not at fault, so it stays.
    expect(await round()).toMatchObject({ state: "trial", form, cuts: 1 });
    await reading();
    await compare("on");
    expect((await rows("beside")).length).toBe(2);
  });

  it("takes only games of others that were saved after it began, and no exam", async () => {
    await ready();
    const early = await game(5);
    await passed();
    await sql(
      `UPDATE rounds SET form = ?, form_bytes = 1, form_at = 1, began = ?`,
      OTHER,
      NOW + 30_000,
    );
    vi.setSystemTime(NOW + 60_000);
    await game(0, "numbers", "exam");
    const own = await game(1);
    await sql(
      `UPDATE films SET basis = 'team', server = '1' WHERE id = ?`,
      own,
    );
    const bare = await game(2);
    await sql(`DELETE FROM dressed WHERE film_id = ?`, bare);
    for (let n = 0; n < 4; n++)
      expect((await reading())?.keep).toEqual(["numbers", "puck"]);
    await idle();
    expect(await round()).toMatchObject({ state: "trial" });
    expect(await rows("beside")).toEqual([]);
    expect(early).not.toBe(own);
  });

  it("reads again what was lost, or what the network did not arrive for", async () => {
    await trial(1);
    const candidate = await sha(CANDIDATE);
    const lost = await taken(new Films());
    await lost.begin();
    await lost.end("busy");
    await lost.until(over);
    expect(await rows("beside")).toMatchObject([{ minutes: null }]);
    // A poor line: the image's own network ran.
    const poor = await reading(new Films({}, { numbers: LIVE }));
    expect(poor?.weights).toMatchObject({ numbers: { sha256: candidate } });
    expect(await files("record")).toEqual([]);
    expect(await round()).toMatchObject({ state: "trial", cuts: 1 });
    const again = await reading();
    expect(again?.weights).toMatchObject({ numbers: { sha256: candidate } });
    await compare("on");
    expect((await rows("beside")).length).toBe(2);
  });

  it("holds a network that failed in its reading against the network", async () => {
    await trial(1);
    const program = new Films({}, { numbers: "failed" });
    delete program.files["numbers.json"];
    await reading(program);
    const order = await compare("failed", { ran: false });
    expect(order.games[0]?.again?.map(({ name }) => name)).not.toContain(
      "numbers.json",
    );
    expect(await round()).toMatchObject({ state: "failed", word: "ran" });
  });

  it("goes back for another form when the film program refuses its form", async () => {
    await trial(2);
    await pair("on");
    const form = `${(await round()).form}`;
    await reading(new Films({ [form]: "form" }));
    expect(await round()).toMatchObject({ state: "passed", form_at: null });
    // Not in this night.
    await idle();
    expect(await networks()).not.toContain(form);
    vi.setSystemTime(NOW + DAY);
    const next = "another form";
    const order = await turn(
      { state: "passed" },
      { [`${await sha(bytesOf(next))}.coreml`]: next },
    );
    expect(order.do).toBe("form");
    // The game that was counted stays so.
    expect((await reading())?.keep).toEqual(["record"]);
    expect((await compare("on")).beside?.earlier).toEqual([COUNTS]);
  });

  it("reads the missing half again when the version of the record changes", async () => {
    await trial(1);
    await reading();
    // The one beside is older.
    await sql(`UPDATE beside SET made = 'older'`);
    expect((await reading())?.keep).toEqual(["record"]);
    // The live one's is: with it goes all that was made beside it.
    await sql(`UPDATE readings SET made = 'older' WHERE judge IS NOT NULL`);
    expect((await reading())?.keep).toEqual(["numbers", "puck"]);
    expect((await reading())?.keep).toEqual(["record"]);
    await compare("on");
    expect((await rows("beside")).length).toBe(2);
  });

  it("loses the rows of a film that is taken out, and takes the next game", async () => {
    const [first, second] = await trial(2);
    await pair("on");
    await reading();
    await call("remove", { film: first, reason: "person_asked" });
    expect((await rows("beside")).every(({ film }) => film === second)).toBe(
      true,
    );
    const third = await game(2);
    await reading();
    expect((await compare("on")).beside?.earlier).toEqual([]);
    // The one that is being compared goes too, and its answer counts for nothing.
    await reading();
    const program = new Teacher();
    const courier = await taken(program);
    await courier.begin();
    await courier.until(() => !!program.turn);
    await call("remove", { film: third, reason: "person_asked" });
    await program.says(counts("passed", YES));
    await courier.until(free);
    expect(await round()).toMatchObject({ state: "trial", yes_at: null });
    expect((await rows("beside")).map(({ film }) => film)).toEqual([
      second,
      second,
    ]);
  });

  it("takes back a yes when a film it was counted on is taken out before the switch", async () => {
    const [first] = await trial(2, false);
    await pair("on");
    await pair("passed", YES);
    expect((await round()).yes_at).not.toBeNull();
    await call("remove", { film: first, reason: "person_asked" });
    await say(await counted());
    expect(await round()).toMatchObject({ state: "trial", yes_at: null });
    expect(await live()).toBeUndefined();
  });

  it("gives no yes on a game that is taken out while the next one is compared", async () => {
    const [first, second] = await trial(2);
    await pair("on");
    await reading();
    const program = new Teacher();
    const courier = await taken(program);
    await courier.begin();
    await courier.until(() => !!program.turn);
    expect(program.turn?.beside?.earlier).toEqual([COUNTS]);
    await call("remove", { film: first, reason: "person_asked" });
    // A second one keeps the number of games, but not the ones it was told of.
    await sql(
      `INSERT INTO beside (round, film, role, net, made, counts) VALUES ('numbers-1', 'x', 'old', 'o', 'm', '{"ran":true}')`,
    );
    await program.says(counts("passed", YES));
    await courier.until(free);
    expect(await round()).toMatchObject({ state: "trial", yes_at: null });
    expect(await live()).toBeUndefined();
    await sql(`DELETE FROM beside WHERE film = 'x'`);
    // What was read of the other one is still there, and is compared by itself.
    expect((await compare("on")).beside?.earlier).toEqual([]);
    expect((await rows("beside")).map(({ film }) => film)).toEqual([
      second,
      second,
    ]);
  });

  it("waits with its yes for what is missing, and then goes live by itself", async () => {
    await trial(2, false);
    await pair("on");
    await pair("passed", YES);
    expect(await round()).toMatchObject({ state: "trial" });
    // The app has not asked, then nobody has counted it.
    await idle();
    await say();
    expect(await round()).toMatchObject({ state: "trial" });
    await say(await counted());
    expect(await round()).toMatchObject({ state: "watch" });
    expect(await live()).toBe(await sha(CANDIDATE));
  });

  it("asks for its count with its yes and not before, until it has it", async () => {
    await trial(2, false);
    const own = { sha256: await sha(CANDIDATE), bytes: CANDIDATE.length };
    expect((await say()).count).toBeNull();
    await pair("on");
    expect((await say()).count).toBeNull();
    await pair("passed", YES);
    expect((await say()).count).toEqual(own);
    // Nobody answers for a month, and the store starts again: it still waits, and still asks.
    night(30);
    await idle();
    await runInDurableObject(lab(), (_, state) => state.abort()).catch(
      () => {},
    );
    expect((await say()).count).toEqual(own);
    // Of another network, of another set, and of none.
    const { counted: right } = await counted();
    for (const wrong of [
      { ...right, sha256: OTHER },
      { ...right, cuts: CUTS - 1 },
      { ...right, cuts: 0 },
    ])
      expect((await say({ counted: wrong })).count).toEqual(own);
    expect(await round()).toMatchObject({ state: "trial", share: null });
    const answer = await say({ counted: right });
    expect(answer.count).toBeNull();
    expect(answer.networks[0]).toMatchObject({ net: own, settled: false });
    // It is repeated until another one is asked for, and changes nothing any more.
    await say(await counted(1));
    expect(await round()).toMatchObject({ state: "watch", share: 20 });
  });

  it("asks anew when a release brings another open test set", async () => {
    await trial(2, false);
    await pair("on");
    await pair("passed", YES);
    // Counted by the release before.
    await sql(`UPDATE rounds SET share = 20, count_cuts = ?`, CUTS - 1);
    expect((await say()).count).toEqual({
      sha256: await sha(CANDIDATE),
      bytes: CANDIDATE.length,
    });
    expect(await round()).toMatchObject({ state: "trial" });
    await say(await counted());
    expect(await round()).toMatchObject({ state: "watch" });
  });

  it("ends with a count that is too low, and is not brought back by a better one", async () => {
    await trial(2, false);
    await pair("on");
    await pair("passed", YES);
    expect((await say(await counted(16.7))).count).toBeNull();
    expect(await round()).toMatchObject({ state: "failed", word: "open" });
    expect((await learned()).exceptions).toContainEqual({
      what: "failed",
      part: "numbers",
      bar: "open",
    });
    await say(await counted());
    expect(await round()).toMatchObject({ state: "failed", share: 16.7 });
    expect(await live()).toBeUndefined();
    await idle();
    expect(await networks()).not.toContain(await sha(CANDIDATE));
  });

  it("is counted enough at the lowest share itself", async () => {
    await trial(2, false);
    await pair("on");
    await pair("passed", YES);
    await say(await counted(openSet.least));
    expect(await round()).toMatchObject({ state: "watch" });
  });

  it("does not go live without its form, and has it made anew", async () => {
    await trial(2, false);
    await pair("on");
    await pair("passed", YES);
    await sql(
      `UPDATE rounds SET form = NULL, form_bytes = NULL, form_at = NULL`,
    );
    await say(await counted());
    expect(await round()).toMatchObject({ state: "trial" });
    expect(await live()).toBeUndefined();
    const order = await turn({ state: "passed" }, await formed());
    expect(order.do).toBe("form");
    await idle();
    await say(await counted());
    expect(await round()).toMatchObject({ state: "watch" });
  });

  it("gives no network a second trial", async () => {
    await trial(1);
    await pair("failed", { better: false });
    await sql(
      `INSERT INTO nets SELECT part, onnx, onnx_bytes, net, net_bytes, teach, NULL, ended FROM rounds`,
    );
    const table = (await rows("rounds"))[0] ?? {};
    const again = {
      ...table,
      name: "numbers-2",
      n: 2,
      state: "passed",
      word: null,
      counted: JSON.stringify({ bars: BARS }),
    };
    await sql(
      `INSERT INTO rounds (${Object.keys(again).join()}) VALUES (${Object.keys(again).map(() => "?")})`,
      ...Object.values(again),
    );
    await game(1);
    await reading();
    await idle();
    expect(await round(1)).toMatchObject({ state: "failed", word: "trial" });
  });

  it("ends when only released networks may be live, in the middle of a comparison", async () => {
    await trial(1);
    await reading();
    const program = new Teacher();
    const courier = await taken(program);
    await courier.begin();
    await courier.until(() => !!program.turn);
    await say({ word: "released" });
    expect(await round()).toMatchObject({ state: "closed" });
    // An answer to an order that was withdrawn.
    await program.says(counts("passed", YES));
    await courier.until(free);
    await say(await counted());
    expect(await round()).toMatchObject({ state: "closed", yes_at: null });
    expect(await live()).toBeUndefined();
    // Teaching goes on with the next round.
    expect((await taken(new Teacher())).handed).toMatchObject({
      kind: "teach",
    });
    expect(await round(1)).toMatchObject({ state: "open" });
    expect(await networks()).not.toContain(await sha(CANDIDATE));
    expect(await files("record")).toEqual([]);
  });

  it("does not begin while only released networks may be live", async () => {
    await trial(1);
    await say({ word: "released" });
    await idle();
    expect(await round()).toMatchObject({ state: "passed" });
    await say();
    expect((await reading())?.keep).toEqual(["record"]);
  });

  it("ends when a release names another floor", async () => {
    await trial(1);
    await reading();
    await sql(`UPDATE rounds SET floor = ?`, OTHER);
    await idle();
    expect(await round()).toMatchObject({ state: "closed" });
    expect(await rows("beside")).toEqual([]);
  });

  it("keeps its counted games when the other part switches, and reads half a game again", async () => {
    await trial(2);
    await pair("on");
    await reading();
    await other("puck");
    const first = await reading();
    expect(first?.keep).toEqual(["numbers", "puck"]);
    expect(first?.weights).toMatchObject({ puck: { sha256: OTHER } });
    const second = await reading();
    expect(second?.keep).toEqual(["record"]);
    expect(second?.weights).toMatchObject({ puck: { sha256: OTHER } });
    expect((await compare("on")).beside?.earlier).toEqual([COUNTS]);
  });

  it("is also held against the floor when that is not live", async () => {
    await trial();
    await other("numbers");
    await sql(`UPDATE rounds SET base = ?`, OTHER);
    await game(0);
    expect((await reading())?.weights).toMatchObject({
      numbers: { sha256: OTHER },
    });
    await reading();
    const third = await reading();
    expect(third?.keep).toEqual(["record"]);
    expect(third?.weights).toMatchObject({ numbers: { sha256: LIVE } });
    const three = { ...COUNTS, floor: line(58) };
    // Without the floor's line it is not counted.
    await compare("on");
    expect((await rows("beside")).map(({ counts }) => counts)).toEqual([
      null,
      null,
    ]);
    const order = await compare("on", {}, three);
    expect(order.beside?.readings).toMatchObject({
      old: { net: OTHER },
      floor: { net: LIVE },
    });
    expect(order.games[0]?.floor?.length).toBe(4);
    expect((await rows("beside")).map(({ role }) => role).sort()).toEqual([
      "floor",
      "new",
      "old",
    ]);
  });

  it("holds the puck's judge against the live one on the same looks", async () => {
    await trial(0);
    const [net, form] = [await sha(CANDIDATE), null];
    await sql(
      `UPDATE rounds SET name = 'puck-1', part = 'puck', aside = NULL, base = ?, floor = ?, form = ?, form_bytes = ?, form_at = ?`,
      JUDGE,
      JUDGE,
      form,
      form,
      form,
    );
    await sql(`UPDATE nets SET part = 'puck' WHERE onnx = ?`, net);
    await sql(
      `INSERT INTO nets (part, onnx, onnx_bytes, net, net_bytes, taught, at) VALUES ('puck', ?, 1, 'p', 1, '[]', 0)`,
      JUDGE,
    );
    await env.HONE_WEIGHTS.put(JUDGE, "x");
    const film = await game(0, "puck");
    await reading();
    const second = await reading();
    expect(second?.weights).toMatchObject({
      numbers: { sha256: LIVE },
      puck: { sha256: net },
    });
    expect((await files("record")).map(({ name }) => name)).toEqual([
      "head.json",
    ]);
    const order: TeachOrder = await compare("on");
    expect(order.beside?.readings.new?.onnx).toMatchObject({ sha256: net });
    expect(await rows("beside")).toMatchObject([{ film }, { film }]);
    await game(1, "puck");
    await reading();
    await reading();
    await compare("passed", YES);
    // It needs neither a form nor a count.
    expect(await round()).toMatchObject({ part: "puck", state: "watch" });
    expect(await live("puck")).toBe(net);
  });

  it("names its shortage of games when it has lasted fourteen days", async () => {
    await trial();
    const day = (n: number) => vi.setSystemTime(NOW + n * DAY);
    const lack = (needed: number) => ({
      what: "games",
      part: "numbers",
      side: "trial",
      needed,
    });
    await idle();
    for (const n of [1, 7, 13]) {
      day(n);
      await idle();
      expect((await learned()).exceptions).toEqual([NO_PUCK]);
    }
    day(15);
    await idle();
    expect((await learned()).exceptions).toEqual([lack(5), NO_PUCK]);
    await game(0);
    expect((await learned()).exceptions).toEqual([lack(4), NO_PUCK]);
  });

  it("goes on after a restart between every two steps", async () => {
    await trial();
    const broken = async (
      program: Films | Teacher,
      last: string,
      answer: () => Promise<unknown>,
    ) => {
      const courier: Courier = await taken(program);
      await courier.restart();
      await courier.begin();
      await courier.restart();
      await courier.until(() => !!program.order);
      await courier.restart();
      await answer();
      courier.cutAt = last;
      await courier.until(over);
      await courier.restart();
    };
    const read = (last: string) => {
      const program = new Films();
      return broken(program, `/made/${last}`, () => program.read());
    };
    for (const [n, verdict] of (["on", "passed"] as const).entries()) {
      await game(n);
      await read("numbers.json");
      expect(await round()).toMatchObject({ cuts: 0 });
      await read("record.tar");
      const program = new Teacher();
      await broken(program, "/status", () =>
        program.says(counts(verdict, YES)),
      );
    }
    expect((await rows("beside")).length).toBe(4);
    expect(await round()).toMatchObject({ state: "watch", same: 0 });
    expect(await live()).toBe(await sha(CANDIDATE));
    expect(await files("record")).toEqual([]);
  });
});
