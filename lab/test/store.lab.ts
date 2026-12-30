import {
  env as bound,
  evictDurableObject,
  reset,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RatingRow } from "../../src/team/coaching/rating-row";
import { REASONS } from "../../src/team/coaching/rating-types";
import type {
  SavedGame,
  SavedSheet,
} from "../../src/team/coaching/saved-sheet";
import { FIXED, NOT_ME } from "../../test/fixtures/thumb-rows";
import rules from "../bucket-rules.json";
import list from "../leagues.json";
import { type Env, Ratings, Sheets } from "../src/index";
import { KEEP_DAYS } from "../src/lab";
import { allowedUse, casesOf, type Rated } from "../src/ratings";
import { KINDS, RATE_REASONS } from "../src/shape";

const env = bound as unknown as Env;
const DAY = 86_400_000;
const NOW = Date.parse("2026-12-29T20:00:00Z");
const KEY = "test-only-lab-key-of-at-least-32-characters";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(async () => {
  vi.useRealTimers();
  await reset();
});

const lab = () => env.HONE_LAB.getByName("lab");

async function send(
  path: string,
  body: BodyInit,
  method = "POST",
  key = KEY,
): Promise<Response> {
  return SELF.fetch(`https://lab.test/${path}`, {
    method,
    body,
    headers: { Authorization: `Bearer ${key}` },
  });
}

// biome-ignore lint/suspicious/noExplicitAny: answers are read field by field.
async function call(action: string, body: unknown = {}): Promise<any> {
  const response = await send(action, JSON.stringify(body));
  return { status: response.status, ...(await response.json<object>()) };
}

const game = (number: number, more: object = {}) => ({
  calendar: "kraken",
  game: number,
  type: "g",
  sheet: 1,
  start: "2026-12-10T20:00:00",
  end: "2026-12-10T21:15:00",
  home: { id: 11, name: "Shoresy's Six", division: 3216 },
  away: { id: 12, name: "Hanson Bros", division: 3216 },
  purpose: "training",
  ...more,
});

/** Its number makes it an exam's, in both parts. */
const EXAM = 18;

const bytesOf = (text: string) => new TextEncoder().encode(text);
async function sha(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function put(
  film: string,
  kind: string,
  bytes = bytesOf(`${kind} of a drawn game`),
  sha256?: string,
) {
  const listed = await call("file", {
    film,
    kind,
    place: "bucket",
    bytes: bytes.length,
    sha256: sha256 ?? (await sha(bytes)),
  });
  if (listed.status !== 200) return listed;
  const part = await send(`part/${film}/${listed.file}/1`, bytes, "PUT");
  expect(part.status).toBe(200);
  return {
    ...(await call("finish", {
      film,
      file: listed.file,
      parts: [await part.json()],
    })),
    file: listed.file,
  };
}

async function saved(number: number, more: object = {}) {
  const { film, status } = await call("begin", { game: game(number, more) });
  expect(status).toBe(200);
  const { file, status: stored } = await put(film, "film");
  expect(stored).toBe(200);
  return { film: film as string, file: file as string };
}

const inBucket = async (prefix = "") =>
  (await env.FILMS.list({ prefix })).objects.map(({ key }) => key);

async function rows(table: string) {
  return runInDurableObject(lab(), (_, state) =>
    state.storage.sql.exec(`SELECT * FROM ${table}`).toArray(),
  );
}

describe("the way in", () => {
  it("refuses every request without the credential, and shows no page", async () => {
    for (const response of [
      await SELF.fetch("https://lab.test/"),
      await send(
        "status",
        "{}",
        "POST",
        "another-key-of-at-least-32-characters",
      ),
      await send("status", "{}", "POST", ""),
    ]) {
      expect(response.status).toBe(401);
      expect(await response.text()).toBe("");
      // By this alone a run knows that the store online is the one that was checked.
      expect(response.headers.get("Lab-Version")).toBe("the-version-online");
    }
    const page = await SELF.fetch("https://lab.test/", {
      headers: { Authorization: `Bearer ${KEY}` },
    });
    expect(page.status).toBe(404);
  });

  it("refuses a body of another shape", async () => {
    const wrong = [
      { game: game(1, { player: "a name" }) },
      { game: game(1, { start: "2026-02-30T20:00:00" }) },
      { game: game(1, { purpose: "both" }) },
      { game: game(1, { purpose: undefined }) },
      { game: game(1, { sheet: "1" }) },
      { game: game(1), note: "x" },
    ];
    for (const body of wrong)
      expect(await call("begin", body)).toMatchObject({
        status: 400,
        error: "bad_request",
      });
    expect(await rows("films")).toEqual([]);
  });
});

describe("the allow-list", () => {
  it("names only divisions whose players are 18 before their season starts", () => {
    expect(list.divisions.length).toBe(
      new Set(list.divisions.map(({ id }) => id)).size,
    );
    for (const { bornBy } of list.divisions)
      expect(bornBy <= "2008-09-20").toBe(true);
    // A session's latest birthday is 18 years before its first day.
    expect(list.sessions.map(({ bornBy }) => bornBy)).toEqual([
      "2008-09-27",
      "2009-01-10",
    ]);
  });

  it("refuses anything that is not on it", async () => {
    const youth = { id: 12, name: "Mighty Ducks", division: 2999 };
    const games = [
      game(1),
      game(2, { away: youth }),
      game(3, { home: youth }),
      game(4, { type: "yg" }),
      game(5, { calendar: "sno-king" }),
      game(6, { sheet: 11 }),
    ];
    const response = await send("check", JSON.stringify({ games }));
    expect(await response.json()).toEqual([
      null,
      ...Array(5).fill("not_allowed"),
    ]);
    expect(await call("begin", { game: games[1] })).toMatchObject({
      status: 409,
      error: "not_allowed",
    });
  });
});

describe("the index", () => {
  it("lists a film with its end date, and no name of a person", async () => {
    const { film, file } = await saved(1);
    const status = await call("status");
    expect(status.films).toEqual([
      {
        id: film,
        game: "kraken-1",
        league: "kraken",
        division: "3216",
        season: "778",
        sheet: 1,
        start: "2026-12-10T20:00:00",
        end: "2026-12-10T21:15:00",
        home: "Shoresy's Six",
        away: "Hanson Bros",
        purpose: "training",
        askedAt: NOW,
        basis: "allow-list",
        adult: 1,
        state: "saved",
        savedAt: NOW,
        expiresAt: NOW + KEEP_DAYS * DAY,
      },
    ]);
    expect(await inBucket()).toEqual([`${film}/${file}`]);
  });

  it("stores nothing that is not listed", async () => {
    const stray = crypto.randomUUID();
    expect((await put(stray, "film")).status).toBe(404);
    const part = await send(
      `part/${stray}/${crypto.randomUUID()}/1`,
      "drawn",
      "PUT",
    );
    expect(part.status).toBe(404);
    // Nor a file made from a film that is not saved yet.
    const { film } = await call("begin", { game: game(1) });
    expect(await put(film, "crops")).toMatchObject({ error: "wrong_state" });
    expect(await inBucket()).toEqual([]);
  });

  it("is not changed by asking for a saved game again", async () => {
    await saved(EXAM);
    for (const purpose of ["training", "test"])
      expect(
        await call("begin", { game: game(EXAM, { purpose }) }),
      ).toMatchObject({ status: 409, error: "saved" });
    expect((await call("status")).films).toMatchObject([{ purpose: "test" }]);
  });

  it("gives every game the side of its number, whatever it was asked for", async () => {
    await saved(1, { purpose: "test" });
    await saved(EXAM, { purpose: "training" });
    await saved(8);
    expect((await call("status")).films).toMatchObject([
      { game: "kraken-1", purpose: "training" },
      { game: "kraken-18", purpose: "test" },
      { game: "kraken-8", purpose: "training" },
    ]);
    expect(await rows("sides")).toMatchObject([
      { numbers: "teach", puck: "teach" },
      { numbers: "exam", puck: "exam" },
      { numbers: "choose", puck: "choose" },
    ]);
  });

  it("refuses the games and days that are never used", async () => {
    const never = [
      game(398913),
      game(1, { start: "2026-12-13T20:00:00", end: "2026-12-13T21:15:00" }),
    ];
    const check = await send("check", JSON.stringify({ games: never }));
    expect(await check.json()).toEqual(["never", "never"]);
    for (const one of never)
      expect(await call("begin", { game: one })).toMatchObject({
        status: 409,
        error: "never",
      });
    expect(await rows("films")).toEqual([]);
  });

  it("changes a purpose only to the game's own side, and writes it down", async () => {
    const { film, file } = await saved(1);
    const other = await saved(EXAM);
    // As both were saved before a game had a side.
    const asBefore = (id: string, purpose: string) =>
      runInDurableObject(lab(), (_, state) => {
        state.storage.sql.exec(
          `UPDATE films SET purpose = ? WHERE id = ?`,
          purpose,
          id,
        );
      });
    await asBefore(film, "test");
    await asBefore(other.film, "training");
    for (const [purpose, error] of [
      [undefined, "bad_request"],
      ["both", "bad_request"],
      ["scouting", "not_allowed"],
      ["test", "same_purpose"],
    ])
      expect(await call("change", { film, purpose })).toMatchObject({ error });
    vi.setSystemTime(NOW + DAY);
    const change = (id: string, purpose: string) =>
      call("change", { film: id, purpose });
    expect((await change(film, "training")).status).toBe(200);
    expect((await call("status")).films).toMatchObject([
      { purpose: "training", askedAt: NOW + DAY },
      { purpose: "training", askedAt: NOW },
    ]);
    const log = await send("log", "{}");
    expect(await log.json()).toMatchObject([
      { at: NOW + DAY, action: "change", reason: "training", film },
    ]);
    expect(await change(film, "test")).toMatchObject({ error: "wrong_side" });
    // A model may have learned from a film that was opened, so it can no longer be a fair test.
    const opened = { ...other, reason: "check", purpose: "training" };
    await (await send("open", JSON.stringify(opened))).text();
    expect(await change(other.film, "test")).toMatchObject({ error: "opened" });
    expect(await inBucket(film)).toEqual([`${film}/${file}`]);
  });

  it("changes nothing of a game that is not saved or stays out", async () => {
    const { film } = await call("begin", { game: game(1) });
    expect(await call("change", { film, purpose: "test" })).toMatchObject({
      error: "wrong_state",
    });
    const other = await saved(2);
    await call("remove", { film: other.film, reason: "team_asked" });
    expect(
      await call("change", { film: other.film, purpose: "test" }),
    ).toMatchObject({ error: "withdrawn" });
  });

  it("deletes a copy whose hash is another", async () => {
    const { film } = await call("begin", { game: game(1) });
    const wrong = await put(film, "film", bytesOf("cut short"), "0".repeat(64));
    expect(wrong).toMatchObject({ status: 409, error: "bad_copy" });
    expect(await inBucket()).toEqual([]);
    expect(await rows("files")).toEqual([]);
    // The same film can be sent again, and an answer asked for twice is the same.
    const { file, expiresAt } = await put(film, "film");
    expect(await call("finish", { film, file, parts: [] })).toMatchObject({
      status: 200,
      expiresAt,
    });
  });

  it("writes down every opening with time and reason", async () => {
    const { film, file } = await saved(1);
    const opened = await send(
      "open",
      JSON.stringify({ film, file, reason: "label", purpose: "training" }),
    );
    expect(await opened.text()).toBe("film of a drawn game");
    expect(
      await call("open", { film, file, reason: "a name", purpose: "training" }),
    ).toMatchObject({ error: "bad_request" });
    const log = await send("log", "{}");
    expect(await log.json()).toEqual([
      { at: NOW, action: "open", reason: "label", film, file, files: null },
    ]);
  });
});

describe("the end date", () => {
  it("is a rule of the bucket for everything in it, of the same length", () => {
    const [everything] = rules.rules;
    expect(everything).toMatchObject({
      enabled: true,
      conditions: { prefix: "" },
      deleteObjectsTransition: {
        condition: { type: "Age", maxAge: (KEEP_DAYS * DAY) / 1000 },
      },
    });
  });

  it("takes what was made later with the film", async () => {
    const { film } = await saved(1);
    vi.setSystemTime(NOW + 700 * DAY);
    expect((await put(film, "labels")).status).toBe(200);
    vi.setSystemTime(NOW + KEEP_DAYS * DAY);
    await runDurableObjectAlarm(lab());
    expect(await inBucket()).toEqual([]);
    expect(await rows("files")).toEqual([]);
    expect((await call("status")).films[0].state).toBe("expired");
    expect(await put(film, "crops")).toMatchObject({ error: "expired" });
  });

  it("clears a saving that broke off, and the game can be saved again", async () => {
    const { film } = await call("begin", { game: game(1) });
    await call("file", {
      film,
      kind: "film",
      place: "bucket",
      bytes: 5,
      sha256: "0".repeat(64),
    });
    // It may be taken up again for a week.
    vi.setSystemTime(NOW + 7 * DAY - 1);
    await runDurableObjectAlarm(lab());
    expect((await rows("films")).length).toBe(1);
    vi.setSystemTime(NOW + 7 * DAY);
    await runDurableObjectAlarm(lab());
    expect(await rows("films")).toEqual([]);
    expect(await rows("files")).toEqual([]);
    const again = await saved(1);
    expect(await call("drop", { film: again.film })).toMatchObject({
      error: "wrong_state",
    });
  });
});

describe("taking out", () => {
  it("deletes one file of every kind, shown by listing the bucket", async () => {
    const other = await saved(2);
    const { film } = await saved(1);
    for (const kind of KINDS.slice(1))
      expect((await put(film, kind)).status).toBe(200);
    // One the index does not know goes too.
    await env.FILMS.put(`${film}/${crypto.randomUUID()}`, "stray");
    const { file: copy } = await call("file", {
      film,
      kind: "film",
      place: "mac",
      bytes: 5,
      sha256: "0".repeat(64),
    });
    expect((await inBucket(`${film}/`)).length).toBe(KINDS.length + 1);

    const removed = await call("remove", { film, reason: "wrong_game" });
    expect(
      removed.deleted.map(({ kind }: { kind: string }) => kind).sort(),
    ).toEqual([...KINDS, "unlisted"].sort());
    expect(await inBucket()).toEqual([`${other.film}/${other.file}`]);
    expect(removed.mac).toEqual([copy]);
    await call("gone", { files: removed.mac });
    expect((await rows("files")).filter((row) => row.film_id === film)).toEqual(
      [],
    );

    // It cannot be read, added to, or saved a second time.
    expect(await put(film, "crops")).toMatchObject({ error: "withdrawn" });
    expect(await call("begin", { game: game(1) })).toMatchObject({
      error: "withdrawn",
    });
    const log = await (await send("log", "{}")).json<{ action: string }[]>();
    expect(log.map(({ action }) => action)).toEqual(["remove", "remove"]);
  });

  it("takes a person out of every game in the dates, and out of later ones", async () => {
    const before = await saved(1, {
      start: "2026-12-01T20:00:00",
      end: "2026-12-01T21:15:00",
    });
    await saved(2);
    // Another season gives the team another id and writes its name another way.
    await saved(3, {
      home: { id: 90, name: "Letterkenny", division: 3217 },
      away: { id: 91, name: "HANSON  BROS.", division: 3217 },
    });
    const removed = await call("leave-out", {
      team: "Hanson Bros",
      number: "17",
      from: "2026-12-02",
      to: null,
      reason: "person_asked",
    });
    expect(removed.known).toBe(true);
    expect(removed.removed.map(({ game }: { game: string }) => game)).toEqual([
      "kraken-2",
      "kraken-3",
    ]);
    expect(await inBucket()).toEqual([`${before.film}/${before.file}`]);
    const response = await send("check", JSON.stringify({ games: [game(4)] }));
    expect(await response.json()).toEqual(["left_out"]);
    // The list holds the team, the number and the dates, and the log not even those.
    expect(await rows("left_out")).toEqual([
      {
        team: "Hanson Bros",
        number: "17",
        from_day: "2026-12-02",
        to_day: null,
      },
    ]);
    expect(JSON.stringify(await rows("log"))).not.toMatch(/Hanson|"17"/);
  });

  it("says when no saved game has the team", async () => {
    expect(
      await call("leave-out", {
        team: "Nobody",
        number: "9",
        from: "2026-12-02",
        to: "2026-12-03",
        reason: "person_asked",
      }),
    ).toMatchObject({ known: false, teams: [], removed: [] });
    await saved(1);
    const near = {
      team: "Shoresy's Six (5C)",
      number: "69",
      from: "2026-12-02",
      to: null,
      reason: "person_asked",
    };
    expect(await call("leave-out", near)).toMatchObject({
      known: false,
      teams: ["Hanson Bros", "Shoresy's Six"],
      removed: [],
    });
  });

  it("stops an upload that is under way", async () => {
    const { film } = await call("begin", { game: game(1) });
    const bytes = bytesOf("half a game");
    const { file } = await call("file", {
      film,
      kind: "film",
      place: "bucket",
      bytes: bytes.length,
      sha256: await sha(bytes),
    });
    const part = await send(`part/${film}/${file}/1`, bytes, "PUT");
    const parts = [await part.json()];
    const [finish] = await Promise.all([
      call("finish", { film, file, parts }),
      call("remove", { film, reason: "team_asked" }),
    ]);
    expect(await inBucket()).toEqual([]);
    expect(await rows("files")).toEqual([]);
    expect([200, 404, 409]).toContain(finish.status);
    expect((await call("status")).films[0].state).toBe("withdrawn");
  });

  // League film is all there is to save, so a server's own film is made by hand here.
  async function ownedBy(server: string, number: number) {
    const { film } = await saved(number);
    await runInDurableObject(lab(), (_, state) => {
      state.storage.sql.exec(
        `UPDATE films SET basis = 'server', server = ? WHERE id = ?`,
        server,
        film,
      );
    });
    return film;
  }
  const server = "100000000000000001";
  const { ServerRemoval } = exports as unknown as {
    ServerRemoval: { remove(id: string): Promise<unknown> };
  };
  const removeServer = async (id: string) => await ServerRemoval.remove(id);

  it("removes a server's own film with one file of every kind, shown by listing the bucket", async () => {
    const league = await saved(1);
    const other = await ownedBy("100000000000000002", 2);
    const kept = await inBucket();
    const film = await ownedBy(server, 3);
    const second = await ownedBy(server, 4);
    for (const kind of KINDS.slice(1))
      expect((await put(film, kind)).status).toBe(200);
    await env.FILMS.put(`${film}/${crypto.randomUUID()}`, "stray");
    const { file: copy } = await call("file", {
      film: second,
      kind: "film",
      place: "mac",
      bytes: 5,
      sha256: "0".repeat(64),
    });

    // Done once the bucket is empty. The copy on the Mac ends by itself on the day beside it.
    const macUntil = "2027-01-28";
    expect(await removeServer(server)).toEqual({
      done: true,
      deleted: KINDS.length + 2,
      macUntil,
      ratings: 0,
    });
    expect(await inBucket()).toEqual(kept);
    expect(await removeServer(server)).toEqual({
      done: true,
      deleted: 0,
      macUntil,
      ratings: 0,
    });
    await call("gone", { files: [copy] });
    const nothing = { done: true, deleted: 0, macUntil: null, ratings: 0 };
    expect(await removeServer(server)).toEqual(nothing);
    expect(await removeServer(server)).toEqual(nothing);
    expect(await inBucket()).toEqual(kept);
    expect((await rows("films")).map(({ id }) => id).sort()).toEqual(
      [league.film, other].sort(),
    );
    expect(JSON.stringify(await rows("log"))).not.toContain(server);
  });

  it("finishes the removal of a server that was cut short", async () => {
    const films = [await ownedBy(server, 1), await ownedBy(server, 2)];
    await runInDurableObject(lab(), async (_, state) => {
      state.storage.sql.exec(`UPDATE films SET state = 'withdrawn'`);
      // The first one was already emptied.
      state.storage.sql.exec(`DELETE FROM files WHERE film_id = ?`, films[0]);
      await env.FILMS.delete(await inBucket(`${films[0]}/`));
    });
    await runDurableObjectAlarm(lab());
    expect(await inBucket()).toEqual([]);
    expect(await removeServer(server)).toMatchObject({ done: true });
    expect(await rows("films")).toEqual([]);
  });

  it("removes nothing for an empty or wrong server, or one it never held", async () => {
    await saved(1);
    const kept = await inBucket();
    for (const wrong of ["", "%", "1", `${server}/`])
      await expect(removeServer(wrong)).rejects.toThrow("bad_request");
    expect(await removeServer(server)).toEqual({
      done: true,
      deleted: 0,
      macUntil: null,
      ratings: 0,
    });
    expect(await inBucket()).toEqual(kept);
  });

  it("finishes a removal that was cut short", async () => {
    const { film } = await saved(1);
    await runInDurableObject(lab(), (_, state) => {
      state.storage.sql.exec(
        `UPDATE films SET state = 'withdrawn' WHERE id = ?`,
        film,
      );
    });
    await runDurableObjectAlarm(lab());
    expect(await inBucket()).toEqual([]);
    expect(await rows("files")).toEqual([]);
  });

  // The bucket answers every call of these names with an error until `work` is over.
  async function without(names: string[], work: () => Promise<void>) {
    const swap = (films: R2Bucket) =>
      runInDurableObject(lab(), (instance) => {
        const { env: known } = instance as unknown as { env: Env };
        Object.defineProperty(instance, "env", {
          value: { ...known, FILMS: films },
          configurable: true,
        });
      });
    const silence = vi.spyOn(console, "error").mockImplementation(() => {});
    await swap(
      new Proxy(env.FILMS, {
        get(films, name) {
          const found = Reflect.get(films, name);
          if (names.includes(String(name)))
            return async () => {
              throw new Error("internal error (10001)");
            };
          return typeof found === "function" ? found.bind(films) : found;
        },
      }),
    );
    try {
      await work();
    } finally {
      await swap(env.FILMS);
      silence.mockRestore();
    }
  }
  const next = () =>
    runInDurableObject(lab(), (_, state) => state.storage.getAlarm());

  it("says a game is not gone while its film is in the bucket, and takes it out when asked again", async () => {
    const { film } = await saved(1);
    // The runtime moves an alarm that is past by the real clock to now.
    const later = NOW + 3650 * DAY;
    vi.setSystemTime(later);
    await without(["list"], async () => {
      const removed = await call("remove", { film, reason: "wrong_game" });
      expect(removed).toMatchObject({ status: 200, done: false, deleted: [] });
    });
    expect((await inBucket()).length).toBe(1);
    expect((await rows("files")).length).toBe(1);
    expect(await next()).toBe(later + 60_000);
    // Nothing was removed yet, so the log does not say so.
    expect(await rows("log")).toEqual([]);
    const again = await call("remove", { film, reason: "wrong_game" });
    expect(again).toMatchObject({ status: 200, done: true });
    expect(again.deleted.length).toBe(1);
    expect(await inBucket()).toEqual([]);
  });

  it("names a withdrawn film that is still in the bucket when a person is taken out", async () => {
    const first = await saved(1);
    await saved(2);
    const person = {
      team: "Hanson Bros",
      number: "17",
      from: "2026-12-02",
      to: null,
      reason: "person_asked",
    };
    await without(["delete"], async () => {
      const { film } = first;
      await call("remove", { film, reason: "team_asked" });
      const answer = await call("leave-out", person);
      expect(answer.status).toBe(200);
      expect(answer.removed.map(({ done }: { done: boolean }) => done)).toEqual(
        [false, false],
      );
    });
    expect((await inBucket()).length).toBe(2);
    const { removed } = await call("leave-out", person);
    expect(removed.map(({ done }: { done: boolean }) => done)).toEqual([
      true,
      true,
    ]);
    expect(await inBucket()).toEqual([]);
    expect((await call("leave-out", person)).removed).toEqual([]);
  });

  it("tries again every minute while the bucket fails, and one film does not hold up another", async () => {
    const { film } = await saved(1);
    vi.setSystemTime(NOW + DAY);
    await saved(2, { home: { id: 13, name: "Letterkenny", division: 3216 } });
    const end = NOW + (KEEP_DAYS + 1) * DAY;
    vi.setSystemTime(end);
    await without(["list"], async () => {
      for (let time = 0; time < 7; time++) await runDurableObjectAlarm(lab());
      expect(await next()).toBe(end + 60_000);
      expect((await rows("films")).map(({ state }) => state)).toEqual([
        "expired",
        "expired",
      ]);
    });
    // Whatever goes wrong, the next time is already set.
    await runInDurableObject(lab(), async (instance, state) => {
      const broken = instance as unknown as { schedule(): Promise<void> };
      broken.schedule = async () => {
        throw new Error("no");
      };
      await state.storage.deleteAlarm();
      await expect(instance.alarm()).rejects.toThrow("no");
      expect(await state.storage.getAlarm()).toBe(end + 60_000);
      Reflect.deleteProperty(broken, "schedule");
    });
    expect(await inBucket(film)).toEqual([]);
    await runDurableObjectAlarm(lab());
    expect(await inBucket()).toEqual([]);
    expect(await next()).toBeNull();
  });

  it("does not call a server done, or forget a half saving, while the bucket fails", async () => {
    const mine = await ownedBy(server, 1);
    const { film } = await call("begin", { game: game(2) });
    await without(["list"], async () => {
      expect(await removeServer(server)).toMatchObject({ done: false });
      expect(await call("drop", { film })).toMatchObject({
        status: 409,
        error: "not_empty",
      });
      expect((await rows("films")).length).toBe(2);
    });
    expect(await removeServer(server)).toMatchObject({ done: true });
    await runDurableObjectAlarm(lab());
    expect(await inBucket(mine)).toEqual([]);
    expect(await rows("films")).toEqual([]);
  });
});

describe("an upload that broke off", () => {
  const listed = async (film: string, bytes: Uint8Array) =>
    call("file", {
      film,
      kind: "film",
      place: "bucket",
      bytes: bytes.length,
      sha256: await sha(bytes),
    });

  it("goes on where it stopped, and one that is over is begun again", async () => {
    const { film, expiresAt } = await call("begin", { game: game(1) });
    expect(expiresAt).toBe(NOW + 7 * DAY);
    const bytes = bytesOf("one whole game");
    const first = await listed(film, bytes);
    await send(`part/${film}/${first.file}/1`, bytes, "PUT");
    // Begun again: the first one is gone, and nothing of it can be joined.
    const second = await listed(film, bytes);
    expect((await rows("files")).map(({ id }) => id)).toEqual([second.file]);
    const late = await send(`part/${film}/${first.file}/1`, bytes, "PUT");
    expect(late.status).toBe(404);
    // The bucket's rule ended the upload: a refusal, not a failure that may pass.
    const [row] = await rows("files");
    await env.FILMS.resumeMultipartUpload(
      `${film}/${second.file}`,
      String(row?.upload_id),
    ).abort();
    const over = await send(`part/${film}/${second.file}/1`, bytes, "PUT");
    expect(over.status).toBe(409);
    expect(await over.json()).toEqual({ error: "not_joined" });
    expect((await put(film, "film", bytes)).status).toBe(200);
    expect((await inBucket()).length).toBe(1);
  });
});

describe("files on the Mac", () => {
  const outside = (film: string, place: string, kind: string) =>
    call("file", { film, kind, place, bytes: 5, sha256: "0".repeat(64) });

  it("ends a copy after 30 days, or with its film", async () => {
    const { film } = await saved(1);
    expect((await outside(film, "mac", "film")).expiresAt).toBe(NOW + 30 * DAY);
    vi.setSystemTime(NOW + (KEEP_DAYS - 3) * DAY);
    expect((await outside(film, "mac", "film")).expiresAt).toBe(
      NOW + KEEP_DAYS * DAY,
    );
  });

  it("lists what the label page made of a game, and names it at the removal", async () => {
    const { film } = await saved(1);
    const made = [];
    for (const kind of ["labels", "crops", "export"])
      made.push((await outside(film, "label", kind)).file);
    const { files } = await call("status");
    expect(
      files.filter(({ place }: { place: string }) => place === "label").length,
    ).toBe(3);
    const removed = await call("remove", { film, reason: "wrong_game" });
    expect(removed).toMatchObject({ done: true, mac: [] });
    expect(removed.label.sort()).toEqual(made.sort());
    await call("gone", { files: made });
    expect(await rows("files")).toEqual([]);
  });

  it("says whether a game may still be used, for the purpose it was asked for", async () => {
    const usable = (number: number, purpose = "training") =>
      call("usable", { game: `kraken-${number}`, purpose });
    const no = { status: 200, usable: false };
    expect(await usable(1)).toEqual(no);
    const { film } = await saved(EXAM);
    expect(await usable(EXAM, "test")).toEqual({
      status: 200,
      usable: true,
      film,
      expiresAt: NOW + KEEP_DAYS * DAY,
    });
    expect(await usable(EXAM, "training")).toEqual(no);
    expect(await usable(EXAM, "scouting")).toEqual(no);
    expect(await usable(EXAM, "both")).toMatchObject({ status: 400 });
    expect(await call("usable", { game: "kraken-1" })).toEqual({
      status: 400,
      error: "bad_request",
    });
    await call("begin", { game: game(2) });
    expect(await usable(2)).toEqual(no);
    await call("remove", { film, reason: "team_asked" });
    expect(await usable(EXAM, "test")).toEqual(no);
    await saved(3);
    expect((await usable(3)).usable).toBe(true);
    expect(await usable(3, "test")).toEqual(no);
    vi.setSystemTime(NOW + KEEP_DAYS * DAY);
    expect(await usable(3)).toEqual(no);
  });

  it("opens a film only for the purpose it was asked for", async () => {
    const training = await saved(1);
    const test = await saved(EXAM);
    const open = (film: object, reason: string, purpose?: string) =>
      call("open", { ...film, reason, purpose });
    for (const [film, reason, purpose] of [
      [training, "check", "test"],
      [training, "label", "test"],
      [training, "test", "test"],
      [training, "test", "training"],
      [test, "check", "training"],
      [test, "label", "training"],
      [test, "train", "training"],
      [test, "train", "test"],
    ] as const)
      expect(await open(film, reason, purpose)).toEqual({
        status: 409,
        error: "wrong_purpose",
      });
    expect(await open(training, "train")).toMatchObject({ status: 400 });
    expect(await rows("log")).toEqual([]);
  });

  it("asks who stays out at every step, also when the list is newer than the film", async () => {
    const { film, file } = await saved(1);
    // As if the removal had not come to this film yet.
    await runInDurableObject(lab(), (_, state) => {
      state.storage.sql.exec(
        `INSERT INTO left_out (team, number, from_day) VALUES ('Hanson Bros', '17', '2026-12-01')`,
      );
    });
    expect((await call("status")).films).toMatchObject([{ state: "saved" }]);
    const ask = { purpose: "training" };
    expect(await call("usable", { game: "kraken-1", ...ask })).toEqual({
      status: 200,
      usable: false,
    });
    for (const [action, body] of [
      ["open", { film, file, reason: "label", ...ask }],
      ["change", { film, purpose: "test" }],
      ["begin", { game: game(2) }],
    ] as const)
      expect(await call(action, body)).toMatchObject({ error: "left_out" });
    expect(await outside(film, "mac", "film")).toMatchObject({
      error: "left_out",
    });
    const check = await send("check", JSON.stringify({ games: [game(2)] }));
    expect(await check.json()).toEqual(["left_out"]);
  });

  it("holds a film without one of the three purposes for nobody", async () => {
    const { film } = await saved(1);
    for (const purpose of ["'both'", "''", "NULL"])
      await runInDurableObject(lab(), (_, state) => {
        expect(() =>
          state.storage.sql.exec(
            `UPDATE films SET purpose = ${purpose} WHERE id = ?`,
            film,
          ),
        ).toThrow(/constraint/);
      });
  });
});

describe("film for scouting", () => {
  const listed = (number: number) => {
    const film = list.scouting.find((one) => one.game === number);
    if (!film) throw new Error(`${number} is not on the list.`);
    const { type, sheet, start, end, home, away } = film;
    return {
      calendar: "kraken",
      game: number,
      type,
      sheet,
      start,
      end,
      home,
      away,
      purpose: "scouting",
    };
  };
  const GAME = 399135;
  const SESSION = 375395;
  const keep = async (number: number, more: object = {}) => {
    const { film, status } = await call("begin", {
      game: { ...listed(number), ...more },
    });
    expect(status).toBe(200);
    const { file } = await put(film, "film");
    return { film: film as string, file: file as string };
  };

  it("lists each game once, in the order in which they leave LiveBarn", () => {
    const numbers = list.scouting.map((film) => film.game);
    expect(new Set(numbers).size).toBe(numbers.length);
    const starts = list.scouting.map(({ start }) => start);
    expect(starts).toEqual([...starts].sort());
  });

  it("lists no moment of a session's sheet that is the children's", () => {
    const sessions = list.scouting.filter(({ type }) => type === "c");
    expect(sessions).toHaveLength(6);
    const windows = sessions.map(({ sheet, start, end }) => [
      sheet,
      start.slice(11),
      end.slice(11),
    ]);
    for (const window of windows)
      expect([
        [3, "16:20:00", "17:32:00"],
        [3, "17:32:00", "18:38:00"],
      ]).toContainEqual(window);
  });

  it("takes every film on the list, as it stands there", async () => {
    const games = list.scouting.map((film) => listed(film.game));
    const response = await send("check", JSON.stringify({ games }));
    expect(await response.json()).toEqual(games.map(() => null));
  });

  it("refuses a film that is not on the list, or not as it stands there", async () => {
    const session = listed(SESSION);
    const other = listed(GAME);
    const wrong = [
      game(1, { purpose: "scouting" }),
      { ...session, start: "2026-11-29T16:00:00" },
      { ...session, end: "2026-11-29T18:38:00" },
      { ...session, sheet: 1 },
      { ...session, type: "g" },
      { ...session, game: 375396 },
      { ...session, home: { ...session.home, name: "Shoresy's Six" } },
      { ...session, away: { ...session.away, division: 3239 } },
      { ...other, sheet: other.sheet === 1 ? 2 : 1 },
      { ...other, away: { ...other.away, id: 1 } },
      // A session is asked for as scouting or not at all.
      { ...session, purpose: "training" },
      { ...session, purpose: "test" },
    ];
    const response = await send("check", JSON.stringify({ games: wrong }));
    expect(await response.json()).toEqual(wrong.map(() => "not_allowed"));
    for (const one of wrong)
      expect(await call("begin", { game: one })).toMatchObject({
        status: 409,
        error: "not_allowed",
      });
    expect(await rows("films")).toEqual([]);
  });

  it("is opened to scout, to count and to teach, and never to label", async () => {
    const film = await keep(SESSION);
    expect(await rows("films")).toMatchObject([
      { purpose: "scouting", division: "3082", season: "771" },
    ]);
    const open = (reason: string, purpose: string) =>
      send("open", JSON.stringify({ ...film, reason, purpose }));
    for (const [reason, purpose] of [
      ...["label", "train", "test"].flatMap((reason) =>
        ["training", "test"].map((purpose) => [reason, purpose] as const),
      ),
      ["label", "scouting"] as const,
    ]) {
      const refused = await open(reason, purpose);
      expect([refused.status, await refused.json()]).toEqual([
        409,
        { error: "wrong_purpose" },
      ]);
    }
    for (const purpose of ["training", "test"]) {
      expect((await open("check", purpose)).status).toBe(409);
      expect((await open("scout", purpose)).status).toBe(409);
      expect(
        await call("usable", { game: `kraken-${SESSION}`, purpose }),
      ).toEqual({ status: 200, usable: false });
    }
    expect(await rows("log")).toEqual([]);
    for (const reason of ["check", "scout", "test", "train"]) {
      const opened = await open(reason, "scouting");
      expect(opened.status).toBe(200);
      await opened.text();
    }
    expect(
      await call("usable", { game: `kraken-${SESSION}`, purpose: "scouting" }),
    ).toMatchObject({ usable: true });
  });

  it("never becomes training or test, also when it is asked for again", async () => {
    const { film } = await keep(GAME);
    for (const purpose of ["training", "test"]) {
      expect(await call("change", { film, purpose })).toMatchObject({
        status: 409,
        error: "wrong_purpose",
      });
      expect(
        await call("begin", { game: { ...listed(GAME), purpose } }),
      ).toMatchObject({ status: 409, error: "saved" });
    }
    expect((await call("status")).films).toMatchObject([
      { purpose: "scouting" },
    ]);
  });

  it("is made of a film for training only when that film is on the list", async () => {
    const other = await saved(1);
    expect(
      await call("change", { film: other.film, purpose: "scouting" }),
    ).toMatchObject({ status: 409, error: "not_allowed" });
    const { film } = await keep(GAME, { purpose: "training" });
    expect((await call("change", { film, purpose: "scouting" })).status).toBe(
      200,
    );
    expect(await call("change", { film, purpose: "training" })).toMatchObject({
      error: "wrong_purpose",
    });
  });

  it("finds its place in a store made before it, with every film kept", async () => {
    const { film, file } = await saved(EXAM);
    const before = [await rows("films"), await rows("files")];
    await runInDurableObject(lab(), (_, state) => {
      const { sql } = state.storage;
      const [made] = sql
        .exec<{ sql: string }>(
          "SELECT sql FROM sqlite_schema WHERE name = 'films'",
        )
        .toArray();
      const old = made?.sql.replace(", 'scouting'", "") ?? "";
      expect(old).toContain("IN ('training', 'test'))");
      state.storage.transactionSync(() => {
        sql.exec(`
          PRAGMA defer_foreign_keys = ON;
          CREATE TABLE kept AS SELECT * FROM films;
          DROP TABLE films;
          ${old};
          INSERT INTO films SELECT * FROM kept;
          DROP TABLE kept;
        `);
      });
      expect(() => sql.exec("UPDATE films SET purpose = 'scouting'")).toThrow(
        /constraint/,
      );
    });
    await evictDurableObject(lab());
    expect([await rows("films"), await rows("files")]).toEqual(before);
    await keep(SESSION);
    const opened = { film, file, reason: "test", purpose: "test" };
    const answer = await send("open", JSON.stringify(opened));
    expect(answer.status).toBe(200);
    await answer.text();
  });
});

// The thumbs on Hone+'s answers, as the store keeps them.
describe("thumbs", () => {
  const SERVER = "100000000000000001";
  const OTHER = "100000000000000002";
  // biome-ignore lint/suspicious/noExplicitAny: answers are read field by field.
  async function call(action: string, body: unknown = {}): Promise<any> {
    return (await send(action, JSON.stringify(body))).json();
  }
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
        { ...good, film: { ...good.film, color: 3 } },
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
      ...more,
    });
    const up = () => rated({ verdict: "up", reason: null });
    const states = (...rows: Rated[]) =>
      casesOf(rows).map((one) => [one.reason, one.state, one.people]);

    it("turns each reason into its claim", () => {
      expect(states(rated({ reason: "notMe" }))).toEqual([
        ["notMe", "open", 1],
      ]);
      // Its thumb is on an answer that has no film: it is only counted.
      expect(states(rated({ reason: "wrongTeam" }))).toEqual([]);
      expect(states(rated())).toEqual([["didntHappen", "open", 1]]);
      // Without a number there is no number to be wrong, and these two say nothing about the film.
      expect(states(rated({ reason: "notMe", number: null }))).toEqual([]);
      expect(states(rated({ reason: "notUseful" }), up())).toEqual([]);
    });

    it("confirms with two of one server on the very same play, and refutes with two against", () => {
      expect(states(rated(), rated())).toEqual([
        ["didntHappen", "confirmed", 2],
      ]);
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

    it("takes what the server knows of a number for no other claim", () => {
      // A fix from 17 to 12 says nothing of whether the play happened.
      expect(states(rated({ known: "wrong" }))).toEqual([
        ["didntHappen", "open", 1],
      ]);
      expect(states(rated({ known: "right" }), rated())).toEqual([
        ["didntHappen", "confirmed", 2],
      ]);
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

    it('takes a sent "Not me" to a case, confirms it by what the server knows, and lets it go', async () => {
      const at = await film(1);
      const sent = (more: typeof NOT_ME) => ({
        ...more,
        id: uuid(1),
        film: { ...more.film, start: at.start },
      });
      await ratings().put(SERVER, [sent(NOT_ME)]);
      expect(await call("cases")).toMatchObject([
        { reason: "notMe", state: "open", number: 85, people: 1 },
      ]);
      await ratings().put(SERVER, [sent(FIXED)]);
      expect(await call("cases")).toMatchObject([
        { reason: "notMe", state: "confirmed", number: 85, people: 1 },
      ]);
      await ratings().drop(SERVER, [uuid(1)]);
      expect(await call("cases")).toEqual([]);
      expect(await ratings().counts()).toEqual([]);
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
        play(1, at, {}, { number: 17, known: "wrong" }),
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
        },
      ]);
      // A change to it is taken, still without film.
      expect((await ratings().put(SERVER, [play(1, at)])).kept).toHaveLength(1);
      expect((await stored())[0]).toMatchObject({ film_id: null });
    });
  });
});

describe("the numbers beside a saved game", () => {
  const SERVER = "100000000000000001";
  const sql = (query: string, ...values: unknown[]) =>
    runInDurableObject(lab(), (_, state) =>
      state.storage.sql.exec(query, ...values).toArray(),
    );
  const sheets = () => (exports as unknown as { Sheets: Sheets }).Sheets;
  // Awaited here: a refusal handed straight to `expect` is also reported as unhandled.
  const wants = async (...games: SavedGame[]) => await sheets().wants(games);
  const hand = async (
    one: SavedGame,
    sheet: SavedSheet,
    ...more: SavedGame[]
  ) => await sheets().put([one, ...more], [{ game: 0, sheet }]);
  const NONE = { films: 0, games: [] };
  const forTheMac = async () => (await send("sheets", "{}")).json();
  const uuid = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  async function film(n: number, more: Record<string, string | number> = {}) {
    const row = {
      id: uuid(n),
      game: `kraken-${n}`,
      league: "kraken",
      division: "1",
      season: "",
      sheet: 1,
      starts_at: "2026-12-10T20:00:00",
      ends_at: "2026-12-10T21:15:00",
      home_id: 11,
      home: "Shoresy's Six",
      away_id: 12,
      away: "Hanson Bros",
      purpose: "training",
      asked_at: 0,
      basis: "allow-list",
      adult: 1,
      state: "saved",
      saved_at: 0,
      expires_at: NOW + DAY,
      ...more,
    };
    const names = Object.keys(row);
    await sql(
      `INSERT INTO films (${names}) VALUES (${names.map(() => "?")})`,
      ...Object.values(row),
    );
  }

  const GAME: SavedGame = {
    start: "2026-12-10T20:00",
    home: "SHORESYS SIX",
    away: "Hanson Bros.",
  };
  const TURNED = { ...GAME, home: GAME.away, away: GAME.home };
  const SIX = { skaters: [4, 10, 69, 85, 88], goalies: [1] };
  const BROS = { skaters: [16, 17, 18, 23, 7], goalies: [30, 31] };
  const SHEET: SavedSheet = { home: SIX, away: BROS };
  const stored = () => rows("dressed");

  it("lets the app ask about its own games and hand numbers in, and nothing else", () => {
    expect(Object.getOwnPropertyNames(Sheets.prototype).sort()).toEqual([
      "constructor",
      "put",
      "wants",
    ]);
  });

  it("keeps both teams' numbers by the film's sides and gives them to the Mac", async () => {
    await film(1);
    const other = { ...GAME, start: "2026-12-11T20:00" };
    expect(await wants(other, GAME)).toEqual({ films: 1, games: [1] });
    await sheets().put([other, GAME], [{ game: 1, sheet: SHEET }]);
    expect(await wants(GAME)).toEqual(NONE);
    const all = [{ game: "kraken-1", home: SIX, away: BROS }];
    expect(await forTheMac()).toEqual(all);
    // The league calls the other team home, and the sheet comes a second time.
    await hand(TURNED, { home: BROS, away: SIX });
    expect(await forTheMac()).toEqual(all);
    expect(await stored()).toHaveLength(1);
  });

  it("takes the list of a whole season", async () => {
    await film(1);
    const season = {
      skaters: Array.from({ length: 45 }, (_, n) => n),
      goalies: [0, 1, 30, 31, 38, 54],
    };
    await hand(GAME, { home: season, away: season });
    expect(await forTheMac()).toEqual([
      { game: "kraken-1", home: season, away: season },
    ]);
  });

  it.each<[string, SavedGame, boolean?]>([
    ["three hours at most", { ...GAME, start: "2026-12-10T17:00" }],
    ["one name, the minute", { ...GAME, away: "The Hansons" }],
    ["the other name, the minute", { ...GAME, home: "The Six" }],
    ["one name, turned", { ...TURNED, home: "The Hansons" }, true],
  ])("ties a game and its film by %s", async (_, one, turned) => {
    await film(1);
    // Others of the same day change nothing.
    await film(2, { home: "Ice Ducks", away: "Mighty Ducks" });
    const more = { ...GAME, home: "Chiefs", away: "Long Island" };
    expect(await wants(one, more)).toEqual({ films: 2, games: [0] });
    await hand(one, turned ? { home: BROS, away: SIX } : SHEET, more);
    expect(await forTheMac()).toEqual([
      { game: "kraken-1", home: SIX, away: BROS },
    ]);
  });

  const HANSONS = { ...GAME, away: "The Hansons" };
  const NEXT_DAY = "2026-12-11T20:00";
  it.each<
    [
      string,
      SavedGame,
      { film?: object; films?: object[]; games?: SavedGame[] },
    ]
  >([
    ["another day", { ...GAME, start: NEXT_DAY }, {}],
    ["a second meeting that day", { ...GAME, start: "2026-12-10T16:59" }, {}],
    ["one name a minute later", { ...HANSONS, start: "2026-12-10T20:01" }, {}],
    ["no name", { ...HANSONS, home: "The Six" }, {}],
    [
      "one team twice",
      { ...GAME, away: GAME.home },
      { film: { away: "Shoresy's Six" } },
    ],
    ["a session", GAME, { film: { away_id: 11 } }],
    ["film taken out", GAME, { film: { state: "withdrawn" } }],
    ["film that ended", GAME, { film: { expires_at: NOW } }],
    [
      "one name, the league's other known from another film",
      HANSONS,
      { films: [{ away: "The Hansons", starts_at: `${NEXT_DAY}:00` }] },
    ],
    [
      "one name, the calendar's other known from another game",
      HANSONS,
      { games: [{ start: NEXT_DAY, home: "Ice Ducks", away: "Hanson Bros" }] },
    ],
    ["two games of one day", GAME, { games: [TURNED] }],
    [
      "one name in two games",
      HANSONS,
      { games: [{ ...GAME, away: "Ice Ducks" }] },
    ],
    ["two films", GAME, { films: [{ sheet: 2 }] }],
  ])(
    "ties nothing: %s",
    async (_, one, { film: own, films = [], games = [] }) => {
      await film(1, own as Record<string, string | number>);
      for (const [i, more] of films.entries())
        await film(2 + i, more as Record<string, string | number>);
      expect((await wants(one, ...games)).games).toEqual([]);
      await hand(one, SHEET, ...games);
      expect(await stored()).toEqual([]);
    },
  );

  it.each<[string, Record<string, string>, () => Promise<unknown>]>([
    [
      "is taken out",
      {},
      () => call("remove", { film: uuid(1), reason: "team_asked" }),
    ],
    [
      "has somebody left out",
      {},
      () =>
        call("leave-out", {
          team: "Hanson Bros",
          number: "17",
          from: "2026-12-01",
          to: null,
          reason: "person_asked",
        }),
    ],
    [
      "ends",
      {},
      async () => {
        vi.setSystemTime(NOW + 2 * DAY);
        await runInDurableObject(lab(), (one) => one.alarm());
      },
    ],
    [
      "goes with its server",
      { server: SERVER, basis: "team" },
      () =>
        (
          exports as unknown as {
            ServerRemoval: { remove(id: string): Promise<unknown> };
          }
        ).ServerRemoval.remove(SERVER),
    ],
  ])("lets the numbers go when the film %s", async (_, more, go) => {
    await film(1, more);
    await hand(GAME, SHEET);
    expect(await stored()).toHaveLength(1);
    await go();
    expect(await stored()).toEqual([]);
    expect(await forTheMac()).toEqual([]);
    expect(await wants(GAME)).toEqual(NONE);
    await hand(GAME, SHEET);
    expect(await stored()).toEqual([]);
  });

  it("lets them go with a saving that broke off", async () => {
    await film(1, { state: "saving" });
    await hand(GAME, SHEET);
    expect(await stored()).toHaveLength(1);
    await call("drop", { film: uuid(1) });
    expect(await stored()).toEqual([]);
  });

  it.each<[string, unknown]>([
    ["a name", { ...SHEET, name: "Shoresy" }],
    [
      "a name for a number",
      { ...SHEET, home: { ...SIX, goalies: ["Sanger"] } },
    ],
    [
      "a number of three digits",
      { ...SHEET, away: { ...BROS, skaters: [100] } },
    ],
    ["one team", { home: SIX }],
  ])("refuses a sheet with %s", async (_, sheet) => {
    await film(1);
    await expect(hand(GAME, sheet as SavedSheet)).rejects.toThrow();
    expect(await stored()).toEqual([]);
  });
});
