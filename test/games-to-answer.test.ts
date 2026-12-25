/** Games to answer, all in one message: whose games it shows, how each reads, and what is left behind. */
import { runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import { runGameMerged } from "../src/team/league/game-merged";
import { teamModule } from "../src/team/module";
import {
  askedMessage,
  forgetKeptFor,
  noticeReady,
  nudgeNoticeId,
  planNotices,
  prunePicks,
} from "../src/team/nudges";
import { guildId, interaction, workshop } from "./helpers";
import { allowNoControl, expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const ROLE = { t1: "100000000000000031", t2: "100000000000000032" } as const;
let held: Record<string, string[]> = {};
const ME = "100000000000000041",
  OTHER = "100000000000000042";
const loud = "**Owls** [y](https://example.invalid) of the very long club name";
const now = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (core: Core, sql: SqlStorage) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

async function seed(names: { t1?: string; t2?: string; me?: string } = {}) {
  allowNoControl();
  held = { [ME]: [ROLE.t1, ROLE.t2], [OTHER]: [ROLE.t1] };
  vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
  await inServer((core, sql) => {
    for (const team of ["t1", "t2"] as const) {
      sql.exec(
        "INSERT INTO teams (id, name) VALUES (?, ?)",
        team,
        names[team] ?? team,
      );
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        ROLE[team],
      );
    }
    for (const [id, discord, roles] of [
      ["me", ME, [ROLE.t1, ROLE.t2]],
      ["other", OTHER, [ROLE.t1]],
    ] as const) {
      sql.exec(
        "INSERT INTO people (id, name) VALUES (?, ?)",
        id,
        id === "me" ? (names.me ?? "me") : id,
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        id,
        JSON.stringify(roles),
      );
    }
    core.storage.kv.put("guild-id", guildId);
    core.storage.kv.put("settings", {
      timeZone: "America/Los_Angeles",
      captainRoleId: "",
      alternateRoleId: "",
      team: { quietStart: "03:00", quietEnd: "03:01" },
    });
  });
  // Discord's answer about a member: the roles this test gave them.
  outbound.mockImplementation(async (url) => {
    const who = /members\/(\d+)/.exec(String(url))?.[1] ?? "";
    return who in held
      ? Response.json({ roles: held[who], user: { id: who, username: "x" } })
      : Response.json(
          { message: "Unknown Member", code: 10007 },
          { status: 404 },
        );
  });
}
const game = (
  id: string,
  team: string,
  startsAt: number,
  more: Record<string, string> = {},
) =>
  inServer((_, sql) => {
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, rink, locker_room, kind, source, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'America/Los_Angeles', ?, '12:00', ?, ?, ?, ?, 'manual', 'scheduled', 0, 0)`,
      id,
      team,
      startsAt,
      startsAt + 3600,
      new Date(startsAt * 1000 - 8 * 3600_000).toISOString().slice(0, 10),
      more.opponent ?? "Wolves",
      more.rink ?? "",
      more.room ?? "",
      more.kind ?? "game",
    );
  });
const answer = (id: string, person: string, status: string) =>
  inServer((_, sql) => {
    sql.exec(
      "INSERT OR REPLACE INTO availability (game_id, person_id, status, set_by, source, set_at, first_set_at) VALUES (?, ?, ?, ?, 'dm', 1, 1)",
      id,
      person,
      status,
      person,
    );
  });
const asked = (id: string, message: string, user = ME) =>
  inServer((_, sql) => {
    sql.exec(
      "INSERT INTO person_messages (kind, game_id, user_id, channel_id, message_id, starts_at) SELECT 'answer', id, ?, 'c', ?, starts_at FROM games WHERE id = ?",
      user,
      message,
      id,
    );
  });
const press = (
  discord: string,
  subject: string,
  action: string,
  message: string,
) => {
  const {
    guild_id: _g,
    member: _m,
    ...rest
  } = interaction({
    type: 3,
    data: { custom_id: `tm:dm:${guildId}:${subject}:${action}` },
  });
  return workshop()
    .handleDm({
      ...rest,
      message: { id: message },
      user: { id: discord, username: "x" },
    } as never)
    .then((r) => JSON.stringify(r));
};
const stored = () =>
  inServer((_, sql) =>
    sql
      .exec(
        "SELECT game_id, user_id, asked, place FROM person_messages ORDER BY user_id, game_id",
      )
      .toArray(),
  );
const DAY = 86400;

const shown = (rows: string[]) =>
  inServer((core) =>
    JSON.stringify(
      askedMessage(
        core,
        ME,
        rows.map((game_id) => ({ game_id, asked: "" })),
        now(),
      ),
    ),
  );

describe("games to answer", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  it("writes the club's name as text, cut short", async () => {
    await seed({ t1: loud });
    await game("g1", "t1", now() + 3 * DAY);
    const message = await shown(["g1"]);
    expect(message).toContain("to answer");
    expect(message).not.toContain("**Owls**");
    expect(message).not.toContain("long club name");
  });

  it("shows nothing of a club somebody left, on a press and on an edit nobody asked for", async () => {
    await seed({ t1: "ice owls", t2: "barn owls" });
    await game("g1", "t1", now() + 3 * DAY);
    await game("h1", "t2", now() + 4 * DAY, {
      opponent: "secret rivals",
      rink: "secret rink",
    });
    await asked("g1", "m1");
    await asked("h1", "m1");
    await answer("g1", "me", "in");
    held[ME] = [ROLE.t1];
    const sent = await inServer((core, sql) => {
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE discord_id = ?",
        JSON.stringify([ROLE.t1]),
        ME,
      );
      planNotices(core, now());
      const id = sql
        .exec<{ id: string }>(
          "SELECT id FROM notices WHERE substr(id, 1, 8) = 'answers:'",
        )
        .one().id;
      noticeReady(core, id);
      return String(
        sql.exec("SELECT message FROM notices WHERE id = ?", id).one().message,
      );
    });
    const pressed = await press(ME, "ga:g1", "in", "m1");
    for (const message of [sent, pressed]) {
      expect(message).toContain("In on");
      expect(message).not.toContain("secret");
    }
  });

  it("says there is nothing to answer once no game of it is left, with no answer buttons", async () => {
    await seed();
    await game("g1", "t1", now() + 3 * DAY, { opponent: "secret rivals" });
    await asked("g1", "m1");
    await answer("g1", "me", "in");
    const sent = await inServer((core, sql) => {
      sql.exec("UPDATE profiles SET roles = '[]' WHERE discord_id = ?", ME);
      planNotices(core, now());
      const id = sql
        .exec<{ id: string }>(
          "SELECT id FROM notices WHERE substr(id, 1, 8) = 'answers:'",
        )
        .one().id;
      noticeReady(core, id);
      return String(
        sql.exec("SELECT message FROM notices WHERE id = ?", id).one().message,
      );
    });
    expect(sent).toContain("No games to answer");
    expect(sent).not.toContain("secret");
    expect(sent).not.toContain(":ga:");
  });

  it("heads one club by its name and names each game's club when there are two", async () => {
    await seed({ t1: "ice owls", t2: "barn owls" });
    await game("g1", "t1", now() + 3 * DAY);
    await game("h1", "t2", now() + 4 * DAY);
    expect(await shown(["g1"])).toContain("ice owls: 1 game to answer");
    const both = await shown(["g1", "h1"]);
    expect(both).toContain("### 2 games to answer");
    expect(both).toContain("**ice owls, Fri 12:00 PM vs Wolves**");
    expect(both).toContain("**barn owls, Sat 12:00 PM vs Wolves**");
  });

  it("writes a practice by its word and a game against nobody without vs", async () => {
    await seed();
    await game("g1", "t1", now() + 3 * DAY, { opponent: "", kind: "practice" });
    await game("g2", "t1", now() + 4 * DAY, {
      opponent: "",
      kind: "scrimmage",
    });
    const message = await shown(["g1", "g2"]);
    expect(message).toContain("**Practice Fri 12:00 PM**");
    expect(message).toContain("**Sat 12:00 PM scrimmage**");
  });

  it.each([
    ["the game the message is named after", "g1"],
    ["another game of the message", "g2"],
  ])("still asks about every game when %s joins a third", async (_, gone) => {
    await seed();
    const at = now() + 2 * DAY;
    await game("g1", "t1", at);
    await game("g2", "t1", at + 3600);
    await game("g3", "t1", gone === "g1" ? at : at + 3600, {
      opponent: "Survivors",
    });
    const id = nudgeNoticeId("g1", at, ME);
    await inServer((core, sql) => {
      core.storage.kv.put(`to-answer:${id}`, [
        { game_id: "g1", asked: "" },
        { game_id: "g2", asked: "" },
      ]);
      sql.exec(
        "INSERT INTO notices (id, user_id, starts_at, module, message, next_attempt) VALUES (?, ?, ?, 'team', '{}', 0)",
        id,
        ME,
        at,
      );
      core.storage.transactionSync(() => runGameMerged(sql, gone, "g3", now()));
      sql.exec("DELETE FROM games WHERE id = ?", gone);
    });
    const message = await inServer((core, sql) => {
      const waiting = sql.exec<{ id: string }>("SELECT id FROM notices").one();
      // Checked twice on the way out, as the queue does.
      noticeReady(core, waiting.id);
      expect(noticeReady(core, waiting.id)).toBe("send");
      return String(sql.exec("SELECT message FROM notices").one().message);
    });
    expect(message).toContain("2 games to answer");
    expect(message).toContain("Survivors");
    expect(message).not.toContain(`ga:${gone}:`);
  });

  const kept = (core: Core) =>
    [...core.storage.kv.list()]
      .map(([key]) => key)
      .filter((key) => /^(to-answer|gdroom|gdplace|gdat|late-told)/.test(key));

  it("keeps nothing for a message that is gone, nor a late count of a game that is over", async () => {
    await seed();
    await game("g1", "t1", now() + 3 * DAY);
    await game("g0", "t1", now() - 2 * DAY);
    const left = await inServer((core, sql) => {
      const id = nudgeNoticeId("g1", now() + 3 * DAY, ME);
      const other = nudgeNoticeId("g1", now() + 3 * DAY, OTHER);
      sql.exec(
        "INSERT INTO notices (id, user_id, module, message, next_attempt) VALUES (?, ?, 'team', '{}', 0)",
        other,
        OTHER,
      );
      for (const prefix of ["to-answer:", "to-answer-shown:", "gdroom:"])
        for (const one of [id, other]) core.storage.kv.put(prefix + one, []);
      core.storage.kv.put(`gdplace:${id}`, "");
      core.storage.kv.put("late-told:g0:me", {});
      core.storage.kv.put("late-told:g1:me", {});
      prunePicks(core, now());
      return kept(core);
    });
    expect(left.filter((key) => key.endsWith(ME))).toEqual([]);
    expect(left.filter((key) => key.endsWith(OTHER))).toHaveLength(3);
    expect(left.filter((key) => key.startsWith("late"))).toEqual([
      "late-told:g1:me",
    ]);
  });

  it("drops what is kept about a person whose records are deleted", async () => {
    await seed();
    await inServer((core) => {
      for (const who of [ME, OTHER])
        core.storage.kv.put(`to-answer:${nudgeNoticeId("g1", 1, who)}`, []);
      core.storage.kv.put("late-told:g1:me", {});
      core.storage.kv.put("late-told:g1:other", {});
      forgetKeptFor(core, "me");
      expect(kept(core)).toEqual([
        "late-told:g1:other",
        `to-answer:${nudgeNoticeId("g1", 1, OTHER)}`,
      ]);
    });
  });
});
