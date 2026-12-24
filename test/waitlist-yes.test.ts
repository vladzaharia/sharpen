/**
 * A yes on a full game is a place on the waitlist. This walks the places that write a player's
 * own answer back to them, with every seat taken: a new one belongs in the walk.
 */
import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { answer } from "../src/team/availability";
import { teamModule } from "../src/team/module";
import { saveGameSettings } from "../src/team/settings";
import { guildId, interaction, userId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
const role = "100000000000000031";
const member = {
  user: { id: userId, username: "Skater" },
  roles: [role],
  permissions: "0",
};
/** A yes that says nothing of the seat it waits for. */
const BARE_YES =
  /You(’|')re (still )?in\b|You are (still )?in\b|In for all|In saved|"In on |\bIn on |\. In[".,\\]|marked you In\. /;
const nowSeconds = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    state.storage.transactionSync(() => run(state.storage.sql)),
  );

let made = 0;
/** A game whose one skater seat another player holds. */
const fullGame = (inDays: number) =>
  inServer((sql) => {
    const id = `g${++made}`;
    const startsAt = nowSeconds() + Math.round(inDays * DAY);
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Northshore', 'manual', 'scheduled', 0, 0)`,
      id,
      startsAt,
      startsAt + 3600,
    );
    answer(
      sql,
      { personId: "other", rank: () => "player", onTeam: () => true },
      nowSeconds() - 2 * DAY,
      { gameId: id, status: "in" },
    );
    return id;
  });

const press = async (action: string, subject = "-", values?: string[]) => {
  const reply = await workshop().handle(
    interaction({
      member,
      type: 3,
      message: { id: "100000000000000050", flags: 64 },
      data: { custom_id: `tm:me:${subject}:${action}`, values },
    }),
  );
  // A view with a picture is queued and drawn afterwards.
  const queued = await inServer((sql) =>
    sql.exec("SELECT * FROM replies ORDER BY rowid DESC LIMIT 1").toArray(),
  );
  return JSON.stringify([reply, queued]);
};
/** The words a press answers with: they name the seat it waits for, and never a bare yes. */
const waits = async (...pressed: Parameters<typeof press>) => {
  const said = await press(...pressed);
  expect(said, pressed[0]).toMatch(/Waitlist, 1st|1st on the waitlist/);
  expect(said, pressed[0]).not.toMatch(BARE_YES);
  return said;
};
const moved = (id: string) =>
  inServer((sql) => {
    sql.exec("UPDATE availability SET set_at = set_at - 60");
    sql.exec(
      "UPDATE games SET previous_starts_at = starts_at, starts_at = starts_at + 2700, ends_at = ends_at + 2700, moved_at = ? WHERE id = ?",
      nowSeconds() - 30,
      id,
    );
  });

beforeEach(async () => {
  made = 0;
  await inServer((sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Ice Owls')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      role,
    );
    sql.exec("INSERT INTO people (id, name) VALUES ('me', 'Skater')");
    sql.exec("INSERT INTO people (id, name) VALUES ('other', 'Other')");
    for (const [discord, person] of [
      [userId, "me"],
      ["100000000000000045", "other"],
    ])
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        person,
        JSON.stringify([role]),
      );
    saveGameSettings(sql, "t1", { max_skaters: 1 });
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
  });
});

describe("a yes on a full game", () => {
  it("is a place on the waitlist on Next and Calendar", async () => {
    const id = await fullGame(2);
    await waits("next-in", id);
    await waits("next");
    await waits("calendar");
    await waits("night", "-", [id]);
    await waits("night-in", id);
  });

  it("stays one after the game moved, and a Maybe is asked as a Maybe", async () => {
    const id = await fullGame(2);
    await press("next-in", id);
    await moved(id);
    expect(await waits("next")).toContain("Still in?");
    await press("next-maybe", id);
    await moved(id);
    const asked = await press("next");
    expect(asked).toContain("Still maybe?");
    expect(asked).not.toContain("Still in?");
  });

  it("is not counted as In by In for all", async () => {
    await fullGame(2);
    await fullGame(3);
    const last = await fullGame(4);
    const said = await waits("all-in", last);
    expect(said).toContain("on the waitlist for all 3");
    expect(said).not.toContain("In for 3");
  });

  it("is the waitlist on the next game's line after a game", async () => {
    await fullGame(-0.1);
    const next = await fullGame(2);
    await press("night-in", next);
    await waits("next");
  });
});
