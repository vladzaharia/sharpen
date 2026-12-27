// The app's way in (`Saving`), with a calendar that is made up here. Nothing leaves the machine.

import { env as bound, reset, runInDurableObject, SELF } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import rules from "../bucket-rules.json";
import list from "../leagues.json";
import { instantOf } from "../src/allowed";
import { type Env, type FilmAt, type Piece, Saving } from "../src/index";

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
    expect(
      await saving().piece(film, { ...one.piece, sha256: "0".repeat(64) }),
    ).toEqual({ state: "refused", why: "differs" });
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
    const { piece } = await pieceOf({ at, offset: 0, length: 601 + 1 });
    for (const wrong of [
      piece,
      { ...piece, length: 600, at: at - 1800 },
      // 16:30's half hour with film from before it.
      { ...piece, length: 600, at: at + 1800 },
    ])
      expect(await saving().piece(early, wrong)).toEqual({
        state: "refused",
        why: "outside",
      });
    expect((await saving().piece(early, { ...piece, length: 600 })).state).toBe(
      "upload",
    );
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

  it("reads a film of the program on the Mac as one piece", async () => {
    const listed = list.scouting.find((one) => one.type === "g");
    if (!listed) throw new Error("nothing listed");
    const { game, type, sheet, start, end, home, away } = listed;
    const call = async (action: string, body: unknown) => {
      const text = JSON.stringify(body);
      const response = await SELF.fetch(`https://lab.test/${action}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${KEY}`,
          "Content-Length": String(new TextEncoder().encode(text).length),
        },
        body: text,
      });
      return response.json<Record<string, string>>();
    };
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
        purpose: "scouting",
      },
    });
    const { bytes, piece } = await pieceOf({ at: 0, offset: 0, length: 0 });
    const { file } = await call("file", {
      film,
      kind: "film",
      place: "bucket",
      bytes: piece.bytes,
      sha256: piece.sha256,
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
      "drawn ice at 0",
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
