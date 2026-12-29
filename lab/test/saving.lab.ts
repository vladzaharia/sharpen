// The app's way in (`Saving`), with a calendar that is made up here. Nothing leaves the machine.

import { env as bound, reset, runInDurableObject, SELF } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import planning from "../../video/livebarn/planning.py?raw";
import rules from "../bucket-rules.json";
import list from "../leagues.json";
import { instantOf } from "../src/allowed";
import { type Env, type FilmAt, type Piece, Saving } from "../src/index";
import { sidesOf } from "../src/rules";
import { GAP } from "../src/shape";

const env = bound as unknown as Env;
const KEY = "test-only-lab-key-of-at-least-32-characters";

type Row = {
  id: number;
  type: string;
  sheet: number;
  start: string;
  end: string;
  teams: number[];
  league: number | null;
};
const names: Record<number, [string, number]> = {
  21: ["Shoresy's Six", 3239],
  22: ["Hanson Bros", 3239],
  14300: ["Learn to Play", 3294],
};
const GAME: Row = {
  id: 500001,
  type: "g",
  sheet: 2,
  start: "2027-01-03T22:30:00",
  end: "2027-01-03T23:30:00",
  teams: [21, 22],
  league: null,
};
const SESSION: Row = {
  id: 500002,
  type: "c",
  sheet: 3,
  start: "2027-01-10T16:20:00",
  end: "2027-01-10T17:20:00",
  teams: [14300],
  league: 3294,
};
let events: Row[] = [];
let asked = 0;

const calendar = () =>
  Response.json({
    data: events.map((row) => ({
      type: "events",
      id: String(row.id),
      attributes: {
        event_type_id: row.type,
        resource_id: row.sheet,
        start: row.start,
        end: row.end,
        hteam_id: row.teams[0] ?? null,
        vteam_id: row.teams[1] ?? null,
        league_id: row.league,
      },
    })),
    included: Object.entries(names).map(([id, [name, league]]) => ({
      type: "teams",
      id,
      attributes: { name, league_id: league },
    })),
    meta: { page: { total: events.length } },
  });

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date"],
    now: Date.parse("2027-01-11T12:00:00Z"),
  });
  events = [GAME, SESSION];
  asked = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.host !== "api.daysmartrecreation.com")
      throw new Error("no network in tests");
    asked += 1;
    return calendar();
  });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await reset();
});

const saving = () => (exports as unknown as { Saving: Saving }).Saving;

const filmOf = (row: Row): FilmAt => ({
  sheet: row.sheet,
  start: instantOf(row.start) / 1000,
});
const half = (local: string, offset: number, length: number) => ({
  at: instantOf(local) / 1000,
  offset,
  length,
});
const GAME_HALVES = [
  half("2027-01-03T22:30:00", 0, 1800),
  half("2027-01-03T23:00:00", 1800, 1800),
];

async function pieceOf(cut: Pick<Piece, "at" | "offset" | "length">) {
  const bytes = new TextEncoder().encode(`drawn ice at ${cut.at}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return { bytes, piece: { ...cut, bytes: bytes.length, sha256 } };
}

const stream = (bytes: Uint8Array) =>
  new Response(bytes).body as ReadableStream;

async function upload(film: FilmAt, cut: (typeof GAME_HALVES)[number]) {
  const { bytes, piece } = await pieceOf(cut);
  const answer = await saving().piece(film, piece);
  if (answer.state !== "upload") return { answer, piece };
  const etag = await saving().part(answer.token, 1, stream(bytes));
  return {
    answer: await saving().finish(answer.token, [etag]),
    piece,
    token: answer.token,
    etag,
  };
}

const inBucket = async () =>
  (await env.FILMS.list()).objects.map(({ key }) => key);
const films = () =>
  runInDurableObject(env.HONE_LAB.getByName("lab"), (_, state) =>
    state.storage.sql
      .exec("SELECT purpose, state, home, away, expires_at FROM films")
      .toArray(),
  );
const text = async (body: ReadableStream) => new Response(body).text();

/** One request of the program on the Mac, at the public address. */
async function call(action: string, body: unknown = {}) {
  const sent = JSON.stringify(body);
  const response = await SELF.fetch(`https://lab.test/${action}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Content-Length": String(new TextEncoder().encode(sent).length),
    },
    body: sent,
  });
  // biome-ignore lint/suspicious/noExplicitAny: answers are read field by field.
  return { status: response.status, ...(await response.json<any>()) };
}

/** A listed film, saved as the program on the Mac saves it: one file from its kept start. */
async function savedOnTheMac(
  listed: (typeof list.scouting)[number],
  late: { offset?: number } = {},
  purpose = "scouting",
) {
  const { game, type, sheet, start, end, home, away } = listed;
  const { film } = await call("begin", {
    game: {
      calendar: "kraken",
      game,
      type,
      sheet,
      start,
      end,
      home,
      away,
      purpose,
    },
  });
  const { bytes, piece } = await pieceOf({ at: game, offset: 0, length: 0 });
  const { file } = await call("file", {
    film,
    kind: "film",
    place: "bucket",
    bytes: piece.bytes,
    sha256: piece.sha256,
    ...late,
  });
  const part = await SELF.fetch(`https://lab.test/part/${film}/${file}/1`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Content-Length": String(bytes.length),
    },
    body: bytes,
  });
  await call("finish", { film, file, parts: [await part.json()] });
  return { bytes, piece };
}

describe("saving a film in pieces", () => {
  it("opens it from its own look at the calendar, and saves it once every half hour is stored", async () => {
    const film = filmOf(GAME);
    expect(await saving().begin({ ...film, game: GAME.id } as FilmAt)).toEqual({
      state: "open",
    });
    expect(await films()).toMatchObject([
      {
        purpose: "scouting",
        state: "saving",
        home: "Shoresy's Six",
        away: "Hanson Bros",
      },
    ]);
    // A second begin, and the calendar is asked once for the film's life.
    expect(await saving().begin(film)).toEqual({ state: "open" });
    const [first, second] = GAME_HALVES as [
      (typeof GAME_HALVES)[number],
      (typeof GAME_HALVES)[number],
    ];
    const one = await upload(film, first);
    expect(one.answer).toEqual({ state: "have" });
    // The same piece twice, and a finish asked again after a lost answer.
    expect(await saving().piece(film, one.piece)).toEqual({ state: "have" });
    expect(await saving().finish(one.token ?? "", [one.etag ?? ""])).toEqual({
      state: "have",
    });
    // A half hour bought again cuts to other bytes. It is there already.
    expect(
      await saving().piece(film, { ...one.piece, sha256: "0".repeat(64) }),
    ).toEqual({ state: "have" });
    await expect(
      (async () =>
        await saving().part(one.token ?? "", 1, stream(new Uint8Array(1))))(),
    ).rejects.toThrow("wrong_state");
    expect(await saving().done(film)).toEqual({
      state: "refused",
      why: "incomplete",
    });
    expect((await saving().look(film)).state).toBe("saving");
    await expect(
      (async () => await saving().read(film, first.at))(),
    ).rejects.toThrow("not_saved");

    expect((await upload(film, second)).answer).toEqual({ state: "have" });
    expect(await saving().done(film)).toEqual({ state: "saved" });
    expect(await saving().done(film)).toEqual({ state: "saved" });
    expect(await saving().begin(film)).toEqual({ state: "saved" });
    expect(asked).toBe(1);
    expect(await inBucket()).toHaveLength(2);
    const looked = await saving().look(film);
    expect(looked.state).toBe("saved");
    expect(looked.pieces.map(({ at, offset }) => [at, offset])).toEqual([
      [first.at, 0],
      [second.at, 1800],
    ]);
    expect(await text(await saving().read(film, first.at))).toBe(
      `drawn ice at ${first.at}`,
    );
    expect(
      await text(await saving().read(film, first.at, { offset: 6, length: 3 })),
    ).toBe("ice");
  });

  it("takes a piece again when the bytes are not the piece", async () => {
    const film = filmOf(GAME);
    await saving().begin(film);
    const [cut] = GAME_HALVES as [(typeof GAME_HALVES)[number]];
    const { bytes, piece } = await pieceOf(cut);
    const first = await saving().piece(film, piece);
    if (first.state !== "upload") throw new Error(first.state);
    // Broke off: the second offer replaces the upload.
    const again = await saving().piece(film, piece);
    if (again.state !== "upload") throw new Error(again.state);
    await expect(
      (async () => await saving().part(first.token, 1, stream(bytes)))(),
    ).rejects.toThrow("not_found");
    const other = bytes.map((byte) => byte ^ 1);
    const etag = await saving().part(again.token, 1, stream(other));
    expect(await saving().finish(again.token, [etag])).toEqual({
      state: "again",
    });
    expect(await inBucket()).toEqual([]);
    expect((await upload(film, cut)).answer).toEqual({ state: "have" });
  });

  it("drops the film with all its pieces when a person is left out in between", async () => {
    const film = filmOf(GAME);
    await saving().begin(film);
    const [first, second] = GAME_HALVES as [
      (typeof GAME_HALVES)[number],
      (typeof GAME_HALVES)[number],
    ];
    await upload(film, first);
    const response = await SELF.fetch("https://lab.test/leave-out", {
      method: "POST",
      headers: { Authorization: `Bearer ${KEY}`, "Content-Length": "200" },
      body: JSON.stringify({
        team: "Hanson Bros",
        number: "17",
        from: "2027-01-01",
        to: null,
        reason: "person_asked",
      }).padEnd(200),
    });
    expect(response.status).toBe(200);
    await response.text();
    const refused = { state: "refused", why: "left_out" };
    expect((await upload(film, second)).answer).toEqual(refused);
    expect(await saving().begin(film)).toEqual(refused);
    expect(await saving().done(film)).toEqual(refused);
    expect(await saving().look(film)).toEqual({ state: "no", pieces: [] });
    expect(await inBucket()).toEqual([]);
  });

  it("keeps a session from 16:20 and nothing before", async () => {
    const early = filmOf(SESSION);
    expect(
      await saving().begin({ ...early, start: early.start - 1 }),
    ).toMatchObject({ state: "refused" });
    events = [{ ...SESSION, start: "2027-01-10T16:19:59" }];
    expect(await saving().begin({ ...early, start: early.start - 1 })).toEqual({
      state: "refused",
      why: "time",
    });
    events = [SESSION];
    expect(await saving().begin(early)).toEqual({ state: "open" });
    expect(await films()).toMatchObject([{ home: "Blue", away: "Purple" }]);
    const at = instantOf("2027-01-10T16:00:00") / 1000;
    const { piece } = await pieceOf({ at, offset: 0, length: 600 });
    for (const wrong of [
      // 31 s into the next half hour.
      { ...piece, length: 631 },
      { ...piece, at: at - 1800 },
      // 16:30's half hour with film from before it.
      { ...piece, at: at + 1800 },
    ])
      expect(await saving().piece(early, wrong)).toEqual({
        state: "refused",
        why: "outside",
      });
    expect((await saving().piece(early, piece)).state).toBe("upload");
  });

  it("believes nothing the caller says about the sheet", async () => {
    const refused = (why: string) => ({ state: "refused", why });
    expect(await saving().begin({ ...filmOf(GAME), sheet: 1 })).toEqual(
      refused("unlisted"),
    );
    events = [
      GAME,
      { ...GAME, id: 7, type: "k", teams: [], start: "2027-01-03T23:00:00" },
    ];
    expect(await saving().begin(filmOf(GAME))).toEqual(refused("shared"));
    vi.stubGlobal("fetch", async () => new Response("", { status: 500 }));
    expect(await saving().begin(filmOf(GAME))).toEqual(refused("no_calendar"));
    expect(await films()).toEqual([]);
    expect(await inBucket()).toEqual([]);
  });

  it("ends a film that is never completed after a week", async () => {
    const film = filmOf(GAME);
    await saving().begin(film);
    await upload(film, GAME_HALVES[0] as (typeof GAME_HALVES)[number]);
    vi.setSystemTime(Date.now() + 8 * 86_400_000);
    await runInDurableObject(env.HONE_LAB.getByName("lab"), (lab) =>
      lab.alarm(),
    );
    expect(await inBucket()).toEqual([]);
    expect(await films()).toEqual([]);
    expect(await saving().begin(film)).toEqual({ state: "open" });
  });

  it("reads each listed session of the Mac from the calendar's start", async () => {
    const sessions = list.scouting.filter((one) => one.type === "c");
    expect(sessions).toHaveLength(6);
    for (const listed of sessions) {
      const { bytes, piece } = await savedOnTheMac(listed);
      const at = {
        sheet: listed.sheet,
        start: instantOf(listed.listed?.start ?? "") / 1000,
      };
      expect(await saving().begin(at)).toEqual({ state: "saved" });
      expect(await saving().look(at)).toEqual({
        state: "saved",
        pieces: [
          {
            at: at.start,
            offset: 0,
            length: (instantOf(listed.end) - instantOf(listed.start)) / 1000,
            bytes: piece.bytes,
            sha256: piece.sha256,
          },
        ],
      });
      expect(await text(await saving().read(at, at.start))).toBe(
        new TextDecoder().decode(bytes),
      );
    }
    expect(asked).toBe(0);
  });

  it("is not dropped by the program on the Mac at its start", async () => {
    const film = filmOf(GAME);
    await saving().begin(film);
    await upload(film, GAME_HALVES[0] as (typeof GAME_HALVES)[number]);
    const status = await call("status");
    expect(status.films).toMatchObject([{ state: "saving" }]);
    expect(await call("drop", { film: status.films[0].id })).toMatchObject({
      status: 409,
      error: "wrong_state",
    });
    expect((await saving().look(film)).pieces).toHaveLength(1);
    expect(await inBucket()).toHaveLength(1);
  });
});

function gate() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** An upload of the first half hour whose parts are in, not finished. */
async function sent(film: FilmAt, content?: Uint8Array) {
  const [cut] = GAME_HALVES as [(typeof GAME_HALVES)[number]];
  const made = await pieceOf(cut);
  const bytes = content ?? made.bytes;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const piece = {
    ...made.piece,
    bytes: bytes.length,
    sha256: [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join(""),
  };
  const answer = await saving().piece(film, piece);
  if (answer.state !== "upload") throw new Error(answer.state);
  const etag = await saving().part(answer.token, 1, stream(bytes));
  return { piece, token: answer.token, etags: [etag] };
}

const sql = (query: string, ...values: (string | number)[]) =>
  runInDurableObject(env.HONE_LAB.getByName("lab"), (_, state) =>
    state.storage.sql.exec(query, ...values).toArray(),
  );

describe("two uploads of one half hour", () => {
  it("does not call a piece stored while its upload is being discarded", async () => {
    const film = filmOf(GAME);
    await saving().begin(film);
    const first = await sent(film);
    const answers = await runInDurableObject(
      env.HONE_LAB.getByName("lab"),
      async (lab) => {
        // The read back waits for the discard, and the discard's delete for the answer.
        const reading = gate();
        const discarding = gate();
        const answered = gate();
        let deletes = 0;
        const films = new Proxy(env.FILMS, {
          get(bucket, name) {
            const found = Reflect.get(bucket, name);
            if (name === "get")
              return async (key: string) => {
                reading.resolve();
                await discarding.promise;
                return bucket.get(key);
              };
            if (name === "delete")
              return async (key: string) => {
                if (deletes++ === 0) {
                  discarding.resolve();
                  await answered.promise;
                }
                return bucket.delete(key);
              };
            return typeof found === "function" ? found.bind(bucket) : found;
          },
        });
        const { env: known } = lab as unknown as { env: Env };
        Object.defineProperty(lab, "env", {
          value: { ...known, FILMS: films },
          configurable: true,
        });
        const finish = lab.finishPiece(first.token, first.etags);
        await reading.promise;
        const offer = lab.piece(film, first.piece);
        const finished = await finish;
        answered.resolve();
        const offered = await offer;
        Object.defineProperty(lab, "env", { value: known, configurable: true });
        return [finished.state, offered.state];
      },
    );
    expect(answers).toEqual(["again", "upload"]);
    expect(await inBucket()).toEqual([]);
  });

  it.each([
    ["the same bytes", undefined, { state: "have" }],
    ["other bytes", "other ice", { state: "have" }],
  ])("answers the second with %s by what is stored", async (_, other, said) => {
    const film = filmOf(GAME);
    await saving().begin(film);
    const second = await sent(
      film,
      other === undefined ? undefined : new TextEncoder().encode(other),
    );
    // Both were under way: the first is out of sight while the other one begins.
    await sql(`UPDATE files SET piece_at = 1 WHERE id = ?`, second.token);
    const first = await sent(film);
    await sql(
      `UPDATE files SET piece_at = ? WHERE id = ?`,
      first.piece.at,
      second.token,
    );
    expect(await saving().finish(first.token, first.etags)).toEqual({
      state: "have",
    });
    expect(await saving().finish(second.token, second.etags)).toEqual(said);
    expect(await inBucket()).toHaveLength(1);
  });
});

describe("when a film is begun and done", () => {
  it("is not begun before its kept time has ended", async () => {
    const end = instantOf("2027-01-03T23:30:00");
    vi.setSystemTime(end - 1000);
    expect(await saving().begin(filmOf(GAME))).toEqual({
      state: "refused",
      why: "time",
    });
    expect(await films()).toEqual([]);
    vi.setSystemTime(end);
    expect(await saving().begin(filmOf(GAME))).toEqual({ state: "open" });
  });

  // Offsets count from 22:30; the second half hour is 1800 to 3600.
  it.each([
    [
      "whole pictures, late at the start and early at the end",
      1801.07,
      1796.93,
    ],
    ["the rink's clock 2 s early", 1798, 1801],
    ["the rink's clock 2 s late, and 1 s over", 1802, 1799],
  ])("takes a piece cut from real film: %s", async (_, offset, length) => {
    const film = filmOf(GAME);
    await saving().begin(film);
    const [first, second] = GAME_HALVES as [
      (typeof GAME_HALVES)[number],
      (typeof GAME_HALVES)[number],
    ];
    expect((await upload(film, first)).answer).toEqual({ state: "have" });
    expect((await upload(film, { ...second, offset, length })).answer).toEqual({
      state: "have",
    });
    expect(await saving().done(film)).toEqual({ state: "saved" });
  });

  it("refuses a piece that misses 31 s, and stores nothing", async () => {
    const film = filmOf(GAME);
    await saving().begin(film);
    const [first, second] = GAME_HALVES as [
      (typeof GAME_HALVES)[number],
      (typeof GAME_HALVES)[number],
    ];
    for (const cut of [
      { ...first, length: 1769 },
      { ...second, offset: 1831, length: 1769 },
    ])
      expect((await upload(film, cut)).answer).toEqual({
        state: "refused",
        why: "short",
      });
    expect(await inBucket()).toEqual([]);
    expect(await sql(`SELECT * FROM files`)).toEqual([]);
  });
});

// The session is kept from 16:20 to 17:32: ten minutes of the 4 PM half hour, then 4:30 and 5 PM,
// then two minutes of 5:30. Offsets count from 16:20.
const cut = (local: string, offset: number, length: number) =>
  half(`2027-01-10T${local}:00`, offset, length);
const FOUR = (offset = 0, length = 600) => cut("16:00", offset, length);
const HALF_PAST = (offset = 600, length = 1800) => cut("16:30", offset, length);
const FIVE = (offset = 2400, length = 1800) => cut("17:00", offset, length);
const LAST = (offset = 4200, length = 120) => cut("17:30", offset, length);

describe("a camera whose clock is not ours", () => {
  const begun = async (row: Row) => {
    const film = filmOf(row);
    await saving().begin(film);
    return film;
  };
  const answers = async (film: FilmAt, cuts: ReturnType<typeof cut>[]) => {
    const said: unknown[] = [];
    for (const one of cuts) said.push((await upload(film, one)).answer);
    return said;
  };
  const have = { state: "have" };
  const outside = { state: "refused", why: "outside" };
  const short = { state: "refused", why: "short" };

  it("has the tolerance of the program that reads LiveBarn's list", () => {
    expect(planning).toContain(`\nOVERRUN = ${GAP}_000\n`);
  });

  // The second half hour of the game is 1800 to 3600.
  it.each([
    ["6.5 s early, as our rink's is", [0, 1793.5], [1793.5, 1800]],
    ["30 s early", [0, 1770], [1770, 1800]],
    ["30 s late", [30, 1800], [1830, 1770]],
  ])("saves a game filmed %s", async (_, first, second) => {
    const film = await begun(GAME);
    const [one, two] = GAME_HALVES as [
      (typeof GAME_HALVES)[number],
      (typeof GAME_HALVES)[number],
    ];
    expect(
      await answers(film, [
        { ...one, offset: first[0] ?? 0, length: first[1] ?? 0 },
        { ...two, offset: second[0] ?? 0, length: second[1] ?? 0 },
      ]),
    ).toEqual([have, have]);
    expect(await saving().done(film)).toEqual({ state: "saved" });
  });

  it.each([
    ["31 s short at its end", FOUR(0, 569), short],
    ["31 s short at its start", FIVE(2431, 1769), short],
    ["31 s into the half hour before", HALF_PAST(569), outside],
    ["31 s into the half hour after", FOUR(0, 631), outside],
    ["past the end of what is kept", LAST(4200, 122), outside],
    ["of the half hour after what is kept", cut("18:00", 6000, 60), outside],
    [
      "of another half hour than it says",
      { ...HALF_PAST(), ...FIVE(600) },
      outside,
    ],
  ])("refuses a piece %s", async (_, wrong, said) => {
    const film = await begun(SESSION);
    expect(await answers(film, [wrong])).toEqual([said]);
    expect(await inBucket()).toEqual([]);
  });

  it.each([
    ["a hole of 31 s", FOUR(0, 590), HALF_PAST(621, 1779)],
    ["a hole of a minute", FOUR(0, 570), HALF_PAST(630, 1770)],
    ["31 s filmed twice", FOUR(0, 610), HALF_PAST(579)],
    ["a minute filmed twice", FOUR(0, 630), HALF_PAST(570)],
  ])("keeps the paid pieces with %s, and is not done", async (_, a, b) => {
    for (const [first, second] of [
      [a, b],
      [b, a],
    ] as const) {
      const film = await begun(SESSION);
      expect(await answers(film, [first, second, FIVE(), LAST()])).toEqual([
        have,
        have,
        have,
        have,
      ]);
      expect(await saving().done(film)).toEqual({
        state: "refused",
        why: "apart",
      });
      expect(await inBucket()).toHaveLength(4);
      await reset();
    }
  });

  it("takes pieces that join within 30 s", async () => {
    const film = await begun(SESSION);
    expect(
      await answers(film, [FOUR(0, 570), HALF_PAST(600, 1770), FIVE(), LAST()]),
    ).toEqual([have, have, have, have]);
    expect(await saving().done(film)).toEqual({ state: "saved" });
  });

  it("stores a half hour once", async () => {
    const film = await begun(SESSION);
    expect(await answers(film, [HALF_PAST(), HALF_PAST(590)])).toEqual([
      have,
      have,
    ]);
    expect(await inBucket()).toHaveLength(1);
  });

  it("is not done with a half hour missing in the middle", async () => {
    const film = await begun(SESSION);
    expect(await answers(film, [FOUR(), FIVE(), LAST()])).toEqual([
      have,
      have,
      have,
    ]);
    expect(await saving().done(film)).toEqual({
      state: "refused",
      why: "incomplete",
    });
  });
});

describe("the side of a league game the app saves", () => {
  const sql = (query: string) =>
    runInDurableObject(env.HONE_LAB.getByName("lab"), (_, state) =>
      state.storage.sql.exec(query).toArray(),
    );
  const sides = () => sql("SELECT numbers, puck FROM sides");
  const gameOn = (day: string, id: number) => ({
    ...GAME,
    id,
    start: `${day}T22:30:00`,
    end: `${day}T23:30:00`,
  });
  /** A game of which the number alone says this side. */
  const numbered = (side: string) =>
    [...Array(100).keys()]
      .map((n) => 500_001 + n)
      .find((id) => sidesOf(String(id), "2027-01-03")?.numbers === side) ?? 0;
  /** Saves as before the store wrote sides, then lets it give them. */
  async function savedBefore(row: Row, played?: string) {
    events = [row];
    await saving().begin(filmOf(row));
    await sql("DELETE FROM sides");
    if (played) await sql(`UPDATE films SET starts_at = '${played}'`);
    await runInDurableObject(env.HONE_LAB.getByName("lab"), (lab, state) => {
      state.storage.kv.delete("saved_sided");
      (lab as unknown as { settleSides(): void }).settleSides();
    });
  }

  it("is by its number, whatever the app says of a purpose", async () => {
    const row = gameOn("2027-01-03", numbered("teach"));
    events = [row];
    await expect(
      (async () =>
        await saving().begin({
          ...filmOf(row),
          purpose: "test",
        } as FilmAt))(),
    ).rejects.toThrow();
    expect(await sides()).toEqual([]);
    await saving().begin(filmOf(row));
    expect(await sides()).toEqual([sidesOf(String(row.id), "2027-01-03")]);
  });

  it("is none for December 13, asked for by the app or by the store", async () => {
    const teach = numbered("teach");
    events = [gameOn("2026-12-13", teach)];
    await saving().begin(filmOf(events[0] as Row));
    expect(await sides()).toEqual([]);
    // The store by itself, with a film it has of that day.
    await savedBefore(gameOn("2027-01-03", teach), "2026-12-13T22:30:00");
    expect(await films()).toMatchObject([{ purpose: "scouting" }]);
    expect(await sides()).toEqual([]);
  });

  it("is none for a game saved before whose number says exam", async () => {
    await savedBefore(gameOn("2027-01-03", numbered("exam")));
    expect(await sides()).toEqual([]);
  });

  it("is given once to a game saved before", async () => {
    await savedBefore(gameOn("2027-01-03", numbered("teach")));
    expect(await sides()).toHaveLength(1);
  });

  it("is given once to the listed league games that were saved from the Mac", async () => {
    const listed = (game: number) =>
      list.scouting.find((one) => one.game === game) ??
      expect.fail(`${game} is not listed`);
    // One to teach on, one for the exam, one that is never used, and a session.
    for (const game of [398905, 398912, 398916, 375395])
      await savedOnTheMac(listed(game));
    expect(await sides()).toEqual([]);
    const given = () =>
      sql(
        "SELECT game, numbers FROM films JOIN sides ON film_id = films.id ORDER BY game",
      );
    const settle = (again: boolean) =>
      runInDurableObject(env.HONE_LAB.getByName("lab"), (lab, state) => {
        if (again) state.storage.kv.delete("listed_sided");
        (lab as unknown as { settleSides(): void }).settleSides();
      });
    await settle(false);
    expect(await given()).toEqual([]);
    await settle(true);
    expect(await given()).toEqual([
      { game: "kraken-398905", numbers: "teach" },
      { game: "kraken-398912", numbers: "exam" },
    ]);
    expect(await films()).toHaveLength(4);
  });

  const train = async () => {
    const [file] = await sql(
      "SELECT id, film_id FROM files WHERE kind = 'film'",
    );
    const [{ purpose } = {}] = await sql("SELECT purpose FROM films");
    const sent = { film: file?.film_id, file: file?.id, reason: "train" };
    const body = JSON.stringify({ ...sent, purpose });
    const response = await SELF.fetch("https://lab.test/open", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${KEY}`,
        "Content-Length": String(body.length),
      },
      body,
    });
    await response.text();
    return response.status;
  };

  it("opens an exam game the app saved for no teaching", async () => {
    events = [gameOn("2027-01-03", numbered("exam"))];
    const film = filmOf(events[0] as Row);
    await saving().begin(film);
    await upload(film, GAME_HALVES[0] as (typeof GAME_HALVES)[number]);
    await upload(film, GAME_HALVES[1] as (typeof GAME_HALVES)[number]);
    await saving().done(film);
    expect(await train()).toBe(409);
    await sql("UPDATE sides SET numbers = 'teach', puck = 'teach'");
    expect(await train()).toBe(200);
  });

  it("opens no exam film for teaching once it is moved to scouting", async () => {
    const listed = list.scouting.find((one) => one.type === "g");
    if (!listed) throw new Error("nothing listed");
    await savedOnTheMac(listed, {}, "training");
    await sql("UPDATE sides SET puck = 'exam'");
    const [{ id } = {}] = await sql("SELECT id FROM films");
    expect(
      (await call("change", { film: id, purpose: "scouting" })).status,
    ).toBe(200);
    expect(await train()).toBe(409);
  });

  it("never comes with a session", async () => {
    await saving().begin(filmOf(SESSION));
    expect(await sides()).toEqual([]);
  });
});

describe("what the binding can do", () => {
  it("has these methods and no other, none of which lists, deletes or changes", () => {
    expect(Object.getOwnPropertyNames(Saving.prototype).sort()).toEqual([
      "begin",
      "constructor",
      "done",
      "finish",
      "look",
      "part",
      "piece",
      "read",
    ]);
  });

  it("adds nothing at the public address", async () => {
    for (const action of ["begin-piece", "look", "read", "done", "piece"]) {
      const response = await SELF.fetch(`https://lab.test/${action}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${KEY}`, "Content-Length": "2" },
        body: "{}",
      });
      expect(response.status).toBe(404);
      await response.text();
    }
  });

  it("reads a Mac film that began after a gap from where its pictures do", async () => {
    const listed = list.scouting.find((one) => one.type === "g");
    if (!listed) throw new Error("nothing listed");
    const { sheet, start, end } = listed;
    await savedOnTheMac(listed, { offset: 40 });
    const at = { sheet, start: instantOf(start) / 1000 };
    expect((await saving().look(at)).pieces).toMatchObject([
      {
        offset: 40,
        length: (instantOf(end) - instantOf(start)) / 1000 - 40,
      },
    ]);
  });

  it("reads a film of the program on the Mac as one piece", async () => {
    const listed = list.scouting.find((one) => one.type === "g");
    if (!listed) throw new Error("nothing listed");
    const { sheet, start, end } = listed;
    const { piece } = await savedOnTheMac(listed);
    const at = { sheet, start: instantOf(start) / 1000 };
    expect(await saving().begin(at)).toEqual({ state: "saved" });
    expect(await saving().look(at)).toEqual({
      state: "saved",
      pieces: [
        {
          at: at.start,
          offset: 0,
          length: (instantOf(end) - instantOf(start)) / 1000,
          bytes: piece.bytes,
          sha256: piece.sha256,
        },
      ],
    });
    expect(await text(await saving().read(at, at.start))).toBe(
      `drawn ice at ${listed.game}`,
    );
    expect(asked).toBe(0);
  });
});

describe("the classes of the bucket", () => {
  it("moves film to the cheaper one after 30 days", () => {
    expect(
      rules.rules.flatMap((rule) => rule.storageClassTransitions ?? []),
    ).toEqual([
      {
        condition: { type: "Age", maxAge: 30 * 86_400 },
        storageClass: "InfrequentAccess",
      },
    ]);
  });
});
