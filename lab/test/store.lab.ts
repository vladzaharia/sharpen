import {
  env as bound,
  reset,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import rules from "../bucket-rules.json";
import list from "../leagues.json";
import type { Env } from "../src/index";
import { KEEP_DAYS } from "../src/lab";
import { KINDS } from "../src/shape";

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
  role: "training",
  ...more,
});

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
      { game: game(1, { role: "both" }) },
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

  it("saves nothing before the first day", async () => {
    vi.setSystemTime(Date.parse("2026-12-28T07:59:59Z"));
    expect(await call("begin", { game: game(1) })).toMatchObject({
      error: "too_early",
    });
    vi.setSystemTime(Date.parse("2026-12-28T08:00:00Z"));
    expect((await call("begin", { game: game(1) })).status).toBe(200);
  });
});

describe("the index", () => {
  it("lists a film with its end date, and no name of a person", async () => {
    const { film, file } = await saved(1);
    const status = await call("status");
    expect(status.films).toEqual([
      {
        id: film,
        game: "kraken:1",
        league: "kraken",
        division: "3216",
        season: "778",
        sheet: 1,
        start: "2026-12-10T20:00:00",
        end: "2026-12-10T21:15:00",
        home: "Shoresy's Six",
        away: "Hanson Bros",
        role: "training",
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

  it("keeps a game's use for good", async () => {
    await saved(1, { role: "test" });
    expect(
      await call("begin", { game: game(1, { role: "training" }) }),
    ).toMatchObject({ status: 409, error: "saved" });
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
      JSON.stringify({ film, file, reason: "label" }),
    );
    expect(await opened.text()).toBe("film of a drawn game");
    expect(await call("open", { film, file, reason: "a name" })).toMatchObject({
      error: "bad_request",
    });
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
    vi.setSystemTime(NOW + DAY);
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
      "kraken:2",
      "kraken:3",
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
    ).toMatchObject({ known: false, removed: [] });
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

    // Not done while a copy is on the Mac, however often it is asked for.
    expect(await removeServer(server)).toEqual({
      done: false,
      deleted: KINDS.length + 2,
      left: 1,
    });
    expect(await inBucket()).toEqual(kept);
    expect(await removeServer(server)).toEqual({
      done: false,
      deleted: 0,
      left: 1,
    });
    await call("gone", { files: [copy] });
    const nothing = { done: true, deleted: 0, left: 0 };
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
      left: 0,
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
});
