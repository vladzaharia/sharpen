import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import rules from "../../video/teach/rules.json";
import config from "../cloudflare.config.ts?raw";
import list from "../leagues.json";
import { doors } from "../src/doors";
import { most } from "../src/runner";
import {
  ask,
  at,
  begun,
  bytesOf,
  Courier,
  call,
  EXAM,
  env,
  FILM,
  fail,
  HOUR,
  idle,
  inBucket,
  KEY,
  lab,
  learned,
  MINI,
  NOW,
  PACKAGE,
  Program,
  rows,
  saved,
  sha,
  taken,
  told,
} from "./machine";

describe("the doors of a machine of our own", () => {
  it("answer nobody without its key, and nothing else with it", async () => {
    await saved(1);
    for (const key of [KEY, "m".repeat(42), "m".repeat(31), PACKAGE])
      expect((await ask({}, key)).status).toBe(404);
    expect(await rows("readings")).toEqual([]);
    const status = await at("status", { method: "POST", body: "{}" });
    expect(status.status).toBe(401);
  });

  it("are shut to everybody while no key is set", async () => {
    await saved(1);
    const courier = await begun();
    const { lease, pass } = courier.handed;
    for (const hash of [undefined, "", "m"])
      for (const [path, key] of [
        ["work", MINI],
        [`leases/${lease}/calls?have=`, pass],
      ]) {
        const reply = await doors(
          new Request(`https://lab.test/${path}`, {
            method: path === "work" ? "POST" : "GET",
            headers: { Authorization: `Bearer ${key}`, "X-State": "working" },
            ...(path === "work" && { body: "{}" }),
          }),
          { ...env, LAB_MINI_KEY_HASH: hash },
        );
        expect(reply.status).toBe(404);
      }
  });

  it("open a lease only with its own pass", async () => {
    await saved(1);
    const courier = await taken();
    const other = new Courier({ ...courier.handed, pass: MINI }, new Program());
    expect((await other.begin()).status).toBe(404);
    expect((await courier.begin()).status).toBe(200);
  });
});

describe("a reading", () => {
  it("says nothing of a length that was measured", async () => {
    await saved(1);
    await runInDurableObject(lab(), (_, state) => {
      state.storage.sql.exec(`UPDATE files SET piece_length = 4500`);
    });
    const courier = await begun();
    await courier.until(() => !!courier.program.order);
    expect(courier.program.order).toHaveProperty("whole.0.seconds", 4500);
    expect(courier.program.order).not.toHaveProperty("whole.0.nominal");
  });

  it("goes to the machine, and what it made lies beside the film", async () => {
    const film = await saved(1);
    const courier = await begun();
    const { program } = courier;
    await courier.until(() => !!program.order);
    expect(Buffer.concat(program.given)).toEqual(Buffer.from(FILM));
    expect(program.heads).toEqual([
      {
        "X-Hone-Object": await sha(FILM),
        "X-Hone-At": "0",
        "X-Hone-Last": "1",
      },
    ]);
    expect(program.order).toMatchObject({
      level: "own",
      kind: "game",
      recordOnly: true,
      endsAt: 4500,
      whole: [
        {
          file: 0,
          bytes: FILM.length,
          sha256: await sha(FILM),
          offset: 0,
          seconds: 4500,
          // Nobody measured a film of the Mac.
          nominal: true,
        },
      ],
      keep: ["numbers", "puck"],
    });
    // Nobody is named in an order, also no team.
    expect(JSON.stringify(program.order)).not.toMatch(/Shoresy|Hanson/);
    // It says something at least every six minutes.
    for (let n = 1; n <= 6; n++) {
      vi.setSystemTime(NOW + (n * HOUR) / 12);
      await courier.turn();
    }
    await program.finish();
    await courier.over();
    const kept = (await rows("files")).filter(({ kind }) => kind === "kept");
    expect(kept).toMatchObject([
      { name: "numbers-0.tar", film_id: film },
      { name: "puck.npz", film_id: film },
    ]);
    for (const { id, name } of kept) {
      const object = await env.FILMS.get(`${film}/${id}`);
      expect(await object?.bytes()).toEqual(program.files[`${name}`]);
    }
    // Nothing of the way there is left.
    expect((await inBucket()).length).toBe(3);
    expect(told).toEqual([
      { event: "lessons_kept", game: "1", minutes: 30, mb: 0 },
    ]);
    // Read once is read.
    await idle();
    expect(await rows("log")).toMatchObject([
      { action: "open", reason: "train", film_id: film },
    ]);
    const over = await courier.begin();
    expect(over.status).toBe(410);
    // The machine knows by this that its work arrived.
    expect(over.headers.get("X-Delivered")).toBe("1");
  });

  it("begins with what teaches, the oldest first, and one at a time", async () => {
    const exam = await saved(EXAM, "2026-12-01");
    const later = await saved(2, "2026-12-09");
    const first = await saved(1, "2026-12-08");
    for (const film of [first, later, exam]) {
      const courier = await begun();
      const open = (await rows("readings")).filter(({ runner }) => runner);
      expect(open).toMatchObject([{ film_id: film }]);
      await courier.program.finish();
      await courier.over();
    }
    await idle();
    expect((await rows("log")).map(({ reason }) => reason)).toEqual([
      "train",
      "train",
      "test",
    ]);
  });

  it("is offered again to a question that is repeated, and never twice", async () => {
    await saved(1);
    await saved(2);
    const [one, two] = [await taken(), await taken()];
    expect(two.handed.lease).toBe(one.handed.lease);
    expect((await one.begin()).status).toBe(404);
    expect((await two.begin()).status).toBe(200);
    expect(await rows("readings")).toHaveLength(1);
    const both = await Promise.all([ask(), ask()]);
    expect(both.map(({ status }) => status)).toEqual([204, 204]);
    expect(await rows("readings")).toHaveLength(1);
  });

  it("goes on after a restart of the store in the middle", async () => {
    await saved(1);
    const courier = await begun();
    await courier.until(() => courier.program.given.length === 1);
    await courier.restart();
    await courier.until(() => !!courier.program.order);
    await courier.program.finish();
    await courier.turn();
    await courier.turn();
    await courier.restart();
    await courier.over();
    expect(courier.program.given).toHaveLength(1);
    expect((await inBucket()).length).toBe(3);
    expect(await rows("readings")).toMatchObject([{ tries: 0, read_at: NOW }]);
  });

  it("counts its end once, however often it is told", async () => {
    await saved(1);
    const courier = await begun();
    await courier.program.finish();
    await courier.over();
    const id = courier.runner.id.toString();
    await lab().over(id, { end: "failed", why: "program" });
    await lab().over(id, { end: "done" });
    expect(await rows("readings")).toMatchObject([{ tries: 0, read_at: NOW }]);
    expect(told).toHaveLength(1);
    expect((await inBucket()).length).toBe(3);
  });

  it("keeps no file whose hash is another", async () => {
    const film = await saved(1);
    const courier = await begun();
    await courier.program.finish();
    courier.program.files["puck.npz"] = bytesOf("PUCK of a drawn game");
    await courier.over();
    expect(told).toMatchObject([{ event: "lessons_failed", game: "1" }]);
    expect((await rows("files")).map(({ kind }) => kind)).toEqual(["film"]);
    expect(await inBucket(film)).toHaveLength(1);
  });

  it("rests after three failed tries, until there is another film program", async () => {
    await saved(1);
    for (let n = 0; n < 3; n++) await fail();
    await idle();
    expect(told).toEqual(
      Array(3).fill({ event: "lessons_failed", game: "1", why: "no_ice" }),
    );
    expect(await rows("nights")).toMatchObject([{ idle_why: "resting" }]);
    // Nothing can be done about it, so nothing is said to be stuck.
    expect(await learned()).toMatchObject({ stuck: null, why: "resting" });
    await runInDurableObject(lab(), (_, state) => {
      state.storage.sql.exec(`UPDATE readings SET package = 'older'`);
    });
    await taken();
  });

  it("tells of the failed tries where only some films lack a map", async () => {
    await saved(1, "2026-12-03", 6);
    await saved(2);
    for (let n = 0; n < 3; n++) await fail();
    await idle();
    expect(await learned()).toMatchObject({ why: "resting" });
  });

  it("rests from a rink known to have no map, and holds up no other", async () => {
    await saved(1, "2026-12-03", 6);
    await idle();
    expect(await rows("nights")).toMatchObject([{ idle_why: "no_map" }]);
    // No failure: nothing was tried.
    expect(await learned()).toMatchObject({ stuck: null, why: "no_map" });
    const film = await saved(2);
    await taken();
    expect(await rows("readings")).toMatchObject([{ film_id: film }]);
  });

  it("comes after the films that were never tried, once it failed", async () => {
    const first = await saved(1, "2026-12-03");
    const second = await saved(2);
    await fail();
    expect(await rows("readings")).toMatchObject([
      { film_id: first, tries: 1 },
    ]);
    await taken();
    expect(await rows("readings")).toContainEqual(
      expect.objectContaining({ film_id: second }),
    );
  });

  it("is not the film's fault when the machine is wanted, and comes twice a night", async () => {
    await saved(1);
    for (let n = 0; n < 2; n++) {
      const courier = await begun();
      await courier.end("busy");
      await courier.over();
    }
    await idle();
    expect(await rows("readings")).toMatchObject([{ tries: 0, cuts: 2 }]);
    vi.setSystemTime(NOW + 24 * HOUR);
    await taken();
  });

  it("is cut, and no fault of the film, when the machine is not heard any more", async () => {
    await saved(1);
    const courier = await begun();
    vi.setSystemTime(NOW + HOUR / 4);
    await courier.over();
    expect(told).toEqual([]);
    expect(await rows("readings")).toMatchObject([{ tries: 0, cuts: 1 }]);
    const cut = await courier.begin();
    expect(cut.status).toBe(410);
    expect(cut.headers.has("X-Delivered")).toBe(false);
    await taken();
  });

  it("lets a film rest that silences the machine for three nights", async () => {
    await saved(1);
    for (const night of [0, 1, 2]) {
      expect(told.filter(({ event }) => event === "lessons_failed")).toEqual(
        [],
      );
      vi.setSystemTime(NOW + night * 24 * HOUR);
      for (let n = 0; n < (night < 2 ? 2 : 1); n++) {
        const courier = await begun();
        vi.setSystemTime(Date.now() + HOUR / 4);
        await courier.over();
      }
    }
    expect(told.filter(({ event }) => event === "lessons_failed")).toEqual([
      { event: "lessons_failed", game: "1", why: "silent" },
    ]);
    vi.setSystemTime(NOW + 3 * 24 * HOUR);
    await idle();
  });

  it("hands over a film in pieces, and says which is the last", async () => {
    await saved(1);
    const whole = most.given;
    most.given = 8;
    try {
      const courier = await begun();
      const { program } = courier;
      await courier.until(() => !!program.order);
      expect(program.given).toEqual([
        FILM.slice(0, 8),
        FILM.slice(8, 16),
        FILM.slice(16),
      ]);
      const head = { "X-Hone-Object": await sha(FILM) };
      expect(program.heads).toMatchObject([
        { ...head, "X-Hone-At": "0" },
        { ...head, "X-Hone-At": "8" },
        { ...head, "X-Hone-At": "16", "X-Hone-Last": "1" },
      ]);
      expect(program.heads.filter((one) => "X-Hone-Last" in one)).toHaveLength(
        1,
      );
    } finally {
      most.given = whole;
    }
  });

  it("takes a large file in several pieces, also after a restart in the middle", async () => {
    const film = await saved(1);
    const courier = await begun();
    const { program } = courier;
    const large = new Uint8Array(3 * 1024 ** 2 + 5).map((_, n) => n % 251);
    program.files["numbers-0.tar"] = large;
    program.pieces = 2;
    await courier.until(() => !!program.order);
    await program.finish();
    courier.cutAt = "/made/numbers-0.tar";
    await courier.over();
    expect(courier.cutAt).toBeUndefined();
    const kept = (await rows("files")).filter(({ kind }) => kind === "kept");
    const [{ id } = {}] = kept.filter(({ name }) => name === "numbers-0.tar");
    const object = await env.FILMS.get(`${film}/${id}`);
    expect(await sha((await object?.bytes()) as Uint8Array)).toBe(
      await sha(large),
    );
    expect((await inBucket()).length).toBe(3);
    expect(await rows("readings")).toMatchObject([{ tries: 0, read_at: NOW }]);
  });

  it("fails without a file for each part", async () => {
    await saved(1);
    const courier = await begun();
    delete courier.program.files["numbers-0.tar"];
    courier.program.files["numbers.json"] = bytesOf("[]");
    await courier.program.finish();
    await courier.over();
    expect(told).toEqual([
      { event: "lessons_failed", game: "1", why: "files" },
    ]);
    expect((await inBucket()).length).toBe(1);
  });

  it("is not of a game or a day that the rules name later", async () => {
    await saved(1);
    await saved(2, "2026-12-11");
    rules.never.push("1");
    rules.neverDays.push("2026-12-11");
    try {
      await idle();
      expect(await rows("readings")).toEqual([]);
      expect((await learned()).stuck).toBeNull();
      rules.never.pop();
      const courier = await begun();
      await courier.until(() => !!courier.program.order);
      await courier.program.finish();
      rules.never.push("1");
      await courier.over();
    } finally {
      rules.never.splice(rules.never.indexOf("1"), 1);
      rules.neverDays.pop();
    }
    expect((await inBucket()).length).toBe(2);
    expect(await rows("readings")).toMatchObject([{ tries: 0, read_at: null }]);
  });

  it("does not hold up the others when its order cannot be sent", async () => {
    await saved(1, "2026-12-08", 3);
    const next = await saved(2, "2026-12-09");
    const at = list.sheets.findIndex(({ id }) => id === 3);
    const gone = list.sheets.splice(at, 1);
    try {
      // Three questions end a try, and two tries a night are all it gets.
      for (let n = 0; n < 6; n++) expect((await ask()).status).not.toBe(200);
      await taken();
    } finally {
      list.sheets.splice(at, 0, ...gone);
    }
    expect(
      (await rows("readings")).filter(({ runner }) => runner),
    ).toMatchObject([{ film_id: next }]);
  });

  it("gives way when its film loses its side before it began", async () => {
    const first = await saved(1, "2026-12-08");
    const next = await saved(2, "2026-12-09");
    const courier = await taken();
    await runInDurableObject(lab(), (_, state) => {
      state.storage.sql.exec(`DELETE FROM sides WHERE film_id = ?`, first);
    });
    await idle();
    await courier.over();
    await taken();
    expect(
      (await rows("readings")).filter(({ runner }) => runner),
    ).toMatchObject([{ film_id: next }]);
  });

  it("deletes later what a write that was cut off left of a film taken out", async () => {
    const film = await saved(1);
    const courier = await begun();
    courier.program.pieces = 2;
    await courier.program.finish();
    courier.cutAt = "/made/numbers-0.tar";
    await courier.until(() => !courier.cutAt);
    const [{ id } = {}] = (await rows("files")).filter(
      ({ kind }) => kind === "kept",
    );
    await call("remove", { film, reason: "team_asked" });
    await courier.over();
    expect(await inBucket()).toEqual([]);
    await env.FILMS.put(`${film}/${id}`, "late");
    vi.setSystemTime(NOW + HOUR / 4);
    await runDurableObjectAlarm(courier.runner);
    expect(await inBucket()).toEqual([]);
  });

  it("ends when its film is taken out, and leaves nothing", async () => {
    const film = await saved(1);
    const courier = await begun();
    await courier.until(() => !!courier.program.order);
    await courier.program.finish();
    await courier.turn();
    await courier.turn();
    expect((await inBucket(film)).length).toBeGreaterThan(1);
    await call("remove", { film, reason: "team_asked" });
    expect(
      (
        await courier.door("calls?have=", {
          headers: { "X-State": "working" },
        })
      ).status,
    ).toBe(410);
    await courier.over();
    expect(await inBucket()).toEqual([]);
    expect((await rows("files")).filter(({ kind }) => kind === "kept")).toEqual(
      [],
    );
    await idle();
  });

  it("costs no try when the disk was full", async () => {
    await saved(1);
    const courier = await begun();
    await courier.until(() => !!courier.program.order);
    courier.program.status = { state: "failed", error: "whole_disk" };
    await courier.until(async () => !(await rows("readings"))[0]?.runner);
    expect(await rows("readings")).toMatchObject([{ tries: 0, cuts: 1 }]);
  });

  it("is counted when its film is more than the program takes", async () => {
    await saved(1);
    await runInDurableObject(lab(), (_, state) => {
      state.storage.sql.exec(`UPDATE files SET bytes = 9000000000`);
    });
    expect((await learned()).exceptions).toContainEqual({
      what: "long",
      films: 1,
    });
  });

  it("is of league film alone, each for its own side", async () => {
    const film = await saved(1);
    const run = (query: string, ...values: string[]) =>
      runInDurableObject(lab(), (_, state) => {
        state.storage.sql.exec(query, ...values);
      });
    // Another side's purpose, then one for scouting that has no side.
    const [side] = await rows("sides");
    await run(`UPDATE films SET purpose = 'test' WHERE id = ?`, film);
    await idle();
    await run(`UPDATE films SET purpose = 'scouting' WHERE id = ?`, film);
    await run(`DELETE FROM sides WHERE film_id = ?`, film);
    await idle();
    expect(await rows("readings")).toEqual([]);
    // With its side again, a film for scouting teaches as well.
    await run(
      `INSERT INTO sides (film_id, numbers, puck) VALUES (?, ?, ?)`,
      film,
      side?.numbers as string,
      side?.puck as string,
    );
    await taken();
  });
});

describe("the night", () => {
  it("is from 1 to 7, for the film program that is online", async () => {
    await saved(1);
    for (const [now, more] of [
      [NOW - 2 * HOUR, {}],
      [NOW + 5 * HOUR, {}],
      [NOW, { state: "busy" }],
      [NOW, { package: null }],
    ] as const) {
      vi.setSystemTime(now);
      expect((await ask(more)).status).toBe(204);
    }
    expect(await rows("nights")).toEqual([]);
    // Too late for a whole reading.
    vi.setSystemTime(NOW + 4.5 * HOUR);
    await idle();
    expect(await rows("nights")).toMatchObject([{ idle_why: "no_time" }]);
  });

  it("says that the machine has another film program, until it has this one", async () => {
    const other = { package: "b".repeat(64) };
    await ask(other);
    expect(await rows("nights")).toMatchObject([{ idle_why: "behind" }]);
    expect(await learned()).toMatchObject({ why: "behind" });
    // Nothing to read is what the updated machine hears.
    await idle();
    expect(await learned()).toMatchObject({ why: "no_film" });
    await ask(other);
    await saved(1);
    await taken();
    expect(await rows("nights")).toMatchObject([{ idle_why: null }]);
    expect(await learned()).not.toHaveProperty("why");
  });

  it("is told in one line when it is over", async () => {
    await saved(1);
    const courier = await begun();
    vi.setSystemTime(NOW + 60_000);
    await courier.program.finish();
    await courier.over();
    await idle();
    told.length = 0;
    vi.setSystemTime(NOW + 5 * HOUR);
    await runDurableObjectAlarm(lab());
    await runDurableObjectAlarm(lab());
    expect(told).toEqual([
      {
        event: "night_over",
        films: 1,
        turns: 0,
        minutes: 1,
        given_back: 0,
        idle_why: "no_film",
      },
    ]);
  });
});

describe("without a key for a machine of our own", () => {
  it("goes out all the same", () => {
    // `cf deploy` refuses a secret that is named and was never set.
    expect(config).not.toMatch(/LAB_MINI_KEY_HASH: bindings/);
  });

  it("says so in the log once a day, and still answers the app", async () => {
    await runInDurableObject(lab(), async (store) => {
      const its = store as unknown as { env: typeof env };
      its.env = { ...its.env, LAB_MINI_KEY_HASH: undefined };
      expect((await store.learned()).stuck).toBeNull();
      await store.learned();
      expect(told).toEqual([{ event: "no_key" }]);
      vi.setSystemTime(NOW + 24 * HOUR);
      await store.learned();
      expect(told).toHaveLength(2);
    });
  });

  it("says nothing of it when there is one", async () => {
    await learned();
    expect(told).toEqual([]);
  });
});

/** No network of a part was entered in these tests, so none can be taught. */
const NOT_ENTERED = ["numbers", "puck"].map((part) => ({
  what: "empty",
  part,
}));

describe("what the app sees", () => {
  it("is numbers alone, and since when film waits", async () => {
    expect(await learned()).toEqual({
      night: null,
      exceptions: NOT_ENTERED,
      beside: [],
      stuck: null,
    });
    await saved(1);
    await saved(2);
    expect((await learned()).stuck).toBe(NOW);
    const courier = await begun();
    vi.setSystemTime(NOW + 60_000);
    await courier.program.finish();
    await courier.over();
    expect(await learned()).toEqual({
      night: {
        until: NOW + 5 * HOUR,
        films: 1,
        gaveWay: 0,
        teaching: [],
      },
      exceptions: NOT_ENTERED,
      beside: [],
      stuck: NOW + 60_000,
    });
  });
});
