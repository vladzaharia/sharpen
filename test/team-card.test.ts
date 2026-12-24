import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Core, Post } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import { localDate, zonedEpoch } from "../src/stick-puck/time";
import { type GameRow, gamePosts, onChanged } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { savePositions } from "../src/team/positions";
import {
  cardPostId,
  gameCard,
  nextPlanning,
  planGamePosts,
} from "../src/team/posts";
import { gameSettings } from "../src/team/settings";
import {
  admin,
  channelId,
  guildId,
  interaction,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

// The real team module in both modes; broken mode's stub steps aside for this file.
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
/** 9:00 AM in Los Angeles on the day of this instant, when a card opens. */
const morning = (at: number) =>
  zonedEpoch(
    localDate(at, "America/Los_Angeles"),
    "09:00:00",
    "America/Los_Angeles",
  ) as number;
const member = {
  user: { id: userId, username: "Skater" },
  roles: ["100000000000000031"],
  permissions: "0",
};
const role = "100000000000000031";
const text = (response: unknown) => JSON.stringify(response);
const utc = (iso: string) => Date.parse(iso) / 1000;
const nowSeconds = () => Math.floor(Date.now() / 1000);

type Sql = SqlStorage;
const inServer = <T>(run: (core: Core, sql: Sql) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

/** Teams on, one team with a role, and a confirmed channel unless told otherwise. */
const seed = (
  options: { on?: boolean; channel?: boolean; zone?: string } = {},
) =>
  inServer((core, sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      role,
    );
    if (options.channel !== false)
      sql.exec(
        "UPDATE teams SET channel_id = ?, channel_confirmed_at = 1 WHERE id = 't1'",
        channelId,
      );
    recordVerified(core.storage, [channelId]);
    sql.exec("INSERT INTO people (id, name) VALUES ('me', 'Skater')");
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'me', ?)",
      userId,
      JSON.stringify([role]),
    );
  }).then(() => setTeams(options.on !== false, options.zone));

const setTeams = (on: boolean, zone = "America/Los_Angeles") =>
  runInDurableObject(workshop(), (_, state) => {
    const stored = state.storage.kv.get<Record<string, unknown>>("settings");
    state.storage.kv.put("settings", {
      ...stored,
      timeZone: zone,
      captainRoleId: "",
      alternateRoleId: "",
      team: {
        quietStart: "22:00",
        quietEnd: "08:00",
      },
    });
    state.storage.kv.put("modules", { team: { on, at: 0, by: "test" } });
  });

let games = 0;
const game = (
  startsAt: number,
  extra: { status?: string; season?: boolean; issue?: string } = {},
) =>
  inServer((_, sql) => {
    const id = `g${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, time_issue, provider, league_ref, season_ref, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', ?, ?, ?, ?, ?, 0, 0)`,
      id,
      startsAt,
      startsAt + 3600,
      extra.status ?? "scheduled",
      extra.issue ?? null,
      extra.season === undefined ? null : "p",
      extra.season === undefined ? null : "l",
      extra.season === undefined ? null : "s",
    );
    return id;
  });

const posts = () =>
  inServer((_, sql) =>
    sql
      .exec<{ id: string; publish_at: number; active: number }>(
        "SELECT id, publish_at, active FROM posts WHERE module = 'team' ORDER BY id",
      )
      .toArray(),
  );
const plan = (now = nowSeconds()) =>
  inServer((core) => planGamePosts(core, now));
const openDays = () =>
  inServer((_, sql) => gameSettings(sql, "t1").open_days * DAY);

/** What the Game page and the Messages panel list as the card's time. */
const listedAt = (id: string, quietEnd = "08:00") =>
  inServer((_, sql) => {
    const row = sql.exec<GameRow>("SELECT * FROM games WHERE id = ?", id).one();
    const post = gamePosts(sql, row, {
      timeZone: "America/Los_Angeles",
      team: { quietStart: "22:00", quietEnd },
    }).find((p) => p.key === "whos-in");
    return post?.at;
  });

describe("game card planner", () => {
  it("the planner, the Game page and the Messages panel give the same open time, quiet hours included", async () => {
    await seed();
    const lead = await openDays();
    // 9:00 AM falls inside quiet hours that end at 10:00.
    await inServer(({ storage }) =>
      storage.kv.put("settings", {
        ...storage.kv.get<object>("settings"),
        team: { quietStart: "22:00", quietEnd: "10:00" },
      }),
    );
    const opens = utc("2030-01-05T20:00:00Z");
    const id = await game(opens + lead);
    const listed = await listedAt(id, "10:00");
    await plan(opens - DAY);
    const planned = (await posts())[0]?.publish_at ?? 0;
    expect(planned).toBe(utc("2030-01-05T18:00:00Z") * 1000);
    expect(listed).toBe(planned / 1000);
  });

  it("an archived previous game moves the open time on both surfaces alike", async () => {
    await seed();
    const lead = await openDays();
    const opens = utc("2030-01-05T20:00:00Z");
    await inServer((_, sql) =>
      sql.exec(
        "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, archived_at, created_at, updated_at) VALUES ('old', 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 1, 0, 0)",
        opens + 3600 - 7200,
        opens + 3600,
      ),
    );
    const id = await game(opens + lead);
    const listed = await listedAt(id);
    await plan(opens - DAY);
    const planned = (await posts())[0]?.publish_at ?? 0;
    expect(listed).toBe(planned / 1000);
  });

  it("a postponed previous game does not hold the next card back", async () => {
    await seed();
    const lead = await openDays();
    const opens = utc("2030-01-05T20:00:00Z");
    await inServer((_, sql) =>
      sql.exec(
        "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at) VALUES ('old', 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'postponed', 0, 0)",
        opens + 3600 - 7200,
        opens + 3600,
      ),
    );
    const id = await game(opens + lead);
    // Without the rule the card would wait for the postponed game's end an hour later.
    expect(await listedAt(id)).toBe(morning(opens));
  });

  it("run twice posts once", async () => {
    await seed();
    const id = await game(nowSeconds() + DAY);
    expect(await plan()).toBe(1);
    expect(await plan()).toBe(0);
    const rows = await posts();
    expect(rows.map((row) => row.id)).toEqual([cardPostId(id)]);
    expect(rows[0]?.active).toBe(1);
  });

  it("plans only inside the two-day horizon", async () => {
    await seed();
    const lead = await openDays();
    // The far game opens ten days from now, after the near game has ended.
    const far = await game(nowSeconds() + lead + 10 * DAY);
    const near = await game(nowSeconds() + lead + DAY);
    expect(await plan()).toBe(1);
    expect((await posts()).map((row) => row.id)).toEqual([cardPostId(near)]);
    // The far card is planned when its open time comes within two days.
    expect(await inServer((core) => nextPlanning(core, nowSeconds()))).toEqual([
      (morning(nowSeconds() + 10 * DAY) - 2 * DAY) * 1000,
    ]);
    expect(await plan(morning(nowSeconds() + 10 * DAY) - 2 * DAY)).toBe(1);
    expect((await posts()).map((row) => row.id)).toContain(cardPostId(far));
  });

  it("opens open_days before the game, and not before the previous game ended", async () => {
    await seed();
    const first = await game(nowSeconds() + DAY);
    await game(nowSeconds() + 2 * DAY);
    await plan();
    const rows = await posts();
    expect(rows).toHaveLength(2);
    // The second game's own open time is long past; it waits for the first to end.
    const second = rows.find((row) => row.id !== cardPostId(first));
    expect(second?.publish_at ?? 0).toBeGreaterThanOrEqual(
      (nowSeconds() + DAY + 3600) * 1000,
    );
  });

  it("a game added late opens at once", async () => {
    await seed();
    // 12:00 in Los Angeles, outside quiet hours.
    const now = utc("2030-01-01T20:00:00Z");
    await game(utc("2030-01-02T20:00:00Z"));
    await plan(now);
    expect((await posts())[0]?.publish_at).toBe(now * 1000);
  });

  it("skips games that are not eligible", async () => {
    await seed();
    await game(nowSeconds() + DAY, { status: "cancelled" });
    await game(nowSeconds() + DAY, { issue: "time" });
    await game(nowSeconds() + DAY, { season: true });
    await game(nowSeconds() - 3600);
    expect(await plan()).toBe(0);
    await inServer((_, sql) =>
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('p', 'l', 's', 0, 1)",
      ),
    );
    expect(await plan()).toBe(1);
  });

  it("posts nothing without a confirmed channel or while teams are off", async () => {
    await seed({ channel: false });
    await game(nowSeconds() + DAY);
    expect(await plan()).toBe(0);
    await inServer((core, sql) => {
      sql.exec(
        "UPDATE teams SET channel_id = ?, channel_confirmed_at = 1",
        channelId,
      );
      recordVerified(core.storage, [channelId]);
      recordVerified(core.storage, [channelId]);
    });
    await setTeams(false);
    expect(await plan()).toBe(0);
    expect(await inServer((core) => nextPlanning(core, nowSeconds()))).toEqual(
      [],
    );
    await setTeams(true);
    expect(await plan()).toBe(1);
  });

  it.each(["off", "setup"])(
    "a manual game on a team with a channel posts on a server that stored %s before modules, because on is the default",
    async (legacy) => {
      await seed();
      await inServer((_, sql) => sql.exec("DELETE FROM posts"));
      await runInDurableObject(workshop(), (_, state) => {
        const stored =
          state.storage.kv.get<Record<string, unknown>>("settings");
        state.storage.kv.put("settings", {
          ...stored,
          team: { quietStart: "22:00", quietEnd: "08:00", state: legacy },
        });
        state.storage.kv.delete("modules");
      });
      await game(nowSeconds() + DAY);
      expect(await plan()).toBe(1);
      expect(await posts()).toHaveLength(1);
    },
  );

  it("recovers after a restart: the row stays, and a retired unsent row returns", async () => {
    await seed();
    const id = await game(nowSeconds() + DAY);
    await plan();
    expect(await plan()).toBe(0);
    await inServer((_, sql) =>
      sql.exec("UPDATE posts SET active = 0 WHERE id = ?", cardPostId(id)),
    );
    await plan();
    expect((await posts())[0]?.active).toBe(1);
    // A card that failed for good stays retired.
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE posts SET active = 0, last_error = 'gone' WHERE id = ?",
        cardPostId(id),
      ),
    );
    await plan();
    expect((await posts())[0]?.active).toBe(0);
  });
});

describe("a moved game", () => {
  const move = (id: string, startsAt: number) =>
    inServer((_, sql) => {
      const before = sql
        .exec<never>("SELECT * FROM games WHERE id = ?", id)
        .one();
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ? + 3600, previous_starts_at = ?, moved_at = 1, revision = revision + 1 WHERE id = ?",
        startsAt,
        startsAt,
        (before as { starts_at: number }).starts_at,
        id,
      );
      onChanged(sql, id, before, nowSeconds());
    });

  it("plans the unposted card again at the new open time", async () => {
    await seed();
    const lead = await openDays();
    const first = utc("2030-01-05T20:00:00Z");
    const id = await game(first + lead);
    await plan(first - DAY);
    expect((await posts())[0]?.publish_at).toBe(morning(first) * 1000);
    // A day earlier by the new start.
    const opens = utc("2030-01-05T07:00:00Z");
    await move(id, opens + lead);
    expect(await posts()).toEqual([]);
    await plan(opens - DAY);
    expect((await posts())[0]?.publish_at).toBe(morning(opens) * 1000);
  });

  it("plans a card moved across a daylight saving night at the new local open time", async () => {
    await seed();
    const lead = await openDays();
    // Spring forward in Los Angeles is 2030-03-10 02:00; the card opens at 9:00 AM local before and after.
    const before = utc("2030-03-09T20:00:00Z");
    const after = utc("2030-03-10T19:00:00Z");
    const id = await game(before + lead);
    await plan(before - DAY);
    await move(id, after + lead);
    await plan(after - DAY);
    expect((await posts())[0]?.publish_at).toBe(
      utc("2030-03-10T16:00:00Z") * 1000,
    );
  });

  it("stops the unposted card of a cancelled game and shows Cancelled on a posted one", async () => {
    await seed();
    const id = await game(nowSeconds() + DAY);
    await plan();
    await inServer((_, sql) => {
      const before = sql
        .exec<never>("SELECT * FROM games WHERE id = ?", id)
        .one();
      sql.exec(
        "UPDATE games SET status = 'cancelled', revision = revision + 1 WHERE id = ?",
        id,
      );
      onChanged(sql, id, before, nowSeconds());
    });
    expect((await posts())[0]?.active).toBe(0);
  });
});

describe("quiet hours on a daylight saving night", () => {
  const at = async (now: number, startsAt: number) => {
    await seed();
    await game(startsAt);
    await plan(now);
    return (await posts())[0]?.publish_at;
  };

  it("waits for 08:00 local after the clocks go forward", async () => {
    // 2027-03-13 22:30 PST; the game is 18:00 PDT on the 14th.
    expect(
      await at(utc("2027-03-14T06:30:00Z"), utc("2027-03-15T01:00:00Z")),
    ).toBe(utc("2027-03-14T15:00:00Z") * 1000);
  });

  it("waits for 08:00 local after the clocks go back", async () => {
    // 2027-11-06 22:30 PDT; the game is 18:00 PST on the 7th.
    expect(
      await at(utc("2027-11-07T05:30:00Z"), utc("2027-11-08T02:00:00Z")),
    ).toBe(utc("2027-11-07T16:00:00Z") * 1000);
  });

  it("never waits past an hour before the game", async () => {
    // 22:30 PST; the game starts at 23:00 PST, so the card cannot wait for the morning.
    const now = utc("2027-01-13T06:30:00Z");
    const published = await at(now, utc("2027-01-13T07:00:00Z"));
    expect(published).toBeLessThanOrEqual(now * 1000 + 1);
  });
});

const click = (customId: string, id?: string) =>
  interaction({
    ...(id ? { id } : {}),
    member,
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: { custom_id: customId },
  });
const answers = () =>
  inServer((_, sql) =>
    sql
      .exec<{ game_id: string; status: string }>(
        "SELECT game_id, status FROM availability ORDER BY game_id",
      )
      .toArray(),
  );

/** Kim, the Captain of the Blue Team, and the server's object known by its id. */
async function captain() {
  await inServer((_, sql) => {
    sql.exec("INSERT INTO people (id, name) VALUES ('cap', 'Kim Cap')");
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000061', 'cap', ?)",
      JSON.stringify([role, "100000000000000062"]),
    );
  });
  await runInDurableObject(workshop(), (_, state) => {
    const stored = state.storage.kv.get<object>("settings");
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: "100000000000000062",
    });
    state.storage.kv.put("guild-id", guildId);
  });
  // A direct message asks Discord for the member, and nothing else leaves.
  outbound.mockImplementation(async () =>
    Response.json({ user: { id: userId }, roles: [role] }),
  );
}

describe("answers", () => {
  it("records In, Maybe and Out with a private confirmation and bumps the card", async () => {
    await seed();
    const id = await game(nowSeconds() + DAY);
    await plan();
    const revision = () =>
      inServer((_, sql) =>
        sql
          .exec<{ revision: number }>("SELECT revision FROM posts")
          .toArray()
          .map((row) => row.revision),
      );
    const before = await revision();
    const reply = text(await workshop().handle(click(`tm:game:${id}:in`)));
    expect(reply).toContain("You are in");
    expect(reply).not.toContain("No positions set");
    expect(reply).toContain('"flags":');
    expect(await answers()).toEqual([{ game_id: id, status: "in" }]);
    expect((await revision())[0]).toBe((before[0] ?? 0) + 1);
    expect(
      text(await workshop().handle(click(`tm:game:${id}:maybe`))),
    ).toContain("You are a maybe");
    expect(text(await workshop().handle(click(`tm:game:${id}:out`)))).toContain(
      "You are out",
    );
    expect(await answers()).toEqual([{ game_id: id, status: "out" }]);
  });

  it("a redelivered interaction replays its reply and writes nothing", async () => {
    await seed();
    const id = await game(nowSeconds() + DAY);
    await plan();
    const first = interaction({
      member,
      type: 3,
      message: { id: "100000000000000050", flags: 64 },
      data: { custom_id: `tm:game:${id}:in` },
    });
    const one = text(await workshop().handle(first));
    const revision = () =>
      inServer(
        (_, sql) =>
          sql.exec<{ revision: number }>("SELECT revision FROM posts").one()
            .revision,
      );
    const after = await revision();
    // Another interaction changes the answer; the redelivery must not undo it.
    await workshop().handle(click(`tm:game:${id}:out`));
    const outRevision = await revision();
    const two = text(await workshop().handle(first));
    expect(two).toBe(one);
    expect(await answers()).toEqual([{ game_id: id, status: "out" }]);
    expect(await revision()).toBe(outRevision);
    expect(after).toBeLessThan(outRevision);
  });

  it("explains why an answer cannot be taken", async () => {
    await seed();
    const past = await game(nowSeconds() + 3600);
    const cancelled = await game(nowSeconds() + DAY, { status: "cancelled" });
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE games SET starts_at = ? WHERE id = ?",
        nowSeconds() - 1,
        past,
      ),
    );
    expect(text(await workshop().handle(click("tm:game:nope:in")))).toContain(
      "That game is gone. Nothing was saved",
    );
    expect(
      text(await workshop().handle(click(`tm:game:${cancelled}:in`))),
    ).toContain("is cancelled. Nobody needs your answer");
    expect(
      text(await workshop().handle(click(`tm:game:${past}:in`))),
    ).toContain("Your answer was not saved");
    await inServer((_, sql) => sql.exec("DELETE FROM team_roles"));
    const open = await game(nowSeconds() + DAY);
    expect(
      text(await workshop().handle(click(`tm:game:${open}:in`))),
    ).toContain("You are not on the Blue Team yet");
    expect(await answers()).toEqual([]);
  });

  it("answers the here button of a late player in a direct message", async () => {
    await seed();
    await captain();
    const id = await game(nowSeconds() + DAY);
    const next = await game(nowSeconds() + 2 * DAY);
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = ?",
        nowSeconds() - 60,
        nowSeconds() + 3600,
        id,
      ),
    );
    const dm = (custom_id: string) =>
      interaction({
        type: 3,
        guild_id: undefined,
        member: undefined,
        user: { id: userId, username: "Skater" },
        data: { custom_id },
      });
    const late = text(
      await workshop().handleDm(dm(`tm:dm:${guildId}:${id}:late`)),
    );
    const here = `tm:dm:${guildId}:${id}:here`;
    expect(late).toContain(here);
    const told = text(await workshop().handleDm(dm(here)));
    expect(told).toContain("Kim is told");
    expect(told).not.toContain(`tm:game:${id}`);
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET status = 'final' WHERE id = ?", id),
    );
    const played = text(
      await workshop().handleDm(dm(`tm:dm:${guildId}:${id}:in`)),
    );
    expect(played).toContain(`tm:dm:${guildId}:${next}:in`);
    expect(played).not.toContain("tm:game:");
  });

  it("tells the Captain about a new lateness, three times at most", async () => {
    // Noon in Los Angeles: Running late is open for tonight's game.
    vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
    await seed();
    await captain();
    const id = await game(nowSeconds() + 3600);
    await workshop().handle(click(`tm:game:${id}:in`));
    const late = async (minutes: number) => {
      await inServer((_, sql) => sql.exec("DELETE FROM notices"));
      const reply = text(
        await workshop().handle(
          interaction({
            member,
            type: 5,
            data: {
              custom_id: `tm:game:${id}:late-submit`,
              components: [
                {
                  type: 18,
                  component: {
                    type: 3,
                    custom_id: "minutes",
                    values: [String(minutes)],
                  },
                },
              ],
            },
          }),
        ),
      );
      const sent = await inServer(
        (_, sql) =>
          sql.exec("SELECT 1 FROM notices WHERE id LIKE 'late:%'").toArray()
            .length,
      );
      return { reply, sent };
    };
    const same = [];
    for (let press = 0; press < 10; press++) same.push((await late(10)).sent);
    expect(same).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const changing = [];
    for (let press = 0; press < 10; press++)
      changing.push(await late(press % 2 ? 10 : 20));
    expect(changing.map((one) => one.sent).slice(0, 3)).toEqual([1, 1, 0]);
    expect(changing.reduce((sum, one) => sum + one.sent, 0)).toBe(2);
    expect(changing[2]?.reply).not.toContain("Kim is told");
  });

  it("writes a Captain's name as words, with no mark and no mention", async () => {
    await seed();
    await captain();
    await inServer((_, sql) =>
      sql.exec("UPDATE people SET name = '**K**<@1>@here' WHERE id = 'cap'"),
    );
    const id = await game(nowSeconds() + DAY);
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE games SET starts_at = ? WHERE id = ?",
        nowSeconds() - 60,
        id,
      ),
    );
    const late = await workshop().handle(click(`tm:game:${id}:in`));
    const told = await workshop().handle(click(`tm:game:${id}:here`));
    for (const reply of [late, told]) {
      const words = (
        reply as unknown as { data: { components: { content?: string }[] } }
      ).data.components[0]?.content;
      expect(words).toContain("K");
      expect(words).not.toContain("**K**<@1>");
      expect(words).not.toContain("@here");
    }
  });

  it("warns about a clash and answers Out for the other game", async () => {
    await seed();
    const one = await game(nowSeconds() + DAY);
    const two = await game(nowSeconds() + DAY + 3600);
    await workshop().handle(click(`tm:game:${one}:in`));
    const reply = text(await workshop().handle(click(`tm:game:${two}:in`)));
    expect(reply).toContain("Which one do you play?");
    expect(reply).toContain(`tm:game:${one}:in-other:${two}`);
    expect(reply).toContain(`tm:game:${two}:out-other:${one}`);
    await workshop().handle(click(`tm:game:${two}:in-other:${one}`));
    expect(await answers()).toEqual([
      { game_id: one, status: "out" },
      { game_id: two, status: "in" },
    ]);
  });

  it("opens the Note modal and records timing and a note", async () => {
    await seed();
    const id = await game(nowSeconds() + DAY);
    const modal = text(await workshop().handle(click(`tm:game:${id}:note`)));
    expect(modal).toContain(`tm:game:${id}:note-submit`);
    const submit = interaction({
      member,
      type: 5,
      data: {
        custom_id: `tm:game:${id}:note-submit`,
        components: [
          {
            type: 18,
            component: { type: 3, custom_id: "answer", values: ["in"] },
          },
          {
            type: 18,
            component: { type: 3, custom_id: "timing", values: ["late"] },
          },
          {
            type: 18,
            component: { type: 4, custom_id: "note", value: "Parking" },
          },
        ],
      },
    } as never);
    const reply = text(await workshop().handle(submit));
    expect(reply).toContain("You are in");
    expect(reply).toContain("Running late");
    expect(reply).toContain("**Your note:** Parking");
    const row = await inServer((_, sql) =>
      sql
        .exec<{ timing: string; note: string }>(
          "SELECT timing, note FROM availability",
        )
        .one(),
    );
    expect(row).toEqual({ timing: "late", note: "Parking" });
  });
});

describe("the card", () => {
  it("shows role counts and the lineup state", async () => {
    await seed();
    const id = await game(nowSeconds() + DAY);
    await plan();
    await workshop().handle(click(`tm:game:${id}:in`));
    const card = await inServer((core) => {
      const post = core.storage.sql
        .exec<never>("SELECT * FROM posts WHERE id = ?", cardPostId(id))
        .one();
      return teamModule.posts?.["game-card"]?.render(core, post);
    });
    const body = text(card);
    expect(body).toContain("Blue Team vs Wolves");
    expect(body).toContain("**1 in:** Skater");
    expect(body).not.toContain("0 out");
    expect(body).toContain(`tm:game:${id}:in`);
  });

  it("groups the people In by their kind: a Goalie under Goalies, a Skater who once ranked Goalie under their skating position", async () => {
    await seed();
    const id = await game(nowSeconds() + DAY);
    await plan();
    await workshop().handle(click(`tm:game:${id}:in`));
    const render = () =>
      inServer((core) => {
        const post = core.storage.sql
          .exec<never>("SELECT * FROM posts WHERE id = ?", cardPostId(id))
          .one();
        return text(teamModule.posts?.["game-card"]?.render(core, post));
      });
    const save = (positions: Record<string, unknown>) =>
      inServer((_, sql) => {
        const who = sql
          .exec<{ person_id: string }>(
            "SELECT person_id FROM availability WHERE game_id = ?",
            id,
          )
          .one().person_id;
        savePositions(sql, who, positions, "self", who);
      });
    await save({ kind: "goalie" });
    expect(await render()).toContain("**1 in:** Skater in goal");
    await save({ kind: "skater", C: 1, W: null, D: null });
    const skater = await render();
    expect(skater).toContain("**1 in:** Skater up front");
  });

  it("shows Cancelled when its game is cancelled", async () => {
    await seed();
    const id = await game(nowSeconds() + DAY);
    await plan();
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = ?", id),
    );
    const card = await inServer((core) => {
      const post = core.storage.sql
        .exec<never>("SELECT * FROM posts WHERE id = ?", cardPostId(id))
        .one();
      return teamModule.posts?.["game-card"]?.render(core, post);
    });
    expect(JSON.stringify(card)).toContain("Cancelled");
    expect(JSON.stringify(card)).not.toContain(`tm:game:${id}:in`);
    // Only My games: the profile control belongs to My games alone.
    expect(JSON.stringify(card)).toContain("My games");
    expect(JSON.stringify(card)).not.toContain("profile:activity");
  });
});

describe("/team", () => {
  const team = () => interaction({ member, data: { name: "team" } });

  it("says so when there are no games, and nothing is reachable with teams off", async () => {
    await seed();
    expect(text(await workshop().handle(team()))).toContain("No games yet");
    const id = await game(nowSeconds() + DAY);
    await setTeams(false);
    expect(text(await workshop().handle(team()))).toContain("Teams are off");
    expect(text(await workshop().handle(click(`tm:game:${id}:in`)))).toContain(
      "Teams are off",
    );
    expect(await answers()).toEqual([]);
  });
});

describe("Turn on counts", () => {
  it("counts the games and posts that turning teams on starts", async () => {
    await seed({ on: false });
    await game(nowSeconds() + DAY);
    await game(nowSeconds() + 5 * DAY);
    // No quiet hours, so the count does not depend on the hour the test runs.
    await runInDurableObject(workshop(), (_, state) => {
      const settings = state.storage.kv.get<{ team?: object }>("settings");
      state.storage.kv.put("settings", {
        ...settings,
        team: { ...settings?.team, quietStart: "00:00", quietEnd: "00:00" },
      });
    });
    const dashboard = await workshop().dashboard(admin);
    expect(dashboard.teamModule.counts).toEqual({
      games: 2,
      teams: 1,
      posts: 2,
      channels: 1,
      now: 1,
    });
  });
});

describe("a card's picture", () => {
  const rendered = () =>
    inServer((core, sql) =>
      gameCard.render(
        core,
        sql.exec<Post>("SELECT * FROM posts WHERE module = 'team'").one(),
      ),
    );

  it("stands above the card, names the game in the game's own zone and replaces the small logo", async () => {
    await seed();
    // 9:30 PM on Thursday in Los Angeles is already Friday in UTC.
    const id = await game(utc("2030-01-04T05:30:00Z"));
    await inServer((_, sql) => {
      sql.exec("UPDATE games SET rink = 'Rink 2' WHERE id = ?", id);
    });
    await plan(utc("2030-01-03T20:00:00Z"));
    const card = await rendered();
    const alt = "Thu, Jan 3, 9:30 PM, Blue Team vs Wolves, Rink 2";
    expect(card?.pictures).toMatchObject([{ face: "announced", alt }]);
    const parts = card?.components ?? [];
    const at = parts.findIndex((part) => part.type === 12);
    expect(parts[at]).toMatchObject({
      items: [{ media: { url: "attachment://ticket.png" }, description: alt }],
    });
    expect(parts[at + 1]).toMatchObject({
      type: 10,
      content: "### Thu 9:30 PM vs Wolves. In or out?",
    });
    expect(text(card)).not.toContain('"accessory":{"type":11');
  });

  it("is not on a cancelled game's card", async () => {
    await seed();
    const id = await game(nowSeconds() + DAY);
    await plan();
    await inServer((_, sql) => {
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = ?", id);
    });
    const card = await rendered();
    expect(text(card)).toContain("Cancelled");
    expect(card?.pictures).toBeUndefined();
    expect((card?.components ?? []).some((part) => part.type === 12)).toBe(
      false,
    );
  });
});
