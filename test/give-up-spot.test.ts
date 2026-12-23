import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { teamModule } from "../src/team/module";
import { guildId, interaction, userId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const HOUR = 3600;
const role = "100000000000000031";
const member = {
  user: { id: userId, username: "Skater" },
  roles: [role],
  permissions: "0",
};
const nowSeconds = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) => run(state.storage.sql));

let made = 0;
const game = (inHours: number) =>
  inServer((sql) => {
    const id = `g${++made}`;
    const startsAt = nowSeconds() + inHours * HOUR;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Northshore', 'manual', 'scheduled', 0, 0)`,
      id,
      startsAt,
      startsAt + HOUR,
    );
    return id;
  });
const lineup = (id: string, slot = "L1C") =>
  inServer((sql) =>
    sql.exec(
      "INSERT OR REPLACE INTO rosters (game_id, state, published_slots, updated_at) VALUES (?, 'published', ?, 0)",
      id,
      JSON.stringify([{ slot, personId: "me" }]),
    ),
  );
const answer = (id: string, status: string, person = "me") =>
  inServer((sql) =>
    sql.exec(
      "INSERT OR REPLACE INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, ?, ?, 'card', ?, 1, 1)",
      id,
      person,
      status,
      person,
    ),
  );
const answers = () =>
  inServer((sql) =>
    Object.fromEntries(
      sql
        .exec<{ game_id: string; status: string }>(
          "SELECT game_id, status FROM availability WHERE person_id = 'me'",
        )
        .toArray()
        .map((row) => [row.game_id, row.status]),
    ),
  );
/** The reply, with a view that is queued to be drawn afterwards. */
const sent = async (body: Parameters<typeof interaction>[0]) => {
  const reply = await workshop().handle(interaction({ member, ...body }));
  const queued = await inServer((sql) =>
    sql.exec("SELECT * FROM replies ORDER BY rowid DESC LIMIT 1").toArray(),
  );
  return JSON.stringify([reply, queued]);
};
const message = { id: "100000000000000050", flags: 64 };
const click = (custom_id: string, values?: string[]) =>
  sent({ type: 3, message, data: { custom_id, values } });
/** The custom id of the question's own button. */
const asked = (reply: string, action: "give-up" | "keep-spots") => {
  const found = new RegExp(`tm:me:[^:"]+:${action}`).exec(reply)?.[0];
  if (!found) throw new Error(`No ${action} in ${reply}`);
  return found;
};

beforeEach(async () => {
  made = 0;
  await runInDurableObject(workshop(), async (_, state) => {
    const sql = state.storage.sql;
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Ice Owls')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      role,
    );
    sql.exec("INSERT INTO people (id, name) VALUES ('me', 'Skater')");
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'me', ?)",
      userId,
      JSON.stringify([role]),
    );
    state.storage.kv.put("guild-id", guildId);
  });
});

describe("the two games of a clash", () => {
  const two = async () => {
    const first = await game(24);
    const second = await game(25);
    await answer(first, "in");
    await answer(second, "in");
    return [first, second] as const;
  };

  it("leaves the other game alone when the pressed one is refused", async () => {
    const first = await game(-1);
    const second = await game(1);
    await answer(second, "in");
    expect(await click(`tm:game:${first}:in-other:${second}`)).toContain(
      "not saved",
    );
    expect(await answers()).toEqual({ g2: "in" });
  });

  it("asks before the published spot of the other game, then drops it once", async () => {
    const [first, second] = await two();
    await lineup(second);
    const reply = await click(`tm:game:${first}:in-other:${second}`);
    expect(reply).toContain("Give up your spot?");
    expect(reply).toContain("You're in the lineup for ");
    expect(reply).toContain("In on ");
    expect(await answers()).toEqual({ g1: "in", g2: "in" });
    const leave = asked(reply, "give-up");
    const [a, b] = await Promise.all([click(leave), click(leave)]);
    expect(a).toContain("Out on ");
    expect(b).toContain("Out on ");
    expect(await answers()).toEqual({ g1: "in", g2: "out" });
  });

  it("says the other game is kept", async () => {
    const [first, second] = await two();
    await lineup(second);
    const reply = await click(`tm:game:${first}:in-other:${second}`);
    expect(await click(asked(reply, "keep-spots"))).toContain(
      "You're still in on ",
    );
    expect(await answers()).toEqual({ g1: "in", g2: "in" });
  });

  it("does not give away a place others wait for", async () => {
    const [first, second] = await two();
    await inServer((sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('w', 'Waiter')");
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at, wait_seq) VALUES (?, 'w', 'in', 'card', 'w', 1, 1, 1)",
        second,
      );
    });
    const reply = await click(`tm:game:${first}:in-other:${second}`);
    expect(reply).toContain("Others are waiting for ");
    expect(await answers()).toEqual({ g1: "in", g2: "in" });
  });

  it("asks one question for Neither, naming both published games", async () => {
    const [first, second] = await two();
    await lineup(first);
    await lineup(second);
    const reply = await click(`tm:game:${first}:out-other:${second}`);
    expect(reply).toMatch(/You're in the lineup for .+ and /);
    expect(await answers()).toEqual({ g1: "in", g2: "in" });
    await click(asked(reply, "give-up"));
    expect(await answers()).toEqual({ g1: "out", g2: "out" });
  });

  it("saves the free game of Neither and asks about the published one", async () => {
    const [first, second] = await two();
    await lineup(second);
    const reply = await click(`tm:game:${first}:out-other:${second}`);
    expect(reply).toContain("Give up your spot?");
    expect(reply).toContain("Out on ");
    expect(await answers()).toEqual({ g1: "out", g2: "in" });
  });
});
