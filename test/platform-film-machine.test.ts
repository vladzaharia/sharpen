import {
  env,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { signedIn } from "./session";
import { expectLogs } from "./setup";

const operator = "100000000000000900";
const origin = "https://sharpen.example";
const coordinator = () =>
  (env as unknown as Env).HONE_COORDINATOR.getByName("installation");
const PATH = `${origin}/api/platform/film`;

describe("the operator's film page", () => {
  afterEach(async () => {
    await runInDurableObject(coordinator(), (_, { storage }) =>
      storage.deleteAll(),
    );
  });
  const person = async (id: string) => signedIn({ id, name: "Someone" });
  const write = (
    session: { cookie: string; csrf: string },
    word: string,
    extra: Record<string, string> = {},
    seen = "all",
  ) =>
    SELF.fetch(PATH, {
      method: "POST",
      headers: {
        Cookie: session.cookie,
        Origin: origin,
        "X-CSRF-Token": session.csrf,
        "Content-Type": "application/json",
        ...extra,
      },
      body: JSON.stringify({ word, seen }),
    });
  const read = async (cookie: string) =>
    SELF.fetch(PATH, { headers: { Cookie: cookie } });

  it("answers no one else", async () => {
    const other = await person("100000000000000901");
    // As an address nobody serves answers.
    const unknown = await SELF.fetch(`${origin}/api/nothing-here`, {
      headers: { Cookie: other.cookie },
    });
    expect((await read(other.cookie)).status).toBe(unknown.status);
    expect((await write(other, "none")).status).not.toBe(200);
    expect((await coordinator().machine()).word).toBe("all");
  });

  it("refuses a word that is not listed, and a write from elsewhere", async () => {
    const session = await person(operator);
    expect((await write(session, "some")).status).toBe(400);
    expect(
      (await write(session, "none", { Origin: "https://elsewhere.example" }))
        .status,
    ).toBe(403);
    expect(
      (await write(session, "none", { "X-CSRF-Token": "wrong" })).status,
    ).toBe(403);
    expect((await coordinator().machine()).word).toBe("all");
  });

  const audited = async () =>
    (
      await (env as unknown as Env).WORKSHOPS.getByName(
        "member-directory",
      ).platformAudit()
    )
      .filter((row) => row.action === "film-work")
      .map((row) => [row.operatorId, row.film]);

  it("writes each change in the audit, once", async () => {
    const session = await person(operator);
    await write(session, "games");
    await write(session, "games");
    await write(session, "none", {}, "games");
    await runDurableObjectAlarm(coordinator());
    expect(await audited()).toEqual([
      [operator, { from: "games", to: "none" }],
      [operator, { from: "all", to: "games" }],
    ]);
  });

  it("takes one of two operators who saw the same word", async () => {
    const session = await person(operator);
    const both = await Promise.all([
      write(session, "games"),
      write(session, "none"),
    ]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await audited()).toHaveLength(1);
  });

  it("refuses a stale page, which then shows the new value", async () => {
    const session = await person(operator);
    await write(session, "games");
    const stale = await write(session, "none");
    expect([stale.status, await stale.json()]).toEqual([
      409,
      { error: "This changed since you opened it." },
    ]);
    expect((await coordinator().machine()).word).toBe("games");
  });

  it("saves while the audit is down, and tells it later, once", async () => {
    expectLogs("film_audit_failed");
    await runInDurableObject(coordinator(), async (instance) => {
      const held = instance as unknown as { env: Env };
      const real = held.env;
      held.env = {
        ...real,
        WORKSHOPS: {
          getByName: () => ({
            platformFilmWork: async () => {
              throw new Error("down");
            },
          }),
        },
      } as unknown as Env;
      try {
        expect(await instance.setStopWord("games", "all", operator)).toBe(
          "saved",
        );
      } finally {
        held.env = real;
      }
    });
    expect(await audited()).toEqual([]);
    expect(await runDurableObjectAlarm(coordinator())).toBe(true);
    await runDurableObjectAlarm(coordinator());
    expect(await audited()).toEqual([[operator, { from: "all", to: "games" }]]);
  });

  it("keeps the word and gives it back", async () => {
    const session = await person(operator);
    // Never heard from: nothing to show.
    expect(await (await read(session.cookie)).json()).toMatchObject({
      machine: null,
    });
    await coordinator().work({ state: "free", package: null });
    expect((await write(session, "games")).status).toBe(200);
    expect(await (await read(session.cookie)).json()).toMatchObject({
      machine: { word: "games", failures: [] },
    });
  });

  const choose = (
    session: { cookie: string; csrf: string },
    word: string,
    seen = "itself",
  ) =>
    SELF.fetch(`${PATH}/networks`, {
      method: "POST",
      headers: {
        Cookie: session.cookie,
        Origin: origin,
        "X-CSRF-Token": session.csrf,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ word, seen }),
    });

  it("keeps the word on new networks, audited and refused when out of date", async () => {
    const session = await person(operator);
    const other = await person("100000000000000901");
    expect((await choose(other, "released")).status).not.toBe(200);
    expect((await choose(session, "some")).status).toBe(400);
    // It stands on by themselves from the first day, with no machine either.
    expect(await (await read(session.cookie)).json()).toMatchObject({
      machine: null,
      networks: {
        word: "itself",
        parts: [
          { part: "numbers", learned: false },
          { part: "puck", learned: false },
        ],
      },
    });
    expect((await choose(session, "released")).status).toBe(200);
    expect((await choose(session, "released")).status).toBe(200);
    expect(await (await read(session.cookie)).json()).toMatchObject({
      networks: { word: "released" },
    });
    expect((await choose(session, "itself", "released")).status).toBe(200);
    expect((await choose(session, "released", "released")).status).toBe(409);
    await runDurableObjectAlarm(coordinator());
    const rows = await (env as unknown as Env).WORKSHOPS.getByName(
      "member-directory",
    ).platformAudit();
    expect(
      rows
        .filter((row) => row.action === "networks-word")
        .map((row) => row.film),
    ).toEqual([
      { from: "released", to: "itself" },
      { from: "itself", to: "released" },
    ]);
  });
});
