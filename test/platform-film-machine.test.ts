import { env, runInDurableObject, SELF } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { signedIn } from "./session";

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
      body: JSON.stringify({ word }),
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

  it("writes each change in the audit, once", async () => {
    const session = await person(operator);
    await write(session, "games");
    await write(session, "games");
    await write(session, "none");
    const directory = (env as unknown as Env).WORKSHOPS.getByName(
      "member-directory",
    );
    const rows = (await directory.platformAudit()).filter(
      (row) => row.action === "film-work",
    );
    expect(rows.map((row) => [row.operatorId, row.film])).toEqual([
      [operator, { from: "games", to: "none" }],
      [operator, { from: "all", to: "games" }],
    ]);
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
});
