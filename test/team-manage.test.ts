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
import { WRITE_REFUSAL } from "../src/copy";
import { customId } from "../src/team/manage-discord";
import { teamModule } from "../src/team/module";
import { gameSettings } from "../src/team/settings";
import { channelId, guildId, interaction, userId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

// The real team module in both modes; broken mode's stub steps aside for this file.
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const playerId = "100000000000000005";
const captain = {
  user: { id: userId, username: "Skater" },
  roles: [teamRole, captainRole],
  permissions: "0",
};
const player = {
  user: { id: playerId, username: "Rookie" },
  roles: [teamRole],
  permissions: "0",
};
const outsider = {
  user: { id: "100000000000000006", username: "Fan" },
  roles: [],
  permissions: "0",
};
const text = (response: unknown) => JSON.stringify(response);
const nowSeconds = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) => run(state.storage.sql));

/** Teams on; Blue Team with a Captain, a player with no reply, and a roster player with no Discord. */
async function seed() {
  await inServer((sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    for (const [id, name, discord] of [
      ["cap", "Skater", userId],
      ["pl", "Rookie", playerId],
      ["nodisc", "Kim", ""],
    ] as const) {
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
        id,
        name,
        id === "pl" ? "9" : "",
      );
      if (discord)
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
          discord,
          id,
          JSON.stringify(id === "cap" ? [teamRole, captainRole] : [teamRole]),
        );
    }
    sql.exec(
      "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'nodisc', 'test', 0)",
    );
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    const stored = state.storage.kv.get<Record<string, unknown>>("settings");
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: "",
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
  });
}

let games = 0;
const game = (startsAt = nowSeconds() + DAY) =>
  inServer((sql) => {
    const id = `g${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      startsAt,
      startsAt + 3600,
    );
    return id;
  });

const click = (
  customId: string,
  who = captain,
  extra: { id?: string; values?: string[] } = {},
) =>
  interaction({
    ...(extra.id ? { id: extra.id } : {}),
    member: who,
    channel_id: channelId,
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: {
      custom_id: customId,
      ...(extra.values ? { values: extra.values } : {}),
    },
  });
const send = (request: ReturnType<typeof interaction>) =>
  workshop().handle(request);
const answerRows = () =>
  inServer((sql) =>
    sql
      .exec<{
        person_id: string;
        status: string;
        source: string;
        set_by: string;
      }>(
        "SELECT person_id, status, source, set_by FROM availability ORDER BY person_id",
      )
      .toArray(),
  );
const nudges = () =>
  inServer((sql) =>
    sql
      .exec<{ person_id: string; by: string }>(
        "SELECT person_id, by FROM nudges ORDER BY person_id",
      )
      .toArray(),
  );
// A Discord heading carries no trailing period.
const said = WRITE_REFUSAL.replace(/\.$/, "");
const settings = () => inServer((sql) => gameSettings(sql, "t1"));

const settingsForm = (id: string, values: Record<string, string>) =>
  interaction({
    member: captain,
    type: 5,
    message: { id: "100000000000000050", flags: 64 },
    data: {
      custom_id: `tm:game:${id}:settings-submit`,
      components: Object.entries(values).map(([custom_id, value]) => ({
        type: 18,
        component: { type: 3, custom_id, values: [value] },
      })),
    },
  });

describe("Manage game access", () => {
  it("opens for the team's Captain in place, and refuses a player and an outsider", async () => {
    await seed();
    const id = await game();
    const open = (await send(click(`tm:game:${id}:manage`))) as unknown as {
      type: number;
    };
    expect(open.type).toBe(7);
    const body = text(open);
    expect(body).toContain("Rookie");
    expect(body).toContain("No reply");
    expect(body).toContain("cannot be reached here");
    expect(body).toContain(`tm:game:${id}:part`);
    const refused = text(await send(click(`tm:game:${id}:manage`, player)));
    expect(refused).toContain(said);
    expect(refused).toContain("Next");
    expect(text(await send(click(`tm:game:${id}:game`, player)))).toContain(
      said,
    );
    expect(text(await send(click(`tm:game:${id}:manage`, outsider)))).toContain(
      said,
    );
    expect(text(await send(click(`tm:game:nope:manage`)))).toContain(
      "That game is gone. Nothing was saved",
    );
  });

  it("answers a press on a shared post privately and leaves the post", async () => {
    await seed();
    const id = await game();
    const opened = (await send(
      interaction({
        member: captain,
        channel_id: channelId,
        type: 3,
        message: { id: "100000000000000051", flags: 32768 },
        data: { custom_id: `tm:game:${id}:manage` },
      }),
    )) as unknown as { type: number; data: { flags: number } };
    expect(opened.type).toBe(4);
    expect(opened.data.flags & 64).toBe(64);
  });

  it("is offered on the answer confirmation to the Captain only", async () => {
    await seed();
    const id = await game();
    expect(text(await send(click(`tm:game:${id}:in`)))).toContain(
      `tm:game:${id}:manage`,
    );
    expect(text(await send(click(`tm:game:${id}:in`, player)))).not.toContain(
      `:manage`,
    );
  });
});

describe("Manage game on a game that was called off", () => {
  const status = (id: string) =>
    inServer(
      (sql) =>
        sql
          .exec<{ status: string }>("SELECT status FROM games WHERE id = ?", id)
          .one().status,
    );

  it("shows what happened with Restore and Game day, and restores after a confirmation", async () => {
    await seed();
    const id = await game();
    await inServer((sql) =>
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = ?", id),
    );
    const panel = text(await send(click(`tm:game:${id}:manage`)));
    expect(panel).toContain("is cancelled");
    expect(panel).toContain("Restore game");
    expect(panel).toContain("Rally");
    expect(panel).not.toContain(`tm:game:${id}:part`);
    const ask = text(await send(click(`tm:game:${id}:restore`)));
    expect(ask).toContain("restore-confirm");
    expect(ask).toContain("Keep it");
    expect(await status(id)).toBe("cancelled");
    expect(
      text(await send(click(`tm:game:${id}:restore-confirm`, player))),
    ).toContain("Only a Captain, an Alternate or a manager can change games");
    expect(await status(id)).toBe("cancelled");
    await send(click(`tm:game:${id}:restore-confirm`));
    expect(await status(id)).toBe("scheduled");
  });

  it("a postponed game shows Postponed with no emoji and can be restored", async () => {
    await seed();
    const id = await game();
    await inServer((sql) =>
      sql.exec("UPDATE games SET status = 'postponed' WHERE id = ?", id),
    );
    const panel = text(await send(click(`tm:game:${id}:manage`)));
    expect(panel).toContain("is postponed");
    await send(click(`tm:game:${id}:restore-confirm`));
    expect(await status(id)).toBe("scheduled");
  });
});

describe("the Game part", () => {
  it("lists the parts of the game", async () => {
    await seed();
    const id = await game();
    const tab = text(await send(click(`tm:game:${id}:game`)));
    expect(tab).toContain(`tm:game:${id}:part"`);
    expect(tab).toContain('"value":"lines"');
  });
});

describe("answer for", () => {
  it("lets the Captain answer for a player and records who did it", async () => {
    await seed();
    const id = await game();
    const picked = await send(
      click(`tm:game:${id}:for`, captain, { values: ["pl"] }),
    );
    expect(text(picked)).toContain(`tm:game:${id}:in:pl`);
    const done = await send(click(`tm:game:${id}:in:pl`));
    expect((done as unknown as { type: number }).type).toBe(7);
    expect(await answerRows()).toEqual([
      { person_id: "pl", status: "in", source: "ca", set_by: "cap" },
    ]);
  });

  it("refuses a player, closes at the start and leaves nothing written", async () => {
    await seed();
    const id = await game();
    expect(text(await send(click(`tm:game:${id}:in:cap`, player)))).toContain(
      said,
    );
    expect(
      text(await send(click(`tm:game:${id}:for`, player, { values: ["cap"] }))),
    ).toContain(said);
    const started = await game(nowSeconds() + 3600);
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET starts_at = ? WHERE id = ?",
        nowSeconds() - 1,
        started,
      ),
    );
    const closed = text(await send(click(`tm:game:${started}:in:pl`)));
    expect(closed).toContain("Answers closed");
    expect(closed).toContain(`tm:game:${started}:manage`);
    expect(closed).not.toContain("profile:activity");
    expect(await answerRows()).toEqual([]);
  });

  it("a redelivered interaction replays its reply and writes nothing", async () => {
    await seed();
    const id = await game();
    const first = click(`tm:game:${id}:maybe:pl`);
    const one = text(await send(first));
    await send(click(`tm:game:${id}:out:pl`));
    expect(text(await send(first))).toBe(one);
    expect(await answerRows()).toEqual([
      { person_id: "pl", status: "out", source: "ca", set_by: "cap" },
    ]);
  });
});

describe("Nudge Now", () => {
  // Ten in the morning in Los Angeles: outside quiet hours.
  beforeEach(() => {
    vi.setSystemTime(new Date("2030-01-01T18:00:00Z"));
  });

  it("records once per player in 12 hours and says so", async () => {
    await seed();
    const id = await game();
    const sent = text(await send(click(`tm:game:${id}:nudge-send`)));
    expect(sent).toContain("is reminded");
    expect(await nudges()).toEqual([{ person_id: "pl", by: "cap" }]);
    expect(text(await send(click(`tm:game:${id}:nudge-send`)))).toContain(
      "Already reminded",
    );
    expect(await nudges()).toHaveLength(1);
    // The cooldown is stored, and a player is nudged once per start time: 13 hours on, still nobody.
    await inServer((sql) =>
      sql.exec("UPDATE nudges SET at = at - ?", 13 * 3600),
    );
    expect(text(await send(click(`tm:game:${id}:nudge-send`)))).toContain(
      "Already reminded",
    );
    expect(await nudges()).toHaveLength(1);
  });

  it("neither offers nor names a player whose reminders are not all on", async () => {
    await seed();
    const id = await game();
    await inServer((sql) =>
      sql.exec(
        "UPDATE profiles SET reminders = 'gameday' WHERE person_id = 'pl'",
      ),
    );
    const tab = text(await send(click(`tm:game:${id}:answers`)));
    expect(tab).not.toContain("nudge-send");
    const sent = text(await send(click(`tm:game:${id}:nudge-send`)));
    expect(sent).not.toContain("is reminded");
    expect(await nudges()).toEqual([]);
  });

  it("before the season starts the button stays disabled with its label, and a press says why", async () => {
    await seed();
    const id = await game();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', '1', '7', 0)",
      );
      sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '1', season_ref = '7', source = 'league' WHERE id = ?",
        id,
      );
    });
    const tab = text(await send(click(`tm:game:${id}:answers`)));
    expect(tab).toContain("Season not started");
    expect(tab).toContain(`"disabled":true`);
    const pressed = text(await send(click(`tm:game:${id}:nudge-send`)));
    expect(pressed).toContain("Season not started");
    expect(pressed).toContain(`tm:game:${id}:part`);
    expect(pressed).not.toContain("Nobody to nudge");
    expect(await nudges()).toEqual([]);
  });

  it("a game-day DM does not start the nudge cooldown", async () => {
    await seed();
    const id = await game();
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO nudges (game_id, person_id, at, by) VALUES (?, 'pl', ?, 'gameday')",
        id,
        nowSeconds() - 60,
      ),
    );
    const sent = text(await send(click(`tm:game:${id}:nudge-send`)));
    expect(sent).toContain("is reminded");
  });

  it("offers one reminder and an answer for somebody, and the parts below", async () => {
    await seed();
    const id = await game();
    const body = text(await send(click(`tm:game:${id}:answers`)));
    const at = (needle: string) => body.indexOf(needle);
    expect(at(`tm:game:${id}:nudge-send`)).toBeGreaterThan(-1);
    expect(at(`tm:game:${id}:nudge-send`)).toBeLessThan(
      at(`tm:game:${id}:for`),
    );
    expect(at(`tm:game:${id}:for`)).toBeLessThan(at(`tm:game:${id}:part`));
  });

  it("reminds neither the Captain who is sending nor a player who answered", async () => {
    await seed();
    const id = await game();
    await send(click(`tm:game:${id}:nudge-send`));
    expect(await nudges()).toEqual([{ person_id: "pl", by: "cap" }]);
  });

  it("refuses a player and a game that has started", async () => {
    await seed();
    const id = await game();
    expect(
      text(await send(click(`tm:game:${id}:nudge-send`, player))),
    ).toContain(said);
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET starts_at = ? WHERE id = ?",
        nowSeconds() - 1,
        id,
      ),
    );
    expect(text(await send(click(`tm:game:${id}:nudge-send`)))).toContain(
      "Answers closed",
    );
    expect(await nudges()).toEqual([]);
  });

  it("a redelivered Send nudge replays its reply and records nothing more", async () => {
    await seed();
    const id = await game();
    const first = click(`tm:game:${id}:nudge-send`);
    const one = text(await send(first));
    expect(text(await send(first))).toBe(one);
    expect(await nudges()).toHaveLength(1);
  });
});

describe("Dressed by", () => {
  it("shows the relative team deadline only after a Captain saves it", async () => {
    await seed();
    const id = await game();
    const open = `tm:game:${id}:dress`;
    expect(text(await send(click(open, player)))).not.toContain(
      "change-submit",
    );
    expect(text(await send(click(open)))).toContain("change-submit");
    const submit = (value: string, member = captain) =>
      send(
        interaction({
          member,
          type: 5,
          message: { id: "100000000000000050", flags: 64 },
          data: {
            custom_id: `tm:game:${id}:change-submit`,
            components: [
              {
                type: 18,
                component: { type: 3, custom_id: "dressed", values: [value] },
              },
            ],
          },
        }),
      );
    const minutes = () =>
      inServer(
        (sql) =>
          sql
            .exec<{ dress_minutes: number | null }>(
              "SELECT dress_minutes FROM games WHERE id = ?",
              id,
            )
            .one().dress_minutes,
      );
    await submit("20", player);
    expect(await minutes()).toBeNull();
    expect(text(await submit("10.5"))).toContain("whole minutes");
    expect(text(await submit("15"))).toMatch(/Dressed by \d{1,2}:\d{2} [AP]M/);
    expect(await minutes()).toBe(15);
    await submit("");
    expect(await minutes()).toBeNull();
  });
});

describe("Team settings", () => {
  it("has no settings on the game page", async () => {
    await seed();
    const id = await game();
    const tab = text(await send(click(`tm:game:${id}:game`)));
    expect(tab).not.toContain("forward line");
    expect(tab).not.toContain(":settings");
    expect(tab).not.toContain("/games/");
  });

  it("answers an old settings button or form without saving", async () => {
    await seed();
    const id = await game();
    const before = await settings();
    for (const reply of [
      await send(click(`tm:game:${id}:settings`)),
      await send(settingsForm(id, { max_lines: "4" })),
    ]) {
      expect(text(reply)).toContain("Settings are on the dashboard");
      expect(text(reply)).not.toContain("/teams");
      expect(text(reply)).not.toContain("settings-submit");
    }
    expect(await settings()).toEqual(before);
  });

  it("offers a Captain the game and a player their next one on an old settings button", async () => {
    await seed();
    const id = await game();
    const asCaptain = text(await send(click(`tm:game:${id}:settings`)));
    expect(asCaptain).toContain(`tm:game:${id}:manage`);
    const asPlayer = text(await send(click(`tm:game:${id}:settings`, player)));
    expect(asPlayer).toContain("tm:me:-:next");
    expect(asPlayer).not.toContain(`tm:game:${id}:manage`);
  });
});

describe("Nudge Now in quiet hours", () => {
  const at = (iso: string) => vi.setSystemTime(new Date(iso));
  it("holds the nudges until morning and says how many", async () => {
    await seed();
    at("2030-01-02T07:30:00Z"); // 23:30 in Los Angeles
    const id = await game(Date.parse("2030-01-02T20:00:00Z") / 1000);
    const sent = text(await send(click(`tm:game:${id}:nudge-send`)));
    expect(sent).toContain("Reminder held until 8:00 AM");
    expect(sent).not.toContain("is reminded");
    expect(await nudges()).toHaveLength(1);
  });

  it("sends nothing when the game is too close to wait, and says so", async () => {
    await seed();
    at("2030-01-02T07:30:00Z");
    const id = await game(Date.parse("2030-01-02T15:00:00Z") / 1000);
    const sent = text(await send(click(`tm:game:${id}:nudge-send`)));
    expect(sent).toContain("Not sent. Quiet hours, and the game is too close");
    expect(await nudges()).toEqual([]);
  });
});

describe("Answered for you", () => {
  beforeEach(() => {
    vi.setSystemTime(new Date("2030-01-01T18:00:00Z"));
  });
  const notices = (user: string) =>
    inServer((sql) =>
      sql
        .exec<{ id: string }>("SELECT id FROM notices WHERE user_id = ?", user)
        .toArray()
        .map((r) => r.id),
    );

  it("DMs the player an Answered for you, unless they chose fewer DMs", async () => {
    await seed();
    const id = await game();
    await send(click(`tm:game:${id}:in:pl`));
    expect(await notices(playerId)).toHaveLength(1);
    await inServer((sql) =>
      sql.exec(
        "UPDATE profiles SET reminders = 'essentials' WHERE person_id = 'pl'",
      ),
    );
    await send(click(`tm:game:${id}:out:pl`));
    expect(await notices(playerId)).toHaveLength(1);
  });
});

describe("Sync now on the Game tab", () => {
  it("is offered only for a team linked to the league", async () => {
    await seed();
    const id = await game();
    expect(text(await send(click(`tm:game:${id}:game`)))).not.toContain(
      `tm:game:${id}:sync`,
    );
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', '1', '2', '3', 'm', 0)",
      ),
    );
    expect(text(await send(click(`tm:game:${id}:game`)))).toContain(
      `tm:game:${id}:sync`,
    );
  });
});

describe("Sync now for a stopped team", () => {
  it("is offered while the team's source is on and not once it is stopped", async () => {
    await seed();
    const id = await game();
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', '1', '2', '3', 'm', 0)",
      ),
    );
    expect(text(await send(click(`tm:game:${id}:game`)))).toContain(
      `tm:game:${id}:sync`,
    );
    await inServer((sql) =>
      sql.exec("UPDATE team_league_sources SET source = 'none'"),
    );
    expect(text(await send(click(`tm:game:${id}:game`)))).not.toContain(
      `tm:game:${id}:sync`,
    );
  });
});

describe("custom ids", () => {
  it("throws on an id over 100 characters instead of cutting it", () => {
    expect(customId("a".repeat(100))).toHaveLength(100);
    expect(() => customId("a".repeat(101))).toThrow("too long");
  });
});

describe("After tab", () => {
  const admin = { ...player, permissions: "8" };
  const form = (id: string, values: Record<string, string>, who = captain) =>
    interaction({
      member: who,
      type: 5,
      message: { id: "100000000000000050", flags: 64 },
      data: {
        custom_id: `tm:game:${id}:result-submit`,
        components: Object.entries(values).map(([custom_id, value]) => ({
          type: 18,
          component:
            custom_id === "decidedIn"
              ? { type: 3, custom_id, values: [value] }
              : { type: 4, custom_id, value },
        })),
      },
    });
  const row = (id: string) =>
    inServer((sql) =>
      sql
        .exec<{
          status: string;
          result_source: string | null;
          goals_for: number | null;
        }>(
          "SELECT status, result_source, goals_for FROM games WHERE id = ?",
          id,
        )
        .one(),
    );

  it("opens for a Captain and is refused to a player and to a manager with no rank", async () => {
    await seed();
    const id = await game(nowSeconds() - 2 * 3600);
    const tab = text(await send(click(`tm:game:${id}:after`)));
    expect(tab).toContain("Enter the score");
    expect(tab).toContain("Confirm attendance");
    expect(tab).toContain("Pick the MVP");
    // A player is refused as on the web; a manager with no rank keeps the Game tab and never the After tab's controls.
    for (const action of ["after", "result"])
      expect(
        text(await send(click(`tm:game:${id}:${action}`, player))),
      ).toContain(said);
    expect(
      text(
        await send(click(`tm:game:${id}:mvp:-`, player, { values: ["pl"] })),
      ),
    ).toContain(said);
    const managed = text(await send(click(`tm:game:${id}:after`, admin)));
    expect(managed).not.toContain("Enter the score");
    expect(managed).not.toContain("Confirm attendance");
    expect(text(await send(click(`tm:game:${id}:result`, admin)))).toContain(
      "Captains and Alternates only",
    );
    expect(
      text(await send(click(`tm:game:${id}:mvp:-`, admin, { values: ["pl"] }))),
    ).toContain("Captains and Alternates only");
  });

  it("saves an unofficial result once, even when the interaction is delivered twice", async () => {
    await seed();
    const id = await game(nowSeconds() - 2 * 3600);
    const modal = text(await send(click(`tm:game:${id}:result`)));
    expect(modal).toContain(`tm:game:${id}:result-submit`);
    const submit = form(id, {
      goalsFor: "4",
      goalsAgainst: "2",
      decidedIn: "REG",
    });
    const first = text(await send(submit));
    expect(text(await send(submit))).toBe(first);
    expect(first).toContain("unofficial");
    expect(await row(id)).toEqual({
      status: "final",
      result_source: "ca",
      goals_for: 4,
    });
    const changes = await inServer(
      (sql) =>
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM game_changes WHERE game_id = ? AND field = 'result'",
            id,
          )
          .one().n,
    );
    expect(changes).toBe(1);
    // A finished game keeps the After tab, whichever tab was asked for.
    expect(text(await send(click(`tm:game:${id}:answers`)))).toContain(
      "Change the score",
    );
  });

  it("refuses a result before the game starts and a score that is not a number", async () => {
    await seed();
    const early = await game(nowSeconds() + 3600);
    expect(
      text(
        await send(
          form(early, { goalsFor: "1", goalsAgainst: "0", decidedIn: "REG" }),
        ),
      ),
    ).toContain("hasn’t started");
    const id = await game(nowSeconds() - 3600);
    expect(
      text(
        await send(
          form(id, { goalsFor: "x", goalsAgainst: "0", decidedIn: "REG" }),
        ),
      ),
    ).toContain("number");
    expect((await row(id)).status).toBe("scheduled");
  });

  /** A score form opened when `seen` stood. */
  const sends = (id: string, seen: string, ours: string, theirs: string) =>
    interaction({
      member: captain,
      type: 5,
      message: { id: "100000000000000050", flags: 64 },
      data: {
        custom_id: `tm:game:${id}:result-submit:${seen}`,
        components: [
          ["goalsFor", ours],
          ["goalsAgainst", theirs],
        ].map(([custom_id, value]) => ({
          type: 18,
          component: { type: 4, custom_id, value },
        })),
      },
    });

  it("keeps the score entered first and what the second one typed", async () => {
    await seed();
    const id = await game(nowSeconds() - 2 * 3600);
    await send(sends(id, "-", "4", "2"));
    const late = text(await send(sends(id, "-", "5", "2")));
    expect(late).toContain("entered 4–2 while you typed");
    expect(late).toContain("Your 5–2 is kept");
    expect(late).toContain(`tm:game:${id}:result:5.2.reg`);
    expect((await row(id)).goals_for).toBe(4);
    // Opened again, the form holds what was typed and knows what stands.
    const again = text(await send(click(`tm:game:${id}:result:5.2.reg`)));
    expect(again).toContain(`tm:game:${id}:result-submit:4.2.reg`);
    expect(again).toContain('"value":"5"');
    await send(sends(id, "4.2.reg", "5", "2"));
    expect((await row(id)).goals_for).toBe(5);
  });

  it("leaves the league's score and says so", async () => {
    await seed();
    const id = await game(nowSeconds() - 2 * 3600);
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET status = 'final', goals_for = 3, goals_against = 1, result = 'W', result_source = 'league' WHERE id = ?",
        id,
      ),
    );
    expect(text(await send(sends(id, "-", "4", "2")))).toContain(
      "The league’s score is in: 3–1. Nothing was saved",
    );
    expect((await row(id)).goals_for).toBe(3);
  });

  it("sets the MVP, and a stale select says who changed it instead of overwriting", async () => {
    await seed();
    const id = await game(nowSeconds() - 3600);
    const mvp = () =>
      inServer(
        (sql) =>
          sql
            .exec<{ person_id: string | null; version: number }>(
              "SELECT person_id, version FROM game_awards WHERE game_id = ?",
              id,
            )
            .toArray()[0],
      );
    await send(click(`tm:game:${id}:mvp:-`, captain, { values: ["pl"] }));
    expect(await mvp()).toEqual({ person_id: "pl", version: 0 });
    const stale = text(
      await send(click(`tm:game:${id}:mvp:-`, captain, { values: ["cap"] })),
    );
    expect(stale).toContain("just made");
    expect((await mvp())?.person_id).toBe("pl");
    await send(click(`tm:game:${id}:mvp:0`, captain, { values: ["cap"] }));
    expect(await mvp()).toEqual({ person_id: "cap", version: 1 });
  });

  it("keeps the MVP select within 25 options for a team with more than 24 candidates", async () => {
    await seed();
    const id = await game(nowSeconds() - 3600);
    await inServer((sql) => {
      for (let n = 0; n < 30; n++) {
        sql.exec(
          "INSERT INTO people (id, name, number) VALUES (?, ?, '')",
          `bulk${n}`,
          `Bulk ${n}`,
        );
        sql.exec(
          "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', ?, 'test', 0)",
          `bulk${n}`,
        );
      }
      sql.exec(
        "INSERT INTO game_awards (game_id, award, person_id, set_by, set_at, version) VALUES (?, 'mvp', 'bulk29', 'x', 0, 0)",
        id,
      );
    });
    const tab = (await send(click(`tm:game:${id}:fixmvp`))) as unknown;
    const selects: { options: { value: string }[] }[] = [];
    const walk = (node: unknown) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (node && typeof node === "object") {
        const value = node as {
          type?: number;
          options?: never;
          custom_id?: string;
        };
        // The list of the game's parts is under every one.
        if (
          value.type === 3 &&
          value.options &&
          !value.custom_id?.endsWith(":part")
        )
          selects.push(value as never);
        Object.values(node).forEach(walk);
      }
    };
    walk(tab);
    expect(selects).toHaveLength(1);
    const values = selects[0]?.options.map((option) => option.value) ?? [];
    expect(values.length).toBeLessThanOrEqual(25);
    expect(values).toContain("bulk29");
    expect(values).toContain("none");
  });

  it("confirms attendance once", async () => {
    await seed();
    const id = await game(nowSeconds() - 3600);
    const confirmed = () =>
      inServer(
        (sql) =>
          sql
            .exec<{ at: number | null }>(
              "SELECT roll_call_confirmed_at AS at FROM games WHERE id = ?",
              id,
            )
            .one().at,
      );
    expect(await confirmed()).toBeNull();
    await send(click(`tm:game:${id}:confirm-roll`));
    expect(await confirmed()).not.toBeNull();
    expect(text(await send(click(`tm:game:${id}:after`)))).not.toContain(
      "Confirm attendance",
    );
  });
});
