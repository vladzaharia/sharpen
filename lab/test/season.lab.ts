import { runInDurableObject } from "cloudflare:test";
import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { Answer } from "../../src/team/coaching/places/networks";
import openSet from "../../video/open-set.json";
import teaching from "../../video/teach/rules.json";
import { floorOf } from "../src/networks";
import type { LessonsOrder, Said, TeachOrder } from "../src/orders";
import { nextSet, type Rounds } from "../src/rounds";
import { PARTS, type Part, sidesOf } from "../src/rules";
import type { End, Job } from "../src/runner";
import { DAY, SIDES } from "./games";
import { call, env, HOUR, lab, NOW, PACKAGE } from "./machine";

// Many nights in a row: games arrive, are read, taught on, tried and watched, while turns are cut off, the store starts
// again and games are taken out. Whatever happens, no part stands still without being named.

const minute = HOUR / 60;
const KEPT = [
  "numbers.json",
  "crops.jsonl",
  "solver.json",
  "record.tar",
  "periods.json",
  "numbers-0.tar",
  "puck.npz",
];
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const uuid = (text: string) =>
  hash(text).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*/, "$1-$2-$3-$4-$5");
/** The same numbers for the same seed. */
function dice(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

type Row = Record<string, SqlStorageValue>;
type RoundRow = {
  name: string;
  part: Part;
  state: string;
  wait: string | null;
  word: string | null;
  taught_on: string | null;
  exam: string | null;
  still: number;
  share: number | null;
  began: number;
  onnx_at: number | null;
  yes_at: number | null;
  live_at: number | null;
};
const isUnderway = ({ state }: RoundRow) =>
  ["open", "passed", "trial", "watch"].includes(state);
type Inside<Stub> =
  Stub extends DurableObjectStub<infer Object> ? Object : never;
/** The store from within. */
type Store = Pick<
  Inside<ReturnType<typeof lab>>,
  "alarm" | "keep" | "kept" | "learned" | "networks" | "over" | "work"
> & {
  rounds: Pick<Rounds, "live" | "turn">;
  runnerOf: (runner: string) => {
    start(job: Job): Promise<void>;
    stop(): Promise<boolean>;
  };
  withdraw(film: object, reason: string): Promise<void>;
};
type Options = {
  nights: number;
  /** Turns end without an answer, the store starts again, and games are taken out. */
  rough?: boolean;
  /** Every turn of teaching or second reading of these nights is cut off. */
  cut?: { what: "round" | "record"; from: number };
  /** After the third switch of the number reader, a game goes that only the second was taught. */
  goes?: boolean;
};

class Season {
  private readonly dice: () => number;
  private readonly jobs = new Map<string, Job>();
  private readonly stood = new Map<Part, { of: string; since: number }>();
  private readonly switched = new Map<Part, number>();
  private live: Partial<Record<Part, string>> = {};
  private count: Answer["count"] | undefined;
  private games = 410_000;
  private now = NOW;
  private night = 0;
  /** When the game was taken out that only the second network was taught. */
  gone: number | null = null;
  rounds: RoundRow[] = [];
  /** Nights without a step, until the store named them. */
  named: number[] = [];
  constructor(
    seed: number,
    private readonly options: Options,
  ) {
    this.dice = dice(seed);
  }
  private chance = (of: number) => this.dice() < of;
  private isRough = (of: number) => !!this.options.rough && this.chance(of);
  private pick = <T>(of: T[]) => of[Math.floor(this.dice() * of.length)] as T;
  private pass(minutes: number) {
    this.now += minutes * minute;
    vi.setSystemTime(this.now);
  }

  /** One call of the store, after which everything must still be right. */
  private async on<T>(
    run: (
      store: Store,
      sql: (query: string, ...values: unknown[]) => Row[],
    ) => T | Promise<T>,
  ): Promise<T> {
    if (this.isRough(0.03))
      await runInDurableObject(lab(), (_, state) => {
        state.abort("A restart");
      }).catch(() => {});
    return runInDurableObject(lab(), async (one, state) => {
      const store = one as unknown as Store;
      store.runnerOf = (runner) => ({
        start: async (job) => {
          this.jobs.set(runner, job);
        },
        stop: async () => false,
      });
      const sql = (query: string, ...values: unknown[]) =>
        state.storage.sql.exec(query, ...values).toArray() as Row[];
      const got = await run(store, sql);
      await this.look(store, sql);
      return got;
    });
  }
  private async look(store: Store, sql: (query: string) => Row[]) {
    expect(sql("SELECT * FROM broken")).toEqual([]);
    this.rounds = sql("SELECT * FROM rounds") as unknown as RoundRow[];
    const underway = this.rounds.filter(isUnderway);
    expect(new Set(underway.map(({ part }) => part)).size).toBe(
      underway.length,
    );
    expect(
      underway.filter(({ state }) => state === "watch").length,
    ).toBeLessThan(2);
    for (const { still } of underway) expect(still).toBeLessThanOrEqual(14);
    for (const part of PARTS) {
      const { net, before } = store.rounds.live.of(part);
      const was = this.live[part] ?? net.sha256;
      this.live[part] = net.sha256;
      if (was === net.sha256) continue;
      const round = underway.find((one) => one.part === part);
      const last = this.switched.get(part) ?? 0;
      this.switched.set(part, this.now);
      for (const one of [net, before])
        expect(one && (await env.HONE_WEIGHTS.head(one.sha256))).toBeTruthy();
      // A way back may come at any time, and the next switch waits after it as after another.
      if (round?.state !== "watch") continue;
      expect(round.yes_at).not.toBeNull();
      expect(this.now - last).toBeGreaterThanOrEqual(14 * DAY);
      if (part === "numbers")
        expect(round.share).toBeGreaterThanOrEqual(openSet.least);
    }
  }

  private async arrives(side?: string, part: Part = "numbers") {
    let game: string;
    let sides: ReturnType<typeof sidesOf>;
    do {
      game = String(this.games++);
      sides = sidesOf(game, "2035-12-01");
    } while (!sides || (side && sides[part] !== side));
    const { numbers, puck } = sides;
    const [film, file] = [uuid(`film ${game}`), uuid(`file ${game}`)];
    const day = new Date(this.now - DAY).toISOString().slice(0, 10);
    const team = { skaters: [7, 9], goalies: [1] };
    await env.FILMS.put(`${film}/${file}`, "x");
    await this.on((_, sql) => {
      sql(
        `INSERT INTO films (id, game, league, division, season, sheet, starts_at, ends_at, home_id, home, away_id, away, purpose, asked_at, basis, adult, state, saved_at, expires_at)
         VALUES (?1, ?2, 'k', '10A', '1', 1, ?3, ?4, 11, ?2, 12, ?2, ?5, ?6, 'allow-list', 1, 'saved', ?6, ?7)`,
        film,
        `kraken-g-${game}`,
        `${day}T20:00:00`,
        `${day}T21:15:00`,
        numbers === "exam" || puck === "exam" ? "test" : "training",
        this.now,
        this.now + 729 * DAY,
      );
      sql(
        `INSERT INTO files (id, film_id, kind, place, bytes, sha256, stored_at, piece_at, piece_offset, piece_length) VALUES (?, ?, 'film', 'bucket', 1, ?, ?, 0, 0, 4500)`,
        file,
        film,
        hash(file),
        this.now,
      );
      sql(`INSERT INTO sides VALUES (?, ?, ?)`, film, numbers, puck);
      sql(
        `INSERT INTO dressed (film_id, numbers) VALUES (?, ?)`,
        film,
        JSON.stringify({ home: team, away: team }),
      );
    });
  }
  private async takeOut(game: string) {
    await this.on(async (store, sql) => {
      const [film] = sql(
        `SELECT * FROM films WHERE state = 'saved' AND game = ?`,
        `kraken-g-${game}`,
      );
      if (film) await store.withdraw(film, "asked");
    });
  }

  private lay(runner: string, files: [name: string, text: string][]) {
    return this.on(async (store) => {
      for (const [name, text] of files) {
        const isNet = /\.(onnx|safetensors|coreml)$/.test(name);
        const place = store.keep(runner, {
          name,
          bytes: 1,
          sha256: isNet ? text : hash(`${runner} ${name}`),
        });
        if (!place || typeof place === "string") continue;
        const { stored, ...spot } = place;
        const bucket = spot.net ? env.HONE_WEIGHTS : env.FILMS;
        if (!stored) await bucket.put(spot.key, text);
        store.kept(runner, spot);
      }
    });
  }
  private async over(runner: string, end: End) {
    await this.on((store) => store.over(runner, end));
    // What is told twice counts once.
    if (this.isRough(0.05)) await this.on((store) => store.over(runner, end));
  }
  private trouble(kind: string): End | null {
    const { cut } = this.options;
    if (cut?.what === kind && this.night >= cut.from)
      return { end: "cut", why: "whole_disk" };
    if (!this.isRough(0.12)) return null;
    const why = this.pick(["busy", "night", "silent", "whole_disk", "program"]);
    return { end: why === "program" ? "failed" : "cut", why };
  }
  private async act(runner: string) {
    const job = this.jobs.get(runner);
    if (!job) throw new Error("It has no order");
    const turn = await this.on(({ rounds }) => rounds.turn(runner));
    const kind = job.kind === "film" ? (turn?.kind ?? "film") : job.order.do;
    this.pass(job.kind === "film" ? 50 : 20);
    const trouble = this.trouble(kind);
    if (trouble) return this.over(runner, trouble);
    if (job.kind === "film") return this.read(runner, job.order);
    for (const { net, key } of job.gifts)
      expect(
        await (net ? env.HONE_WEIGHTS : env.FILMS).head(key),
      ).not.toBeNull();
    await this.over(runner, {
      end: "done",
      said: await this.answers(runner, job.order),
    });
  }
  private async read(runner: string, { weights }: LessonsOrder) {
    const { numbers, puck } = weights ?? {};
    const nets: Record<string, boolean> = {};
    for (const one of [numbers, numbers?.chip, puck])
      if (one) nets[one.sha256] = true;
    const head = {
      sides: SIDES,
      nets: { numbers: numbers?.sha256, "puck-judge": puck?.sha256 },
      forms: { numbers: true },
    };
    await this.lay(runner, [
      ...KEPT.map((name): [string, string] => [name, "x"]),
      ["head.json", JSON.stringify(head)],
    ]);
    await this.over(runner, { end: "done", nets });
  }
  /** The teaching program, as far as the store looks at it. */
  private async answers(runner: string, order: TeachOrder): Promise<Said> {
    const { round, part, games, exam, history } = order;
    const candidate = hash(round);
    if (order.do === "form") {
      await this.lay(runner, [
        [`${hash(`form ${round}`)}.coreml`, hash(`form ${round}`)],
      ]);
      return { state: "passed", bars: { misread: 0.1 } };
    }
    if (order.do === "compare") return this.compares(order);
    if (!order.state) {
      await this.lay(runner, [["state-1", "x"]]);
      return { state: "goes on" };
    }
    for (const { game, played } of games)
      expect(sidesOf(game, played)?.[part]).not.toBe("exam");
    await this.lay(runner, [
      ...games.map(({ game }): [string, string] => [`lesson-${game}.tar`, "x"]),
      [`${part}.onnx`, candidate],
      [`${part}.safetensors`, hash(`net ${round}`)],
    ]);
    if (exam)
      return {
        state: "passed",
        bars: { sure: true },
        taught_on: games.flatMap(({ game, side }) =>
          side === "teach" ? [game] : [],
        ),
      };
    const again = games.filter(({ side }) => side === "choose");
    if (part === "numbers" && again.some((one) => !one.again?.length))
      return {
        state: "wants reading",
        wants: { games: again.map(({ game }) => game), candidate },
      };
    const exams = history.filter((one) => one.part === part && one.exam);
    const set = nextSet(
      exams.map((one) => one.exam ?? []),
      order.stock.map(({ game }) => game),
    );
    return set && !exams.some(({ night }) => night === order.night)
      ? { state: "wants exam", wants: { games: set, candidate } }
      : { state: "waits" };
  }
  /** Of two networks one is good. Another is found out by its trial or by its watch. */
  private compares({ round, beside }: TeachOrder): Said {
    if (!beside) throw new Error("It has nothing to compare");
    const n = beside.earlier.length + 1;
    const luck = this.options.rough
      ? dice(Number.parseInt(hash(round), 16))()
      : 0;
    const isBad = luck > (beside.stage === "trial" ? 0.7 : 0.5);
    const counts = Object.fromEntries(
      Object.keys(beside.readings).map((role) => [
        role,
        { complete: true, ran: true, seen: 60, sure_players: 60 },
      ]),
    );
    const on = { state: "counted", counts, verdict: "on", bars: {} } as const;
    if (beside.stage === "trial") {
      if (n < 2) return on;
      return {
        ...on,
        verdict: isBad ? "failed" : "passed",
        bars: { better: !isBad },
      };
    }
    if (isBad && n >= 2)
      return { ...on, verdict: "back", bars: { lower: false } };
    if (n < teaching.beside.films) return on;
    return { ...on, verdict: "held", bars: { lower: true } };
  }

  /** The app says what it is by, counts a number reader when it is asked, and hears what goes on. */
  private async app() {
    const { count } = this;
    const { count: next } = await this.on((store) =>
      store.networks({
        v: 1,
        word: "itself",
        failed: [],
        counted: count
          ? {
              sha256: count.sha256,
              set: openSet.sha256,
              share: 20,
              cuts: openSet.cuts,
            }
          : null,
      }),
    );
    this.count = next ?? count;
  }
  /** Who stands where it stood is named after a few nights. The other part's work may take some of them. */
  private async stands() {
    const { exceptions } = await this.on((store) => store.learned());
    const at = await this.on((_, sql) =>
      sql(
        `SELECT round, count(counts) || count(minutes) AS n FROM beside GROUP BY round`,
      ),
    );
    const lacking = await this.on((_, sql) =>
      sql(`SELECT DISTINCT part FROM lacks`).map((one) => one.part),
    );
    for (const part of PARTS) {
      const round = this.rounds.findLast((one) => one.part === part);
      const { name, state, wait, exam, yes_at, onnx_at } = round ?? {};
      const steps = at.find((one) => one.round === name)?.n;
      const of = [name, state, wait, exam, yes_at, onnx_at, steps].join();
      const before = this.stood.get(part);
      const isNamed = exceptions.some(
        (one) => !("part" in one) || one.part === part,
      );
      const nights = before?.of === of ? this.night - before.since : 0;
      if (!nights) this.stood.set(part, { of, since: this.night });
      if (isNamed) this.named.push(nights);
      // Its days between two switches and the other's watch are no standstill,
      // and neither is a part without games to teach.
      else if ((state !== "trial" || !yes_at) && !lacking.includes(part))
        expect(nights).toBeLessThan(9);
    }
  }

  async run() {
    for (const part of PARTS) {
      const { sha256: onnx, form } = floorOf(part);
      const [net, open] = [hash(`net ${part}`), hash(`open ${part}`)];
      for (const key of [
        onnx,
        form?.sha256,
        `nets/${net}`,
        `sets/${part}/${open}`,
      ])
        if (key) await env.HONE_WEIGHTS.put(key, "x");
      const row = { part, net, onnx, open, taught: [], used: [] };
      expect((await call("nets", row)).status).toBe(200);
      for (const side of ["exam", "exam", "choose"])
        await this.arrives(side, part);
    }
    for (; this.night < this.options.nights; this.night++) {
      this.now = NOW + this.night * DAY;
      this.pass(0);
      for (let n = 0; n < (this.night ? 1 : 6); n++) await this.arrives();
      if (this.isRough(0.05)) await this.takeOut(String(this.games - 8));
      await this.leaves();
      await this.app();
      const end = this.now + 4.5 * HOUR;
      for (let idle = 0; this.now < end && idle < 2; this.pass(1)) {
        const { runner } = await this.on((store) =>
          store.work({ state: "free", package: PACKAGE }),
        );
        if (runner) await this.act(runner);
        else idle++;
        await this.app();
      }
      await this.stands();
      await this.on((store) => store.alarm());
    }
    return this;
  }
  /** Takes out the game that only the second of three networks was taught, once there are three. */
  private async leaves() {
    if (!this.options.goes || this.gone !== null) return;
    const had = this.rounds.filter(
      ({ part, live_at }) => part === "numbers" && live_at !== null,
    );
    if (had.length < 3 || had.at(-1)?.state !== "live") return;
    const [first = [], second = []] = had.map(
      ({ taught_on }) => JSON.parse(taught_on ?? "[]") as string[],
    );
    const game = second.find((one) => !first.includes(one));
    expect(game).toBeDefined();
    this.gone = this.now;
    await this.takeOut(game as string);
  }
}
it("goes on teaching after a game went that an earlier network was taught", async () => {
  const { gone, rounds } = await new Season(1, {
    nights: 48,
    goes: true,
  }).run();
  expect(gone).not.toBeNull();
  for (const part of PARTS)
    expect(
      rounds.some((one) => one.part === part && one.began > (gone ?? 0)),
    ).toBe(true);
}, 60_000);

it.each(["round", "record"] as const)(
  "names and ends a round whose every %s is cut off, and begins the next",
  async (what) => {
    const { named, rounds } = await new Season(2, {
      nights: 24,
      cut: { what, from: 3 },
    }).run();
    expect(named).toContain(3);
    const { part } = rounds.find(({ word }) => word === "nights") as RoundRow;
    expect(rounds.findLast((one) => one.part === part)?.word).toBeNull();
  },
  60_000,
);

it.each([26, 30])(
  "holds through a rough season, %i",
  async (seed) => {
    const { rounds } = await new Season(seed, {
      nights: 26,
      rough: true,
    }).run();
    expect(rounds.filter(({ live_at }) => live_at !== null)).not.toEqual([]);
  },
  60_000,
);
