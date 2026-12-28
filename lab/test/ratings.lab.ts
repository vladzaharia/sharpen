// The thumbs on Hone+'s answers, as the store keeps them. Film and names are made up.
import {
  env as bound,
  reset,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RatingRow } from "../../src/team/coaching/rating-row";
import { REASONS } from "../../src/team/coaching/rating-types";
import { type Env, Ratings } from "../src/index";
import { KEEP_DAYS } from "../src/lab";
import { allowedUse, casesOf, type Rated } from "../src/ratings";
import { RATE_REASONS } from "../src/shape";

const env = bound as unknown as Env;
const NOW = Date.parse("2026-12-29T20:00:00Z");
const KEY = "test-only-lab-key-of-at-least-32-characters";
const SERVER = "100000000000000001";
const OTHER = "100000000000000002";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(async () => {
  vi.useRealTimers();
  await reset();
});

const lab = () => env.HONE_LAB.getByName("lab");
const ratings = () => (exports as unknown as { Ratings: Ratings }).Ratings;
// Awaited here: a refusal handed straight to `expect` is also reported as unhandled.
const put = async (server: string, rows: RatingRow[]) =>
  await ratings().put(server, rows);
const drop = async (server: string, ids: string[]) =>
  await ratings().drop(server, ids);
const removeServer = async (server: string) =>
  await (
    exports as unknown as {
      ServerRemoval: { remove(id: string): Promise<{ ratings: number }> };
    }
  ).ServerRemoval.remove(server);

// biome-ignore lint/suspicious/noExplicitAny: answers are read field by field.
async function call(action: string, body: unknown = {}): Promise<any> {
  const sent = JSON.stringify(body);
  const response = await SELF.fetch(`https://lab.test/${action}`, {
    method: "POST",
    body: sent,
    headers: { Authorization: `Bearer ${KEY}` },
  });
  return response.json();
}

const sql = (query: string, ...values: unknown[]) =>
  runInDurableObject(lab(), (_, state) =>
    state.storage.sql.exec(query, ...values).toArray(),
  );
const stored = () => sql(`SELECT * FROM ratings ORDER BY id`);

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** A film of the store on sheet 1, and the key a row names it with. */
async function film(
  n: number,
  purpose = "training",
  starts = "2026-12-10T20:00:00",
  state = "saved",
) {
  const start = Date.parse(`${starts}-08:00`) / 1000;
  await sql(
    `INSERT INTO films (id, game, league, division, season, sheet, starts_at, ends_at, home_id, home, away_id, away,
       purpose, asked_at, basis, adult, state, saved_at, expires_at)
     VALUES (?, ?, 'kraken', '1', '', 1, ?, ?, 11, 'Shoresy''s Six', 12, 'Hanson Bros', ?, 0, 'allow-list', 1, ?, 0, ?)`,
    uuid(900 + n),
    `kraken-${n}`,
    starts,
    starts,
    purpose,
    state,
    NOW + KEEP_DAYS * 86_400_000,
  );
  return { sheet: 1, start };
}

type Film = NonNullable<RatingRow["film"]>;
const row = (n: number, more: Partial<RatingRow> = {}): RatingRow => ({
  id: uuid(n),
  kind: "play",
  verdict: "down",
  maker: "tracking",
  made: '{"choice":1}',
  month: "2026-12",
  ...more,
});
const play = (
  n: number,
  at: { sheet: number; start: number },
  more: Partial<RatingRow> = {},
  seen: Partial<Film> = {},
) =>
  row(n, {
    reason: "didntHappen",
    topic: "onTime",
    film: { ...at, at: 61.5, side: "us", observed: true, ...seen },
    ...more,
  });

describe("what the binding can do", () => {
  it("puts, drops and counts, and nothing else", () => {
    expect(Object.getOwnPropertyNames(Ratings.prototype).sort()).toEqual([
      "constructor",
      "counts",
      "drop",
      "put",
    ]);
  });

  it("is silent with no rating at all", async () => {
    expect(await ratings().counts()).toEqual([]);
    expect(await ratings().put(SERVER, [])).toEqual({ kept: [] });
    await ratings().drop(SERVER, []);
    await ratings().drop(SERVER, [uuid(1)]);
    expect(await call("cases")).toEqual([]);
    expect(await removeServer(SERVER)).toMatchObject({ ratings: 0 });
  });

  it("keeps one row per id and server, and gives back sums alone", async () => {
    const rows = [
      row(1, { reason: "notUseful", role: "goalie" }),
      row(2, { verdict: "up" }),
      row(3, { kind: "step", step: "keep-spacing", drill: "give-go-cut" }),
    ];
    expect(await ratings().put(SERVER, rows)).toEqual({
      kept: rows.map((one) => one.id),
    });
    await ratings().put(SERVER, rows);
    await ratings().put(SERVER, [row(2, { verdict: "down" })]);
    // Another server's id is its own row, and cannot take this one's away.
    await ratings().drop(OTHER, [uuid(1)]);
    expect(await ratings().counts()).toEqual([
      {
        kind: "play",
        made: '{"choice":1}',
        up: 0,
        down: 2,
        reasons: { notUseful: 1 },
      },
      { kind: "step", made: '{"choice":1}', up: 0, down: 1, reasons: {} },
    ]);
    await ratings().drop(SERVER, [uuid(1), uuid(3), uuid(9)]);
    expect((await stored()).map((one) => one.id)).toEqual([uuid(2)]);
  });

  it("refuses every field that is not as it should be, and keeps nothing of that call", async () => {
    const at = { sheet: 1, start: 1_796_961_600 };
    const good = play(1, at);
    const wrong: unknown[] = [
      { ...good, comment: "he was not there" },
      { ...good, name: "Shoresy" },
      { ...good, said: "Late" },
      { ...good, id: "1" },
      { ...good, id: undefined },
      { ...good, kind: "clip" },
      { ...good, verdict: "none" },
      { ...good, verdict: "up" },
      { ...good, reason: "wrongPosition" },
      { ...good, reason: null },
      { ...good, topic: "a name" },
      { ...good, step: "A Name" },
      { ...good, drill: "" },
      { ...good, maker: "person" },
      { ...good, made: "two words" },
      { ...good, made: "x".repeat(2001) },
      { ...good, month: "2026-13" },
      { ...good, month: "2026-12-10" },
      { ...good, role: "captain" },
      { ...good, role: "skater", film: { ...good.film, number: 17 } },
      { ...good, kind: "step" },
      { ...good, film: { ...good.film, team: 1 } },
      { ...good, film: { ...good.film, side: "home" } },
      { ...good, film: { ...good.film, at: -1 } },
      { ...good, film: { ...good.film, number: 100 } },
      { ...good, film: { ...good.film, observed: 1 } },
      { ...good, film: { ...good.film, known: "maybe" } },
      { ...good, film: { ...good.film, color: 0 } },
      { ...good, film: { ...good.film, color: 17 } },
      { ...good, film: { ...good.film, color: "white" } },
      { ...good, film: { sheet: 1 } },
      null,
    ];
    for (const bad of wrong)
      await expect(
        put(SERVER, [row(2), bad as RatingRow]),
        JSON.stringify(bad),
      ).rejects.toThrow("bad_request");
    const many = Array.from({ length: 201 }, (_, n) => row(n));
    await expect(put(SERVER, many)).rejects.toThrow("bad_request");
    await expect(
      drop(
        SERVER,
        many.map((one) => one.id),
      ),
    ).rejects.toThrow("bad_request");
    await expect(drop(SERVER, ["x"])).rejects.toThrow("bad_request");
    await expect(put("here", [])).rejects.toThrow("bad_request");
    expect(await stored()).toEqual([]);
    expect((await put(SERVER, many.slice(1))).kept).toHaveLength(200);
  });

  it("knows the app's reasons for each kind", () => {
    expect(RATE_REASONS).toEqual(REASONS);
  });
});

describe("what a row may do", () => {
  const day = "2026-12-10";
  it.each([
    ["training", "tracking", "teach"],
    ["training", "rules", "teach"],
    ["training", "hosted", "choose"],
    ["test", "tracking", "test"],
    ["test", "rules", "test"],
    ["test", "hosted", "test"],
    ["scouting", "tracking", "counts"],
    ["scouting", "rules", "counts"],
    ["scouting", "hosted", "counts"],
    [null, "tracking", "counts"],
    [null, "rules", "counts"],
    [null, "hosted", "counts"],
  ] as const)("%s film, %s answer: %s", (purpose, maker, use) => {
    expect(allowedUse(purpose && { purpose, day }, maker)).toBe(use);
  });

  it.each(["2026-11-15", "2026-12-13"])(
    "never teaches or tunes on %s",
    (fresh) => {
      for (const maker of ["tracking", "rules", "hosted"] as const) {
        expect(allowedUse({ purpose: "training", day: fresh }, maker)).toBe(
          "test",
        );
        expect(allowedUse({ purpose: "scouting", day: fresh }, maker)).toBe(
          "counts",
        );
      }
    },
  );
});

describe("cases", () => {
  const rated = (more: Partial<Rated> = {}): Rated => ({
    server: SERVER,
    verdict: "down",
    reason: "didntHappen",
    topic: "onTime",
    maker: "hosted",
    role: null,
    film: uuid(901),
    game: "kraken-1",
    purpose: "training",
    day: "2026-12-10",
    at: 61.5,
    side: "us",
    number: 17,
    observed: 1,
    known: null,
    color: 3,
    ...more,
  });
  const up = () => rated({ verdict: "up", reason: null });
  const states = (...rows: Rated[]) =>
    casesOf(rows).map((one) => [one.reason, one.state, one.people]);

  it("turns each reason into its claim", () => {
    expect(states(rated({ reason: "notMe" }))).toEqual([["notMe", "open", 1]]);
    expect(states(rated({ reason: "wrongTeam" }))).toEqual([
      ["wrongTeam", "open", 1],
    ]);
    expect(states(rated())).toEqual([["didntHappen", "open", 1]]);
    // Without a number there is no number to be wrong, and these two say nothing about the film.
    expect(states(rated({ reason: "notMe", number: null }))).toEqual([]);
    expect(states(rated({ reason: "notUseful" }), up())).toEqual([]);
  });

  it("confirms with two of one server on the very same play, and refutes with two against", () => {
    expect(states(rated(), rated())).toEqual([["didntHappen", "confirmed", 2]]);
    expect(states(rated(), rated(), up())).toEqual([
      ["didntHappen", "open", 2],
    ]);
    expect(states(rated(), up())).toEqual([["didntHappen", "open", 1]]);
    expect(states(rated(), up(), up())).toEqual([
      ["didntHappen", "refuted", 1],
    ]);
    // Anything else may be the same person twice, or another play.
    for (const other of [
      { server: OTHER },
      { at: 62 },
      { side: "them" as const },
      { number: 18 },
      { observed: 0 },
      { topic: "touch" },
      { film: uuid(902) },
    ])
      expect(states(rated(), rated(other))).toEqual([
        ["didntHappen", "open", 1],
        ["didntHappen", "open", 1],
      ]);
  });

  it("goes by what the server knows before any count", () => {
    const wrong = rated({ reason: "notMe", known: "wrong" });
    const right = rated({ reason: "notMe", known: "right" });
    expect(states(wrong)).toEqual([["notMe", "confirmed", 1]]);
    expect(states(wrong, up(), up())).toEqual([["notMe", "confirmed", 1]]);
    expect(states(right, right)).toEqual([["notMe", "refuted", 2]]);
    expect(states(wrong, right)).toEqual([["notMe", "open", 2]]);
  });

  it("judges a wrong team by the color, and counts it only without one", () => {
    const team = rated({ reason: "wrongTeam" });
    expect(casesOf([team])).toMatchObject([{ color: 3, state: "open" }]);
    expect(states(team, rated({ reason: "wrongTeam", color: null }))).toEqual([
      ["wrongTeam", "open", 1],
    ]);
    expect(states(rated({ reason: "wrongTeam", color: null }))).toEqual([]);
  });

  it("are numbered by what they say, not by who sent what first", () => {
    const early = rated({ at: 10 });
    const late = rated({ at: 20, server: OTHER });
    for (const rows of [
      [early, late],
      [late, early],
    ])
      expect(casesOf(rows).map((one) => [one.id, one.at])).toEqual([
        ["1", 10],
        ["2", 20],
      ]);
  });

  it("are given for films the store holds, without a server or a sent id", async () => {
    const training = await film(1);
    const scouting = await film(2, "scouting", "2026-12-11T20:00:00");
    await ratings().put(SERVER, [
      play(1, training),
      play(2, training),
      play(3, scouting),
      // Film the store does not hold: a rating counts, and no more.
      play(4, { sheet: 2, start: training.start }),
    ]);
    const cases = await call("cases");
    expect(cases).toMatchObject([
      { game: "kraken-1", use: "teach", state: "confirmed", people: 2 },
      { game: "kraken-2", use: "counts", state: "open", people: 1 },
    ]);
    expect(JSON.stringify(cases)).not.toContain(SERVER);
    expect(JSON.stringify(cases)).not.toContain(
      "00000000-0000-4000-8000-0000000000",
    );
    expect((await stored())[3]).toMatchObject({
      film_id: null,
      at: null,
      side: null,
      observed: null,
    });
    expect((await ratings().counts())[0]?.down).toBe(4);
  });
});

describe("a removal", () => {
  it("deletes a server's ratings with it and counts them", async () => {
    const at = await film(1);
    await ratings().put(SERVER, [play(1, at), row(2)]);
    await ratings().put(OTHER, [play(3, at)]);
    expect(await removeServer(SERVER)).toMatchObject({ ratings: 2 });
    expect(await removeServer(SERVER)).toMatchObject({ ratings: 0 });
    expect((await stored()).map((one) => one.id)).toEqual([uuid(3)]);
  });

  it("of a film deletes its ratings, and refuses later ones", async () => {
    const at = await film(1);
    await ratings().put(SERVER, [
      play(1, at),
      play(2, await film(2, "test", "2026-12-11T20:00:00")),
    ]);
    await call("remove", { film: uuid(901), reason: "wrong_game" });
    expect((await stored()).map((one) => one.id)).toEqual([uuid(2)]);
    expect(await ratings().put(SERVER, [play(1, at)])).toEqual({ kept: [] });
    expect(await stored()).toHaveLength(1);
  });

  it("of a player deletes the ratings about their games", async () => {
    const at = await film(1);
    await ratings().put(SERVER, [play(1, at, { reason: "notMe" }), row(2)]);
    await call("leave-out", {
      team: "Hanson Bros",
      number: "17",
      from: "2026-12-01",
      to: null,
      reason: "person_asked",
    });
    expect((await stored()).map((one) => one.id)).toEqual([uuid(2)]);
    expect(await ratings().put(SERVER, [play(1, at)])).toEqual({ kept: [] });
  });

  it("at a film's end date leaves the counts and nothing of the film", async () => {
    const at = await film(1);
    await ratings().put(SERVER, [
      play(1, at, {}, { number: 17, known: "wrong", color: 3 }),
    ]);
    vi.setSystemTime(NOW + (KEEP_DAYS + 1) * 86_400_000);
    expect(await call("cases")).toEqual([]);
    await runInDurableObject(lab(), (_, state) =>
      state.storage.setAlarm(Date.now() + 1000),
    );
    await runDurableObjectAlarm(lab());
    expect(await stored()).toMatchObject([
      {
        film_id: null,
        at: null,
        number: null,
        observed: null,
        known: null,
        color: null,
      },
    ]);
    // A change to it is taken, still without film.
    expect((await ratings().put(SERVER, [play(1, at)])).kept).toHaveLength(1);
    expect((await stored())[0]).toMatchObject({ film_id: null });
  });
});
