import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { Temporal } from "@js-temporal/polyfill";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { readDay } from "../src/discord/views/calendar";
import { DEFAULT_CHOICES, linkAccount } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { subCandidates } from "../src/team/subs";
import { timeAwaySchema } from "../src/team/time-away";
import { guildId, interaction, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
const role = "100000000000000031";
const second = "100000000000000032";
const member = {
  user: { id: userId, username: "Skater" },
  roles: [role, second],
  permissions: "0",
};
const nowSeconds = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) => run(state.storage.sql));

const seed = () =>
  runInDurableObject(workshop(), async (_, state) => {
    const sql = state.storage.sql;
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Ice Owls')");
    sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Barn Owls')");
    for (const team of ["t1", "t2"])
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        team === "t1" ? role : second,
      );
    sql.exec("INSERT INTO people (id, name) VALUES ('me', 'Skater')");
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'me', ?)",
      userId,
      JSON.stringify([role, second]),
    );
    state.storage.kv.put("guild-id", guildId);
  });

let made = 0;
const game = (inDays: number, team = "t1") =>
  inServer((sql) => {
    const id = `g${++made}`;
    const startsAt = nowSeconds() + inDays * DAY;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Northshore', 'manual', 'scheduled', 0, 0)`,
      id,
      team,
      startsAt,
      startsAt + 3600,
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
const statuses = () =>
  inServer((sql) =>
    sql
      .exec<{ game_id: string; status: string; source: string }>(
        "SELECT game_id, status, source FROM availability ORDER BY game_id",
      )
      .toArray(),
  );

beforeEach(async () => {
  made = 0;
  await seed();
});

describe("private views", () => {
  it("opens each view from its address alone with no nights", async () => {
    expect(await press("next")).toContain("No games yet");
    expect(await press("calendar")).toContain("No games yet");
    expect(await press("everything")).toContain("Everything of yours");
  });

  it("shows the rink and, when known, the locker room", async () => {
    const id = await game(2);
    await inServer((sql) =>
      sql.exec("UPDATE games SET rink = 'Kraken Iceplex' WHERE id = ?", id),
    );
    const bare = await press("next");
    expect(bare).toContain("Kraken Iceplex");
    expect(bare).not.toContain("Locker room");
    await inServer((sql) =>
      sql.exec("UPDATE games SET locker_room = 'LR5' WHERE id = ?", id),
    );
    expect(await press("next")).toContain("Locker room 5");
  });

  it("gives a Captain Manage in Everything, and nobody else", async () => {
    // Team names as one word each: the rules read a list of choices as copy.
    await inServer((sql) => {
      sql.exec("UPDATE teams SET name = 'Owls' WHERE id = 't1'");
      sql.exec("UPDATE teams SET name = 'Hawks' WHERE id = 't2'");
    });
    expect(await press("everything")).not.toContain('"manage"');
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES ('t1', 'me', 'captain', 'test', 0)",
      ),
    );
    expect(await press("everything")).toContain('"manage"');
    expect(await press("open-view", "-", ["manage"])).toContain(
      "tm:me:t1:own-game",
    );
  });

  it.each([
    ["manage", "Only a Captain or an Alternate can answer for others"],
    ["own-game", "That button is out of date"],
    ["team-words", "That button is out of date"],
  ])(
    "refuses an old %s of somebody who writes for no team any more",
    async (action, words) => {
      const reply = await press(action, "t1");
      expect(reply).toContain(words);
      expect(reply).not.toContain('"components":[]');
    },
  );

  it("asks about one night, then deals three together", async () => {
    await game(2);
    expect(await press("next")).toContain("In or out?");
    await game(3, "t2");
    await game(4);
    const next = await press("next");
    expect(next).toContain("3 nights to answer");
    expect(next).toContain("In for all 3");
    await press("all-in", /tm:me:([^:"]+):all-in/.exec(next)?.[1]);
    expect((await statuses()).map((one) => one.status)).toEqual([
      "in",
      "in",
      "in",
    ]);
  });

  it("lists a night he subs for another club", async () => {
    await inServer((sql) =>
      sql.exec("INSERT INTO teams (id, name) VALUES ('t3', 'Puddle Ducks')"),
    );
    const id = await game(2, "t3");
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('a1', ?, 'skater', 'all', 'filled', 'test', 0)",
        id,
      );
      sql.exec(
        "INSERT INTO sub_ask_people (ask_id, person_id, seq, state) VALUES ('a1', 'me', 0, 'accepted')",
      );
    });
    expect(await press("calendar")).toContain("sub for the Puddle Ducks");
    expect(await press("night", "-", [id])).toContain(
      "You sub for the Puddle Ducks",
    );
  });

  it("saves the answer pressed on Next", async () => {
    const id = await game(2);
    await press("next-maybe", id);
    expect(await statuses()).toMatchObject([{ game_id: id, status: "maybe" }]);
  });

  it("lists 30 nights of two clubs and opens one", async () => {
    for (let day = 1; day <= 30; day++) await game(day, day % 2 ? "t1" : "t2");
    const calendar = await press("calendar");
    expect(calendar).toContain("Next 25 nights, 25 to answer");
    expect(calendar).toContain("Time away");
    expect(await press("night", "-", ["g2"])).toContain("In or out?");
  });
});

describe("a night's heading", () => {
  it("is at most 60 characters, however long the names are", async () => {
    const id = await game(2);
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET opponent = ?, rink = ? WHERE id = ?",
        "Northshore narwhals from across the water",
        "Lower mainland community ice centre, rink 2",
        id,
      ),
    );
    const reply = await press("night", "-", [id]);
    const heading = /### ([^"]*?)(?=\\n|")/.exec(reply)?.[1] ?? "";
    const read = heading.replace(/\\+(?=\W)/g, "");
    expect(read).toContain("In or out?");
    expect(read).toContain("vs Northshore");
    expect([...read].length).toBeLessThanOrEqual(60);
  });
});

describe("presses that race or come late", () => {
  it("saves one answer when In is pressed twice at once", async () => {
    const id = await game(2);
    await Promise.all([press("next-in", id), press("next-in", id)]);
    expect(await statuses()).toEqual([
      { game_id: id, status: "in", source: "card" },
    ]);
  });

  it("keeps both answers when two are pressed at once in different views", async () => {
    const one = await game(2);
    const two = await game(3);
    await Promise.all([press("next-in", one), press("night-out", two)]);
    expect(await statuses()).toEqual([
      { game_id: one, status: "in", source: "card" },
      { game_id: two, status: "out", source: "card" },
    ]);
  });

  it("asks still in after the game moved, and pressing In settles it", async () => {
    const id = await game(2);
    await press("next-in", id);
    await inServer((sql) => {
      sql.exec("UPDATE availability SET set_at = set_at - 60");
      sql.exec(
        "UPDATE games SET previous_starts_at = starts_at, starts_at = starts_at + 2700, ends_at = ends_at + 2700, moved_at = ? WHERE id = ?",
        nowSeconds() - 30,
        id,
      );
    });
    expect(await press("next")).toContain("Still in?");
    await press("next-in", id);
    expect(await press("next")).not.toContain("Still in?");
  });

  it("saves a press on a view opened before the object restarted", async () => {
    const id = await game(2);
    expect(await press("next")).toContain("In or out?");
    await evictDurableObject(workshop());
    await press("next-in", id);
    expect(await statuses()).toEqual([
      { game_id: id, status: "in", source: "card" },
    ]);
  });

  it("answers the game as it now stands when it moved under an open view", async () => {
    const id = await game(2);
    await press("next");
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET previous_starts_at = starts_at, starts_at = starts_at + 2700, ends_at = ends_at + 2700, moved_at = ? WHERE id = ?",
        nowSeconds(),
        id,
      ),
    );
    const said = await press("next-in", id);
    expect(await statuses()).toEqual([
      { game_id: id, status: "in", source: "card" },
    ]);
    expect(said).not.toContain("Still in?");
  });

  it("shows a game under way and lists it in Calendar", async () => {
    await game(-1 / DAY);
    expect(await press("next")).toContain("Started at");
    expect(await press("calendar")).toContain("Started");
  });

  it("goes back from one level down", async () => {
    await game(3);
    expect(await press("back", "calendar")).toContain("Pick the games");
    expect(await press("back", "everything")).toContain("Everything of yours");
  });
});

describe("Everything's notes and What changed", () => {
  it("leaves out what a player has nothing in", async () => {
    const list = await press("everything");
    for (const gone of ["My season", "Leaders", "What changed"])
      expect(list).not.toContain(gone);
    expect(list).toContain("My profile");
    expect(list).toContain("Only teams that list you as a sub");
  });

  it("counts what moved, was called off and was handed over, once", async () => {
    const moved = await game(3);
    const off = await game(5);
    const now = nowSeconds();
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET previous_starts_at = starts_at - 1800, moved_at = ? WHERE id = ?",
        now - DAY,
        moved,
      );
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = ?", off);
      sql.exec(
        "INSERT INTO game_changes (game_id, at, source, field, before, after) VALUES (?, ?, 'person', 'status', 'scheduled', 'cancelled')",
        off,
        now - 2 * DAY,
      );
      sql.exec(
        "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES (?, 'beer', 'me', 'someone', ?)",
        moved,
        now - 3 * DAY,
      );
    });

    expect(await press("everything")).toContain("3 things since");
    const first = await press("open-view", "-", ["changed"]);
    expect(first).toContain("3 things changed since");
    expect(first).toContain("vs Northshore is at");
    expect(first).toContain("the game vs Northshore was cancelled");
    expect(first).toContain("You were given the beer");
    const back = await press("open-view", "-", ["changed"]);
    expect(back).toContain("3 things changed since");
    expect(await press("everything")).not.toContain("things since");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 3_600_000);
    const again = await press("open-view", "-", ["changed"]);
    vi.useRealTimers();
    expect(again).toContain("Nothing changed since");
    expect(again).toContain("**Before**");
  });

  it("opens the profile and the rulebook from the list", async () => {
    const profile = await press("open-view", "-", ["profile"]);
    for (const held of ["Skater", "Phone number", "Something else"])
      expect(profile).toContain(held);
    await press("everything");
  });
});

describe("the commands and Everything", () => {
  it("answers each command with its view", async () => {
    for (const [name, says] of [
      ["next", "No games yet"],
      ["calendar", "No games yet"],
      ["everything", "Everything of yours"],
    ]) {
      const reply = await workshop().handle(
        interaction({ member, type: 2, data: { name } }),
      );
      expect(JSON.stringify(reply)).toContain(says);
    }
  });

  it("opens a listed view and keeps it as a button", async () => {
    await press("open-view", "-", ["reminders"]);
    expect(await press("everything")).toContain(
      '"label":"Reminders","custom_id":"tm:me:-:reminders"',
    );
  });
});

describe("time away", () => {
  const away = (from: string, to: string) =>
    workshop().handle(
      interaction({
        member,
        type: 5,
        message: { id: "100000000000000050", flags: 64 },
        data: {
          custom_id: "tm:me:-:away-days",
          components: [
            {
              type: 18,
              component: { type: 4, custom_id: "from", value: from },
            },
            { type: 18, component: { type: 4, custom_id: "to", value: to } },
          ],
        },
      }),
    );
  const date = (inDays: number) =>
    Temporal.Now.plainDateISO("America/Los_Angeles")
      .add({ days: inDays })
      .toString();

  it("marks the nights in the days out, past 25, over an earlier yes", async () => {
    for (let day = 1; day <= 30; day++) await game(day);
    await press("next-in", "g2");
    await away(date(0), date(40));
    const after = await statuses();
    expect(after).toHaveLength(30);
    expect(after.every((one) => one.status === "out")).toBe(true);
    expect(after.every((one) => one.source === "away")).toBe(true);
  });

  it("reads the typed days in the club's own zone, to its midnight", async () => {
    const zone = "America/New_York";
    await runInDurableObject(workshop(), async (_, state) => {
      state.storage.kv.put("settings", { timeZone: zone });
    });
    const first = Temporal.Now.plainDateISO(zone).add({ days: 10 });
    const at = async (on: Temporal.PlainDate, time: string) => {
      const id = await game(1);
      const startsAt =
        on.toZonedDateTime({ timeZone: zone, plainTime: time })
          .epochMilliseconds / 1000;
      await inServer((sql) =>
        sql.exec(
          "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = ?",
          startsAt,
          startsAt + 3600,
          id,
        ),
      );
      return id;
    };
    // Just after midnight there is still the evening before in Los Angeles.
    const early = await at(first, "00:30");
    const late = await at(first, "23:30");
    await at(first.add({ days: 1 }), "00:30");
    await away(first.toString(), first.toString());
    expect((await statuses()).map((one) => one.game_id).sort()).toEqual(
      [early, late].sort(),
    );
  });

  const rows = () =>
    inServer((sql) =>
      sql
        .exec<{ game_id: string; status: string; source: string }>(
          "SELECT game_id, status, source FROM availability ORDER BY game_id",
        )
        .toArray(),
    );
  const move = (id: string, inDays: number) =>
    inServer((sql) =>
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = ?",
        nowSeconds() + inDays * DAY,
        nowSeconds() + inDays * DAY + 3600,
        id,
      ),
    );

  it("answers nights added later on both teams, and follows a move in and out", async () => {
    await game(30);
    await away(date(0), date(10));
    await game(3);
    await game(4, "t2");
    await move("g1", 5);
    expect((await rows()).map((one) => [one.game_id, one.source])).toEqual([
      ["g1", "away"],
      ["g2", "away"],
      ["g3", "away"],
    ]);
    await move("g1", 30);
    expect((await rows()).map((one) => one.game_id)).toEqual(["g2", "g3"]);
  });

  it("leaves a night he answered, also when it moves and when he takes the days back", async () => {
    await game(20);
    await press("next-in", "g1");
    await away(date(0), date(10));
    await move("g1", 2);
    await game(3);
    await game(4);
    await press("next-maybe", "g3");
    expect((await rows()).map((one) => one.status)).toEqual([
      "in",
      "out",
      "maybe",
    ]);
    await press("away-undo", (await ids())[0]);
    expect((await rows()).map((one) => one.game_id)).toEqual(["g1", "g3"]);
    await game(5);
    expect(await rows()).toHaveLength(2);
  });

  it("answers a season written at once, in the games' own transaction", async () => {
    await game(40);
    await away(date(0), date(20));
    await runInDurableObject(workshop(), async (_, state) => {
      expect(() =>
        state.storage.transactionSync(() => {
          state.storage.sql.exec(
            "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at) SELECT 's' || value, 't1', ? + value * 3600, ? + value * 3600, time_zone, local_date, local_time, opponent, source, status, 0, 0 FROM games, json_each('[1,2,3,4,5,6]') WHERE games.id = 'g1'",
            nowSeconds() + DAY,
            nowSeconds() + DAY + 3000,
          );
          expect(
            state.storage.sql
              .exec("SELECT 1 FROM availability WHERE source = 'away'")
              .toArray(),
          ).toHaveLength(6);
          throw new Error("undo");
        }),
      ).toThrow("undo");
    });
    expect(await rows()).toEqual([]);
  });

  it("follows the player when the account is linked to another", async () => {
    await game(40);
    await away(date(0), date(10));
    await inServer((sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('hand', 'Skater')");
      linkAccount(sql, userId, "hand", DEFAULT_CHOICES, "test", nowSeconds());
    });
    await game(3);
    expect(
      await inServer((sql) =>
        sql.exec("SELECT person_id, source FROM availability").toArray(),
      ),
    ).toEqual([{ person_id: "hand", source: "away" }]);
  });

  const ids = () =>
    inServer((sql) =>
      sql
        .exec<{ id: string }>("SELECT id FROM time_away ORDER BY starts_at")
        .toArray()
        .map((one) => one.id),
    );
  const lineup = (id: string) =>
    inServer((sql) =>
      sql.exec(
        `INSERT OR REPLACE INTO rosters (game_id, state, published_slots, updated_at) VALUES (?, 'published', '[{"slot":"L1C","personId":"me"}]', 0)`,
        id,
      ),
    );
  const at = async (iso: string, run: () => Promise<void>) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(iso));
    try {
      await run();
    } finally {
      vi.useRealTimers();
    }
  };

  it("keeps the Out of a played game once the days are gone", async () => {
    await game(3);
    await game(4);
    await away(date(0), date(10));
    await inServer((sql) => sql.exec("DELETE FROM time_away"));
    await evictDurableObject(workshop());
    await inServer((sql) => {
      sql.exec("UPDATE games SET status = 'final' WHERE id = 'g1'");
      sql.exec("UPDATE games SET archived_at = 1 WHERE id = 'g2'");
    });
    expect((await rows()).map((one) => one.game_id)).toEqual(["g1", "g2"]);
  });

  it("refuses reversed days, a day just past and more than 60 days", async () => {
    await at("2026-12-22T20:00:00Z", async () => {
      await press("away");
      for (const [from, to, why] of [
        ["Jan 5", "Jan 3", "Nothing was saved"],
        ["Dec 20", "Dec 27", "Dec 20 has passed"],
        ["2026-12-27", "2027-03-01", "60 days at most"],
      ] as const) {
        expect(JSON.stringify(await away(from, to))).toContain(why);
        expect(await ids()).toEqual([]);
      }
      expect(JSON.stringify(await away("Dec 27", "Jan 3"))).toContain(
        "Dec 27, 2026 to Jan 3, 2027",
      );
    });
  });

  it("takes back one trip, and no Out he gave himself", async () => {
    await game(1);
    await game(6);
    await press("next-out", "g1");
    await away(date(0), date(2));
    await away(date(5), date(7));
    const [first, later] = await ids();
    const shown = await press("calendar");
    expect(shown).toContain(`tm:me:${first}:away-undo`);
    expect(shown).toContain(`tm:me:${later}:away-undo`);
    await press("away-undo", first);
    expect(await ids()).toEqual([later]);
    expect((await rows()).map((one) => one.game_id)).toEqual(["g1", "g2"]);
  });

  it("tells the game card when a trip is taken back", async () => {
    await game(3);
    await away(date(0), date(10));
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO posts (id, module, kind, channel_id, expires_at, publish_at, next_attempt) VALUES ('game:g1:card', 'team', 'card', '1', 9999999999999, 0, 0)",
      ),
    );
    const revision = () =>
      inServer(
        (sql) =>
          sql.exec<{ revision: number }>("SELECT revision FROM posts").one()
            .revision,
      );
    const before = await revision();
    await press("away-undo", (await ids())[0]);
    expect(await rows()).toEqual([]);
    expect(await revision()).toBeGreaterThan(before);
  });

  it("stops answering for a team he has left", async () => {
    await away(date(0), date(10));
    await inServer((sql) =>
      sql.exec("UPDATE profiles SET roles = ?", JSON.stringify([role])),
    );
    await evictDurableObject(workshop());
    await game(3, "t2");
    await game(4);
    expect((await rows()).map((one) => one.game_id)).toEqual(["g2"]);
  });

  it("logs the answer it gives a night added later", async () => {
    await away(date(0), date(10));
    await game(3);
    expect(
      await inServer((sql) =>
        sql.exec("SELECT status, source FROM availability_log").toArray(),
      ),
    ).toEqual([{ status: "out", source: "away" }]);
  });

  it("keeps one trip when the same days are saved twice", async () => {
    await away(date(1), date(3));
    await away(date(1), date(3));
    expect(await ids()).toHaveLength(1);
  });

  it("answers only the nights shown when In for all is pressed twice", async () => {
    for (let day = 1; day <= 8; day++) await game(day);
    const shown = /tm:me:([^:"]+):all-in/.exec(await press("next"))?.[1];
    await Promise.all([press("all-in", shown), press("all-in", shown)]);
    expect(await statuses()).toHaveLength(5);
  });

  it("asks before a published spot is given up", async () => {
    await game(3);
    await press("next-in", "g1");
    await lineup("g1");
    for (const gave of [
      () => press("night-out", "g1"),
      () => press("night-maybe", "g1"),
      async () => JSON.stringify(await away(date(0), date(10))),
      async () =>
        JSON.stringify(
          await workshop().handle(
            interaction({
              member,
              type: 5,
              message: { id: "100000000000000050", flags: 64 },
              data: {
                custom_id: "tm:me:-:several-submit",
                components: [
                  {
                    type: 18,
                    component: { type: 3, custom_id: "no", values: ["g1"] },
                  },
                ],
              },
            }),
          ),
        ),
    ]) {
      expect(await gave()).toContain("Drop out");
      expect((await statuses()).map((one) => one.status)).toEqual(["in"]);
    }
  });

  it("keeps Time away and the trips with no games ahead", async () => {
    await away(date(1), date(3));
    const shown = await press("calendar");
    expect(shown).toContain("No games yet");
    expect(shown).toContain("tm:me:-:away");
    expect(shown).toContain(`tm:me:${(await ids())[0]}:away-undo`);
  });

  it("shows every trip, a page at a time, to be taken back", async () => {
    await game(1);
    for (const day of [2, 4, 6, 8]) await away(date(day), date(day));
    const all = await ids();
    const first = await press("calendar");
    expect(first).toContain("tm:me:1:trips");
    expect(first).not.toContain(`${all[3]}:away-undo`);
    const second = await press("trips", "1");
    expect(second).toContain(`tm:me:${all[3]}:away-undo`);
    expect(second).toContain("tm:me:0:trips");
    await press("away-undo", all[3]);
    expect(await ids()).toEqual(all.slice(0, 3));
  });

  it("keeps at most 20 trips", async () => {
    for (let day = 1; day <= 20; day++) await away(date(day), date(day));
    expect(JSON.stringify(await away(date(25), date(25)))).toContain(
      "20 trips is the most. Remove one first",
    );
    expect(JSON.stringify(await away(date(20), date(20)))).not.toContain(
      "is the most",
    );
    expect(await ids()).toHaveLength(20);
  });

  it("takes no trip more than a year ahead", async () => {
    expect(JSON.stringify(await away(date(400), date(401)))).toContain(
      "Time away is a year ahead at most",
    );
    expect(await ids()).toEqual([]);
  });

  it("wakes for a trip that ends and drops it", async () => {
    await away(date(1), date(1));
    const [ends, wake] = await runInDurableObject(
      workshop(),
      async (_, state) => [
        state.storage.sql
          .exec<{ ends_at: number }>("SELECT ends_at FROM time_away")
          .one().ends_at,
        await state.storage.getAlarm(),
      ],
    );
    expect(wake).not.toBeNull();
    expect(Number(wake)).toBeLessThanOrEqual(
      Math.ceil(Number(ends) / DAY) * DAY * 1000,
    );
    await inServer((sql) => sql.exec("UPDATE time_away SET ends_at = 1"));
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(workshop());
    expect(await ids()).toEqual([]);
  });

  it("says that nights added later are out too", async () => {
    expect(await press("away")).toContain("also one added later");
  });

  it("goes back to Calendar from a night in a direct message", async () => {
    await game(2);
    outbound.mockImplementation(async () =>
      Response.json({ roles: [role, second] }),
    );
    const {
      guild_id,
      member: _,
      ...rest
    } = interaction({
      member,
      type: 3,
      message: { id: "100000000000000050", flags: 64 },
      data: { custom_id: `tm:dm:${guildId}:mg:calendar:back` },
    });
    const reply = await workshop().handleDm(
      { ...rest, user: member.user },
      "https://sharpen.example",
    );
    const queued = await inServer((sql) =>
      sql.exec("SELECT * FROM replies ORDER BY rowid DESC LIMIT 1").toArray(),
    );
    expect(JSON.stringify([reply, queued])).toContain("Pick the games");
  });

  it("starts This week in the club's zone", async () => {
    // 06:00 UTC on Monday is still Sunday in Los Angeles.
    await at("2026-12-21T06:00:00Z", async () => {
      await runInDurableObject(workshop(), async (_, state) => {
        state.storage.kv.put("settings", { timeZone: "Europe/London" });
      });
      await game(1);
      expect(await press("calendar")).toContain("**This week**");
    });
  });

  it("answers from a night of Calendar as Next does, offers included", async () => {
    await game(3);
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at) VALUES ('s1', ?, 't1', 'g1', 1, 'dm', 1, 9999999999)",
        userId,
      ),
    );
    await press("night-out", "g1");
    expect(
      await inServer((sql) =>
        sql.exec("SELECT outcome FROM sharpen_offers").toArray(),
      ),
    ).toEqual([{ outcome: "withdrawn" }]);
  });

  it("marks a sub who is away that night", async () => {
    const id = await game(3);
    await inServer((sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('kim', 'Kim')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000077', 'kim', ?)",
        JSON.stringify([second]),
      );
      sql.exec(
        "INSERT INTO player_prefs (person_id, sub_requests, sub_positions) VALUES ('kim', 'any', '[\"C\"]')",
      );
      sql.exec(
        "INSERT INTO time_away (id, person_id, first_day, last_day, starts_at, ends_at, at) VALUES ('a1', 'kim', '', '', 0, 9999999999, 0)",
      );
      expect(
        subCandidates(sql, id, { kind: "skater" }, nowSeconds()).find(
          (one) => one.personId === "kim",
        ),
      ).toMatchObject({ out: true });
    });
  });

  it("can make its table again", async () => {
    await runInDurableObject(workshop(), async (_, state) => {
      timeAwaySchema(state.storage.sql);
      timeAwaySchema(state.storage.sql);
    });
  });

  it("saves nothing for a day it cannot read", async () => {
    await game(2);
    expect(JSON.stringify(await away("after xmas", "Jan 3"))).toContain(
      "after xmas",
    );
    expect(await statuses()).toEqual([]);
  });
});

describe("a day typed for time away", () => {
  const today = Temporal.PlainDate.from("2026-12-22");

  it("reads a day as the next one to come", () => {
    expect(readDay("Dec 27", today)?.toString()).toBe("2026-12-27");
    expect(readDay("january 3", today)?.toString()).toBe("2027-01-03");
    expect(readDay("2027-02-01", today)?.toString()).toBe("2027-02-01");
  });

  it("reads a day just past as that day", () => {
    expect(readDay("Dec 20", today)?.toString()).toBe("2026-12-20");
    const after = Temporal.PlainDate.from("2027-01-02");
    expect(readDay("Dec 28", after)?.toString()).toBe("2026-12-28");
  });

  it("refuses a day nobody can read", () => {
    expect(readDay("after xmas", today)).toBeUndefined();
    expect(readDay("Feb 30", today)).toBeUndefined();
  });
});

describe("the long-press entries", () => {
  const held = async (name: string, target: string) =>
    JSON.stringify(
      await workshop().handle(
        interaction({ member, type: 2, data: { name, target_id: target } }),
      ),
    );

  it("answer a player: a season, or who may answer for others", async () => {
    expect(await held("Stats", userId)).toContain("No stats yet");
    for (const name of ["Ask to sub", "Answer for them", "Take as an answer"])
      expect(await held(name, userId)).toContain(
        "Only a Captain or an Alternate can answer for others",
      );
    await inServer((sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('kim', 'Kim Lee')");
      sql.exec(
        "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES ('t2', 'kim', 'alternate', 'test', 0)",
      );
      sql.exec("INSERT INTO people (id, name) VALUES ('nik', 'Nik')");
      sql.exec(
        "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES ('t1', 'nik', 'captain', 'test', 0)",
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000077', 'nik', ?)",
        JSON.stringify([role]),
      );
    });
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000078', 'kim', ?)",
        JSON.stringify([second]),
      ),
    );
    // The first team is the one named: Barn Owls, by name.
    expect(await held("Ask to sub", userId)).toContain(
      "Only Kim can answer for others",
    );
  });

  it("gives a Captain the Captain's view", async () => {
    await inServer((sql) =>
      sql.exec("UPDATE teams SET name = 'Hawks' WHERE id = 't2'"),
    );
    await game(2);
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES ('t1', 'me', 'captain', 'test', 0)",
      ),
    );
    const reply = await held("Take as an answer", userId);
    expect(reply).not.toContain("can answer for others");
    expect(reply).toContain("tm:game:");
  });
});

describe("a game just played", () => {
  const over = (id: string, hoursAgo: number) =>
    inServer((sql) => {
      const startsAt = nowSeconds() - hoursAgo * 3600;
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ?, goals_for = 4, goals_against = 2, status = 'final' WHERE id = ?",
        startsAt,
        startsAt + 3600,
        id,
      );
    });

  it("is what Next shows, with the next night to answer, then not", async () => {
    const last = await game(1);
    await game(9);
    await over(last, 2);
    const shown = await press("next");
    expect(shown).toContain("Won 4–2 against Northshore");
    expect(shown).toContain("tm:me:g2:next-in");
    await over(last, 72);
    expect(await press("next")).not.toContain("Won 4–2");
  });
});
