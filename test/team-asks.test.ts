/** The races of an ask: what two people do at the same moment, and what each then holds. */
import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { teamModule } from "../src/team/module";
import { savePositions } from "../src/team/positions";
import { advanceAsks, startAsk, stopAsk } from "../src/team/sub-asks";
import { askEdit, askEditReady } from "../src/team/sub-messages";
import { guildId, interaction, userId, workshop } from "./helpers";
import { allowNoControl, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const SUBS = {
  s1: "100000000000000051",
  s2: "100000000000000052",
} as const;
const QUIET = {
  timeZone: "America/Los_Angeles",
  team: { quietStart: "03:00", quietEnd: "03:01" },
};
const cap = { personId: "cap", rank: () => "captain" as const };
const now = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (core: Core, sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

/** Two clubs, four games: g1 and h1 (the other club's) run at the same hours. */
async function seed() {
  allowNoControl();
  const day = now() + 3 * 86400;
  await inServer(({ storage }, sql) => {
    sql.exec(
      "INSERT INTO teams (id, name) VALUES ('t1', 'Ice Owls'), ('t2', 'Barn Owls')",
    );
    for (const [id, discord] of [["cap", userId], ...Object.entries(SUBS)]) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, id);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
        discord,
        id,
      );
    }
    for (const team of ["t1", "t2"])
      for (const [seq, person] of Object.keys(SUBS).entries())
        sql.exec(
          "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, 'G', ?, 'cap', 0)",
          team,
          person,
          seq + 1,
        );
    for (const [id, team, offset] of [
      ["g1", "t1", 0],
      ["h1", "t2", 900],
      ["g2", "t1", 86400],
      ["g3", "t1", 2 * 86400],
    ] as const)
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-15', '19:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
        id,
        team,
        day + offset,
        day + offset + 3600,
      );
    storage.kv.put("guild-id", guildId);
    storage.kv.put("settings", {
      timeZone: "America/Los_Angeles",
      captainRoleId: "",
      alternateRoleId: "",
      team: { quietStart: "03:00", quietEnd: "03:01" },
    });
  });
  outbound.mockImplementation(async () => Response.json({ roles: [] }));
}

const ask = (gameId: string, ids: string[] = ["s1", "s2"]) =>
  inServer(
    ({ storage }, sql) =>
      storage.transactionSync(() =>
        startAsk(
          sql,
          cap,
          gameId,
          { kind: "goalie", mode: "all", personIds: ids },
          now(),
          QUIET,
        ),
      ).id,
  );
/** The requests reach Discord. */
const deliver = (askId: string) =>
  inServer((core, sql) => {
    for (const { id, user_id } of sql
      .exec<{ id: string; user_id: string }>(
        "SELECT id, user_id FROM notices WHERE substr(id, 1, 41) = ?",
        `sub:${askId}:`,
      )
      .toArray()) {
      teamModule.noticeSent?.(core, id, user_id, {
        channelId: `c${user_id}`,
        messageId: `m${user_id}`,
      });
      sql.exec("DELETE FROM notices WHERE id = ?", id);
    }
  });
const press = (action: string, askId: string, discord: string) => {
  const {
    guild_id: _g,
    member: _m,
    ...rest
  } = interaction({
    type: 3,
    data: { custom_id: `tm:dm:${guildId}:${askId}:${action}` },
  });
  return workshop()
    .handleDm({ ...rest, user: { id: discord, username: "Sub" } })
    .then((answer) => JSON.stringify(answer));
};
/** What each request now reads, by who holds it. */
const edits = () =>
  inServer((core, sql) =>
    Object.fromEntries(
      sql
        .exec<{ id: string; user_id: string }>(
          "SELECT id, user_id FROM notices WHERE id LIKE 'sub-edit:%'",
        )
        .toArray()
        .map(({ id, user_id }) => {
          expect(askEdit(core, id)).toEqual({
            channelId: `c${user_id}`,
            messageId: `m${user_id}`,
          });
          expect(askEditReady(core, id)).toBe("send");
          return [
            user_id,
            sql
              .exec<{ message: string }>(
                "SELECT message FROM notices WHERE id = ?",
                id,
              )
              .one().message,
          ];
        }),
    ),
  );
const inGame = (gameId: string) =>
  inServer((_, sql) =>
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM availability WHERE game_id = ? AND status = 'in'",
        gameId,
      )
      .toArray()
      .map((row) => row.person_id),
  );

describe("asks, at the same moment", () => {
  it("seats one of two yeses, and the other reads that it is filled", async () => {
    await seed();
    const id = await ask("g1");
    await deliver(id);
    const said = await Promise.all(
      Object.values(SUBS).map((discord) => press("sub-accept", id, discord)),
    );
    expect(await inGame("g1")).toHaveLength(1);
    // Discord refuses an answer that names a picture it was not sent.
    expect(said.join()).not.toContain("attachment://");
    expect(said.filter((one) => one.includes("you are in goal"))).toHaveLength(
      1,
    );
    const [winner] = await inGame("g1");
    expect(said.join()).toContain("the spot is filled");
    expect(said.join()).not.toContain(`${winner} is in goal`);
    expect(Object.keys(await edits())).toHaveLength(2);
  });

  it("takes a yes or Stop asking, never both", async () => {
    await seed();
    const id = await ask("g1", ["s1"]);
    await deliver(id);
    const [said] = await Promise.all([
      press("sub-accept", id, SUBS.s1),
      inServer(({ storage }, sql) =>
        storage.transactionSync(() => stopAsk(sql, cap, id, now())),
      ),
    ]);
    const seated = (await inGame("g1")).length === 1;
    expect(said).toContain(
      seated ? "you are in goal" : "never mind, nobody is needed",
    );
    expect((await edits())[SUBS.s1]).toContain(
      seated ? "you are in goal" : "never mind",
    );
  });

  it("gives a spot filled by hand to nobody else", async () => {
    await seed();
    const id = await ask("g1", ["s1"]);
    await deliver(id);
    const [, said] = await Promise.all([
      inServer((_, sql) => {
        sql.exec("INSERT INTO people (id, name) VALUES ('g', 'g')");
        sql.exec(
          "INSERT INTO team_game_settings (team_id, max_goalies) VALUES ('t1', 1)",
        );
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES ('g1', 'g', 'in', 'card', 'g', 0, 0)",
        );
        savePositions(sql, "g", { kind: "goalie" }, "self", "g");
      }),
      press("sub-accept", id, SUBS.s1),
    ]);
    expect(said).toContain("the spot is filled");
    expect(await inGame("g1")).toEqual(["g"]);
  });

  it("rewrites a request whose ask closed while it was on its way", async () => {
    await seed();
    const id = await ask("g1", ["s1"]);
    await inServer((core, sql) => {
      const notice = sql
        .exec<{ id: string }>("SELECT id FROM notices WHERE id LIKE 'sub:%'")
        .one().id;
      stopAsk(sql, cap, id, now());
      teamModule.noticeSent?.(core, notice, SUBS.s1, {
        channelId: `c${SUBS.s1}`,
        messageId: `m${SUBS.s1}`,
      });
    });
    expect((await edits())[SUBS.s1]).toContain("never mind, nobody is needed");
  });

  it("asks one person three times a day over every club and game", async () => {
    await seed();
    for (const game of ["g1", "g2", "g3"]) await ask(game, ["s1"]);
    const fourth = await ask("h1", ["s1"]);
    expect(
      await inServer(
        (_, sql) =>
          sql
            .exec<{ state: string }>(
              "SELECT state FROM sub_asks WHERE id = ?",
              fourth,
            )
            .one().state,
      ),
    ).toBe("ended");
  });

  it("settles the evening with a yes, across clubs", async () => {
    await seed();
    const ice = await ask("g1", ["s1"]);
    const barn = await ask("h1", ["s1"]);
    await deliver(ice);
    await deliver(barn);
    await press("sub-accept", ice, SUBS.s1);
    const shown = (await edits())[SUBS.s1];
    expect(shown).toBeDefined();
    const other = await inServer((core, sql) => {
      const id = `sub-edit:${barn}:${SUBS.s1}`;
      askEditReady(core, id);
      return sql
        .exec<{ message: string }>(
          "SELECT message FROM notices WHERE id = ?",
          id,
        )
        .one().message;
    });
    expect(other).toContain("You are in goal for the Ice Owls then");
    expect(other).toContain("Can't");
    expect(await inGame("h1")).toEqual([]);
  });

  it("lets a sub take back their own no while the ask goes on", async () => {
    await seed();
    const id = await ask("g1", ["s1", "s2"]);
    await deliver(id);
    expect(await press("sub-decline", id, SUBS.s1)).toContain("sub-undo");
    expect(await press("sub-undo", id, SUBS.s1)).toContain("sub-accept");
    await press("sub-accept", id, SUBS.s1);
    expect(await inGame("g1")).toEqual(["s1"]);
  });

  const state = (id: string) =>
    inServer(
      (_, sql) =>
        sql
          .exec<{ state: string }>(
            "SELECT state FROM sub_asks WHERE id = ?",
            id,
          )
          .one().state,
    );

  it("opens an ask to one person again when their no is undone", async () => {
    await seed();
    const id = await ask("g1", ["s1"]);
    await deliver(id);
    const no = await press("sub-decline", id, SUBS.s1);
    expect(no).toContain("sub-undo");
    expect(no).toContain("No more asks from cap");
    expect(await state(id)).toBe("ended");
    expect(await press("sub-undo", id, SUBS.s1)).toContain("sub-accept");
    expect(await state(id)).toBe("asking");
    await press("sub-accept", id, SUBS.s1);
    expect(await inGame("g1")).toEqual(["s1"]);
  });

  it("keeps the first yes against an undo at the same moment", async () => {
    await seed();
    const id = await ask("g1", ["s1", "s2"]);
    await deliver(id);
    await press("sub-decline", id, SUBS.s1);
    await Promise.all([
      press("sub-accept", id, SUBS.s2),
      press("sub-undo", id, SUBS.s1),
    ]);
    await press("sub-accept", id, SUBS.s1);
    expect(await inGame("g1")).toEqual(["s2"]);
  });

  it("does not open an ended ask once another is asked for the net", async () => {
    await seed();
    const id = await ask("g1", ["s1"]);
    await deliver(id);
    await press("sub-decline", id, SUBS.s1);
    const next = await ask("g1", ["s2"]);
    await deliver(next);
    await Promise.all([
      press("sub-undo", id, SUBS.s1),
      press("sub-accept", next, SUBS.s2),
    ]);
    expect(await state(id)).toBe("ended");
    expect(await inGame("g1")).toEqual(["s2"]);
  });

  it("ends by the clock, and every request says so", async () => {
    await seed();
    const id = await ask("g1");
    await deliver(id);
    await inServer((_, sql) => {
      const starts = sql
        .exec<{ starts_at: number }>(
          "SELECT starts_at FROM games WHERE id = 'g1'",
        )
        .one().starts_at;
      advanceAsks(sql, starts - 1800, QUIET);
    });
    const shown = await edits();
    expect(shown[SUBS.s1]).toContain("never mind");
    expect(shown[SUBS.s2]).toContain("never mind");
  });
});
