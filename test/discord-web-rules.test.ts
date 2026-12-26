import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  LEAD_DAYS_REFUSAL,
  LOGO_EMOJI_REFUSAL,
  MODULE_OFF,
  POSITIONS_UNAVAILABLE,
  REMINDER_LEVELS,
  WRITE_REFUSAL,
} from "../src/copy";
import { leadDays } from "../src/recurrence";
import {
  type Actor,
  DEFAULT_SETTINGS,
  validateSettings,
} from "../src/settings";
import { teamModule } from "../src/team/module";
import { readPositions } from "../src/team/positions";
import { reminderLevel } from "../src/team/reminders";
import { gameSettings } from "../src/team/settings";
import {
  admin,
  channelId,
  creation,
  failure,
  guildId,
  interaction,
  teamsOff,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const managerRole = "100000000000000043";
const otherTeamRole = "100000000000000044";
const people = {
  captain: {
    id: "100000000000000501",
    name: "Cap",
    roles: [teamRole, captainRole],
  },
  player: { id: "100000000000000502", name: "Rookie", roles: [teamRole] },
  manager: { id: "100000000000000503", name: "Boss", roles: [managerRole] },
  rival: {
    id: "100000000000000504",
    name: "Rival",
    roles: [otherTeamRole, captainRole],
  },
};
type Name = keyof typeof people;
const actor = (n: Name): Actor => ({ ...people[n], permissions: "0" });
const member = (n: Name) => ({
  user: { id: people[n].id, username: people[n].name },
  roles: people[n].roles,
  permissions: "0",
});
const text = (value: unknown) => JSON.stringify(value);
// A Discord heading carries no trailing period.
const said = WRITE_REFUSAL.replace(/\.$/, "");
const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) => run(state.storage.sql));

async function seed() {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    sql.exec("DELETE FROM games");
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t2', 'Red Team')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    sql.exec(
      "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t2', ?, 'test', 0)",
      otherTeamRole,
    );
    for (const n of Object.keys(people) as Name[]) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name, number) VALUES (?, ?, '')",
        n,
        people[n].name,
      );
      sql.exec(
        "INSERT OR REPLACE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        people[n].id,
        n,
        JSON.stringify(people[n].roles),
      );
    }
    const stored = state.storage.kv.get<object>("settings") ?? {};
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: "",
      managerRoleIds: [managerRole],
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
}

let games = 0;
const game = (status = "scheduled") =>
  inServer((sql) => {
    const id = `dw${++games}`;
    const at = Math.floor(Date.now() / 1000) + 86400;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', ?, 0, 0)`,
      id,
      at,
      at + 3600,
      status,
    );
    return id;
  });
const status = (id: string) =>
  inServer(
    (sql) =>
      sql
        .exec<{ status: string }>("SELECT status FROM games WHERE id = ?", id)
        .one().status,
  );
const discord = (n: Name, customId: string, values?: string[]) =>
  workshop().handle(
    interaction({
      member: member(n),
      channel_id: channelId,
      type: 3,
      message: { id: "100000000000000050", flags: 64 },
      data: { custom_id: customId, ...(values ? { values } : {}) },
    }),
  );
const web = async (n: Name, body: Record<string, unknown>) => {
  const out = await workshop().submitTeam(actor(n), {
    requestId: crypto.randomUUID(),
    ...body,
  });
  return "error" in out ? out.error : "";
};

// The dashboard's team actions are the manager's: a Captain works in Discord and Game Day.
const MANAGER_ONLY = "Only a manager can do this.";

describe("game settings: one guard", () => {
  it("lets a manager save on the web, refuses a Captain and a player", async () => {
    await seed();
    const before = (await inServer((sql) => gameSettings(sql, "t1"))).max_lines;
    expect(
      await web("captain", {
        action: "settings-team",
        teamId: "t1",
        patch: { max_lines: 1 },
      }),
    ).toBe(MANAGER_ONLY);
    expect((await inServer((sql) => gameSettings(sql, "t1"))).max_lines).toBe(
      before,
    );
    expect(
      await web("manager", {
        action: "settings-team",
        teamId: "t1",
        patch: { max_lines: 3 },
      }),
    ).toBe("");
    expect((await inServer((sql) => gameSettings(sql, "t1"))).max_lines).toBe(
      3,
    );
    expect(
      await web("player", {
        action: "settings-team",
        teamId: "t1",
        patch: { max_lines: 4 },
      }),
    ).toBe(MANAGER_ONLY);
    expect((await inServer((sql) => gameSettings(sql, "t1"))).max_lines).toBe(
      3,
    );
  });
});

describe("restore a game: one rule", () => {
  it("a manager without a rank may restore on both surfaces; a player may not", async () => {
    await seed();
    const cancelled = async () => {
      const id = await game("cancelled");
      return id;
    };
    for (const n of ["captain", "manager"] as Name[]) {
      const a = await cancelled();
      await discord(n, `tm:game:${a}:restore-confirm`);
      expect(await status(a)).toBe("scheduled");
      const b = await cancelled();
      expect(await web(n, { action: "game-restore", id: b })).toBe(
        n === "captain" ? MANAGER_ONLY : "",
      );
      expect(await status(b)).toBe(n === "captain" ? "cancelled" : "scheduled");
    }
    const c = await cancelled();
    expect(
      text(await discord("player", `tm:game:${c}:restore-confirm`)),
    ).toContain(said);
    expect(await web("player", { action: "game-restore", id: c })).toBe(
      MANAGER_ONLY,
    );
    expect(await status(c)).toBe("cancelled");
  });
});

const control = (id: string, action: string) => `"tm:game:${id}:${action}"`;

describe("a manager without a rank, through Manage game", () => {
  it("opens Manage game and sees the game with no settings or write controls", async () => {
    await seed();
    const id = await game();
    const panel = text(await discord("manager", `tm:game:${id}:manage`));
    expect(panel).toContain(`/games/${id}`);
    for (const hidden of [
      "part",
      "nudge-send",
      "for",
      "answers",
      "lineup",
      "game",
      "nudge",
      "settings",
    ])
      expect(panel).not.toContain(control(id, hidden));
    for (const tab of ["answers", "back", "game"])
      expect(
        text(await discord("manager", `tm:game:${id}:${tab}`)),
      ).not.toContain(control(id, "settings"));
  });

  it("restores a cancelled game and gets a panel they can use", async () => {
    await seed();
    const id = await game("cancelled");
    const panel = text(await discord("manager", `tm:game:${id}:manage`));
    expect(panel).toContain(control(id, "restore"));
    const ask = text(await discord("manager", `tm:game:${id}:restore`));
    expect(ask).toContain(control(id, "restore-confirm"));
    const after = text(
      await discord("manager", `tm:game:${id}:restore-confirm`),
    );
    expect(await status(id)).toBe("scheduled");
    for (const hidden of [
      "part",
      "nudge-send",
      "for",
      "answers",
      "lineup",
      "nudge",
    ])
      expect(after).not.toContain(control(id, hidden));
  });

  it("never gets the After tab's controls, on a game under way or a finished one", async () => {
    await seed();
    const ids = [await game(), await game("final")];
    await inServer((sql) => {
      sql.exec("UPDATE games SET starts_at = 1, ends_at = 2");
    });
    for (const id of ids) {
      for (const action of ["manage", "after"]) {
        const panel = text(await discord("manager", `tm:game:${id}:${action}`));
        for (const hidden of [
          "part",
          "nudge-send",
          "for",
          "answers",
          "lineup",
          "after",
          "result",
          "all-showed",
          "confirm-roll",
        ])
          expect(panel).not.toContain(control(id, hidden));
        expect(panel).not.toContain(`tm:game:${id}:mvp:`);
      }
    }
  });

  it("is refused every Captain-only control when pressed directly", async () => {
    await seed();
    const id = await game();
    const snapshot = () =>
      inServer((sql) =>
        ["availability", "roster_slots", "attendance", "rosters"].map((table) =>
          sql.exec(`SELECT * FROM ${table} ORDER BY rowid`).toArray(),
        ),
      );
    const before = await snapshot();
    outbound.mockClear();
    for (const action of [
      "lineup",
      "move:1",
      "update",
      "rebuild",
      "rebuild-confirm",
      "scratch",
      "for",
      "names:0",
      "nudge-send",
      "nudge-send:player",
      "late-anyway:player",
      "duty",
      "set-duty:beer",
      "sit:0",
      "swap:0",
      "swap-submit:0",
      "publish-anyway:0.x",
      "approve",
      "approve-submit",
    ])
      expect(
        text(await discord("manager", `tm:game:${id}:${action}`)),
        action,
      ).toContain("Captains and Alternates only");
    for (const part of ["lines", "duties", "subs"])
      expect(
        text(await discord("manager", `tm:game:${id}:part`, [part])),
        part,
      ).toContain("Captains and Alternates only");
    const typed = await workshop().handle(
      interaction({
        member: member("manager"),
        channel_id: channelId,
        type: 5,
        message: { id: "100000000000000050", flags: 64 },
        data: {
          custom_id: `tm:game:${id}:take-submit:player`,
          components: [
            {
              type: 18,
              component: { type: 3, custom_id: "a", values: ["in"] },
            },
          ],
        },
      }),
    );
    expect(text(typed), "take-submit").toContain(
      "Captains and Alternates only",
    );
    // An older message's Nudge opens the game a manager always had, without a Captain's controls.
    const old = text(await discord("manager", `tm:game:${id}:nudge`));
    expect(old).toContain(`/games/${id}`);
    for (const hidden of ["part", "nudge-send", "for"])
      expect(old).not.toContain(control(id, hidden));
    expect(await status(id)).toBe("scheduled");
    expect(await snapshot()).toEqual(before);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("keeps a Captain's full panel", async () => {
    await seed();
    const id = await game();
    const panel = text(await discord("captain", `tm:game:${id}:manage`));
    expect(panel).toContain(control(id, "part"));
  });
});

describe("a Captain of another team", () => {
  it("is refused on Discord, and on the web as a non-manager", async () => {
    await seed();
    const id = await game();
    const cancelled = await game("cancelled");
    for (const custom of [
      `tm:game:${id}:manage`,
      `tm:game:${id}:game`,
      `tm:game:${cancelled}:restore-confirm`,
    ])
      expect(text(await discord("rival", custom))).toContain(said);
    expect(
      await web("rival", {
        action: "settings-team",
        teamId: "t1",
        patch: { max_lines: 1 },
      }),
    ).toBe(MANAGER_ONLY);
    expect(await web("rival", { action: "game-restore", id: cancelled })).toBe(
      MANAGER_ONLY,
    );
    expect(await status(cancelled)).toBe("cancelled");
    expect(
      (await inServer((sql) => gameSettings(sql, "t1"))).max_lines,
    ).not.toBe(1);
  });
});

const ranking = { C: 1, W: 2, D: 3 };
const ranks = (person: string) => inServer((sql) => readPositions(sql, person));
const positionsModal = (n: Name) =>
  workshop().handle(
    interaction({
      member: member(n),
      type: 5,
      message: { flags: 64 } as never,
      data: {
        custom_id: "tm:me:-:ranks-submit",
        components: Object.entries(ranking).map(([p, v]) => ({
          type: 18,
          component: { type: 3, custom_id: p, values: [String(v)] },
        })),
      },
    }),
  );
const profileSave = async (who: Actor, profileId?: string) => {
  const out = await workshop().submitProfile(who, {
    requestId: crypto.randomUUID(),
    action: "positions-save",
    positions: { kind: "skater", ...ranking },
    ...(profileId ? { profileId } : {}),
  });
  return "error" in out ? String(out.error) : "";
};

describe("positions: one gate on every surface", () => {
  it("saves only a person's own, on the profile route", async () => {
    await seed();
    expect(await profileSave(actor("player"))).toBe("");
    expect((await ranks("player"))?.source).toBe("self");
    await inServer((sql) =>
      sql.exec(
        "DELETE FROM player_kinds WHERE person_id = 'captain'; DELETE FROM position_ranks WHERE person_id = 'captain'",
      ),
    );
    // A player, an operator who is not a manager, and a manager operator: none saves another person's.
    expect(await profileSave(actor("player"), people.captain.id)).not.toBe("");
    const operator = { ...actor("player"), permissions: "32" };
    expect(await profileSave(operator, people.captain.id)).toBe(
      POSITIONS_UNAVAILABLE,
    );
    const boss = { ...actor("manager"), permissions: "32" };
    expect(await profileSave(boss, people.captain.id)).toBe(
      POSITIONS_UNAVAILABLE,
    );
    expect(await ranks("captain")).toBeNull();
  });

  it("lets a Captain save their own on the profile route and no one else's", async () => {
    await seed();
    await inServer((sql) =>
      sql.exec(
        "DELETE FROM player_kinds WHERE person_id IN ('captain', 'player'); DELETE FROM position_ranks WHERE person_id IN ('captain', 'player')",
      ),
    );
    expect(await profileSave(actor("captain"), people.player.id)).not.toBe("");
    expect(await ranks("player")).toBeNull();
    expect(await profileSave(actor("captain"))).toBe("");
    expect((await ranks("captain"))?.source).toBe("self");
  });

  it("refuses with the module-off words on Discord, /api/team and the profile", async () => {
    await seed();
    await teamsOff();
    const off = `${MODULE_OFF.team}.`;
    expect(text(await positionsModal("captain"))).toContain(MODULE_OFF.team);
    expect(
      await web("captain", {
        action: "positions",
        positions: { kind: "skater", ...ranking },
      }),
    ).toBe(off);
    expect(await profileSave(actor("captain"))).toBe(off);
    expect(await ranks("captain")).toBeNull();
  });
});

describe("announcement lead time: one rule", () => {
  it("refuses 61 days on Discord /post, the web schedule and the settings default", async () => {
    await seed();
    const post = text(
      await workshop().handle(
        creation(3, [{ name: "post_days_before", type: 4, value: 61 }]),
      ),
    );
    expect(post).toContain(LEAD_DAYS_REFUSAL.replace(/\.$/, ""));
    outbound.mockImplementation(async () =>
      Response.json({ id: "1", guild_id: guildId, type: 0 }),
    );
    const schedule = await failure((w) =>
      w.mutate(admin, guildId, {
        requestId: crypto.randomUUID(),
        action: "schedule",
        channelId,
        daysBefore: 61,
        sessions: [
          { date: "2030-01-08", time: "18:00", description: "Game", slots: 3 },
        ],
      }),
    );
    expect(schedule).toBe(LEAD_DAYS_REFUSAL);
    expect(() =>
      validateSettings({ ...DEFAULT_SETTINGS, announcementDaysBefore: 61 }),
    ).toThrow(LEAD_DAYS_REFUSAL);
    for (const ok of [0, 60]) expect(leadDays(ok)).toBe(ok);
  });
});

describe("team logo: one rule", () => {
  it("refuses a plain word on the web and saves a custom emoji", async () => {
    await seed();
    const operator = { ...actor("manager"), permissions: "32" };
    const save = async (body: Record<string, unknown>) => {
      const out = await workshop().submitProfile(operator, {
        requestId: crypto.randomUUID(),
        action: "team-save",
        ...body,
      });
      return "error" in out ? String(out.error) : "";
    };
    expect(
      await save({ name: "Hawks", logoEmojiId: "abc", logoEmojiName: "hawks" }),
    ).toBe(LOGO_EMOJI_REFUSAL);
    expect(
      await save({
        name: "Owls",
        logoEmojiId: "1580191576469282856",
        logoEmojiName: "game",
      }),
    ).toBe("");
    expect(
      await save({
        name: "Hawks",
        logoEmojiId: "123456789012345679",
        logoEmojiName: "hawks",
      }),
    ).toBe("");
    const logos = await inServer((sql) =>
      sql
        .exec<{ name: string; logo_emoji_id: string; logo_emoji_name: string }>(
          "SELECT name, logo_emoji_id, logo_emoji_name FROM teams WHERE name IN ('Owls', 'Hawks') ORDER BY name",
        )
        .toArray(),
    );
    expect(logos).toEqual([
      {
        name: "Hawks",
        logo_emoji_id: "123456789012345679",
        logo_emoji_name: "hawks",
      },
      {
        name: "Owls",
        logo_emoji_id: "1580191576469282856",
        logo_emoji_name: "game",
      },
    ]);
  });
});

describe("reminders level: through the Discord modal", () => {
  it("refuses an unknown level and saves a known one", async () => {
    await seed();
    const pick = (value: string) =>
      workshop().handle(
        interaction({
          member: member("captain"),
          type: 5,
          message: { flags: 64 } as never,
          data: {
            custom_id: "tm:me:-:reminders-submit",
            components: [
              {
                type: 18,
                component: { type: 3, custom_id: "level", values: [value] },
              },
            ],
          },
        }),
      );
    expect(text(await pick("bogus"))).toContain("Choose a reminder level");
    expect(await inServer((sql) => reminderLevel(sql, "captain"))).toBe(
      REMINDER_LEVELS[0].value,
    );
    await pick(REMINDER_LEVELS[1].value);
    expect(await inServer((sql) => reminderLevel(sql, "captain"))).toBe(
      REMINDER_LEVELS[1].value,
    );
  });
});
