import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REMINDER_LEVELS } from "../src/copy";
import { LOGO_EMOJI_REFUSAL, parseLogoEmoji } from "../src/core/team-logos";
import { InputError } from "../src/errors";
import { LEAD_DAYS_REFUSAL, leadDays } from "../src/recurrence";
import type { Actor } from "../src/settings";
import { WRITE_REFUSAL } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { POSITIONS_UNAVAILABLE, positionsPerson } from "../src/team/positions";
import { reminderLevel, saveReminderLevel } from "../src/team/reminders";
import { gameSettings } from "../src/team/settings";
import { channelId, guildId, interaction, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const managerRole = "100000000000000043";
const people = {
  captain: {
    id: "100000000000000501",
    name: "Cap",
    roles: [teamRole, captainRole],
  },
  player: { id: "100000000000000502", name: "Rookie", roles: [teamRole] },
  manager: { id: "100000000000000503", name: "Boss", roles: [managerRole] },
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
      "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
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
const discord = (n: Name, customId: string) =>
  workshop().handle(
    interaction({
      member: member(n),
      channel_id: channelId,
      type: 3,
      message: { id: "100000000000000050", flags: 64 },
      data: { custom_id: customId },
    }),
  );
const web = async (n: Name, body: Record<string, unknown>) => {
  const out = await workshop().submitTeam(actor(n), {
    requestId: crypto.randomUUID(),
    ...body,
  });
  return "error" in out ? out.error : "";
};

describe("game settings: one guard", () => {
  it("lets a Captain and a manager save, refuses a player the same way", async () => {
    await seed();
    const id = await game();
    const modal = (n: Name, lines: number) =>
      workshop().handle(
        interaction({
          member: member(n),
          type: 5,
          message: { id: "100000000000000050", flags: 64 },
          data: {
            custom_id: `tm:game:${id}:settings-submit`,
            components: [
              {
                type: 18,
                component: {
                  type: 3,
                  custom_id: "max_lines",
                  values: [String(lines)],
                },
              },
            ],
          },
        }),
      );
    let lines = 0;
    for (const n of ["captain", "manager"] as Name[]) {
      lines = n === "captain" ? 2 : 4;
      expect(text(await modal(n, lines))).not.toContain(said);
      expect((await inServer((sql) => gameSettings(sql, "t1"))).max_lines).toBe(
        lines,
      );
      lines--;
      expect(
        await web(n, {
          action: "settings-team",
          teamId: "t1",
          patch: { max_lines: lines },
        }),
      ).toBe("");
      expect((await inServer((sql) => gameSettings(sql, "t1"))).max_lines).toBe(
        lines,
      );
    }
    const before = lines;
    expect(text(await modal("player", 9))).toContain(said);
    expect(
      await web("player", {
        action: "settings-team",
        teamId: "t1",
        patch: { max_lines: 9 },
      }),
    ).toBe(WRITE_REFUSAL);
    expect((await inServer((sql) => gameSettings(sql, "t1"))).max_lines).toBe(
      before,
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
      expect(await web(n, { action: "game-restore", id: b })).toBe("");
      expect(await status(b)).toBe("scheduled");
    }
    const c = await cancelled();
    expect(
      text(await discord("player", `tm:game:${c}:restore-confirm`)),
    ).toContain(said);
    expect(await web("player", { action: "game-restore", id: c })).toBe(
      WRITE_REFUSAL,
    );
    expect(await status(c)).toBe("cancelled");
  });
});

describe("positions: one gate", () => {
  it("refuses another person's profile and a missing person with the same copy", async () => {
    await seed();
    const ranking = { C: 1, W: 2, D: 3, G: 4 };
    const gate = { off: null, actorId: people.captain.id };
    expect(
      await web("captain", { action: "positions", positions: ranking }),
    ).toBe("");
    await inServer((sql) => {
      const other = { ...gate, profileId: people.player.id };
      expect(() => positionsPerson(sql, { ...other, manager: false })).toThrow(
        POSITIONS_UNAVAILABLE,
      );
      expect(positionsPerson(sql, { ...other, manager: true })).toBe("player");
      expect(() =>
        positionsPerson(sql, {
          off: null,
          actorId: "100000000000000999",
          manager: false,
        }),
      ).toThrow(POSITIONS_UNAVAILABLE);
      expect(() =>
        positionsPerson(sql, {
          off: "Team management is off.",
          actorId: people.captain.id,
          manager: true,
        }),
      ).toThrow("Team management is off.");
    });
  });
});

describe("shared values", () => {
  it("team logo: one validator and one message", () => {
    expect(parseLogoEmoji("")).toBeNull();
    expect(parseLogoEmoji("<:blue:123456789012345678>")).toEqual({
      id: "123456789012345678",
      name: "blue",
    });
    expect(() => parseLogoEmoji("blue")).toThrow(LOGO_EMOJI_REFUSAL);
  });
  it("announcement lead time: 0 to 60 days, one message", () => {
    for (const ok of [0, 1, 60]) expect(leadDays(ok)).toBe(ok);
    for (const bad of [-1, 61, 1.5, "3", undefined])
      expect(() => leadDays(bad)).toThrow(new InputError(LEAD_DAYS_REFUSAL));
  });
  it("reminders level: saved through the domain function", async () => {
    await seed();
    await inServer((sql) => {
      saveReminderLevel(sql, people.captain.id, REMINDER_LEVELS[1].value);
      expect(reminderLevel(sql, "captain")).toBe(REMINDER_LEVELS[1].value);
      expect(() => saveReminderLevel(sql, people.captain.id, "bogus")).toThrow(
        "Choose a reminder level.",
      );
      expect(() => saveReminderLevel(sql, "100000000000000999", "all")).toThrow(
        "Profile not found.",
      );
    });
  });
});
