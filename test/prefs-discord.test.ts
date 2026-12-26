import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { dutyOptIns, saveDutyOptIns } from "../src/team/duties";
import { teamModule } from "../src/team/module";
import { playerPrefs, savePlayerPrefs } from "../src/team/player-prefs";
import { guildId, interaction, nextId, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const role = "100000000000000031";
const loneId = "100000000000000051";
const member = {
  user: { id: userId, username: "Skater" },
  roles: [role],
  permissions: "0",
};
const loner = {
  user: { id: loneId, username: "Loner" },
  roles: [],
  permissions: "0",
};
const text = (response: unknown) => JSON.stringify(response);

const inServer = <T>(run: (core: Core, sql: SqlStorage) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

const seed = () =>
  inServer((_, sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Purple Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      role,
    );
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t2', '100000000000000032', 'test', 0)",
    );
    sql.exec("INSERT INTO people (id, name) VALUES ('me', 'Skater')");
    sql.exec("INSERT INTO people (id, name) VALUES ('lone', 'Loner')");
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'me', ?)",
      userId,
      JSON.stringify([role]),
    );
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'lone', '[]')",
      loneId,
    );
  }).then(() =>
    runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("guild-id", guildId);
      state.storage.kv.put("settings", {
        timeZone: "America/Los_Angeles",
        captainRoleId: "",
        alternateRoleId: "",
        team: { quietStart: "22:00", quietEnd: "08:00" },
      });
    }),
  );

const press = (
  customId: string,
  values?: string[],
  who = member,
  id = nextId(),
) =>
  interaction({
    id,
    member: who,
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: { custom_id: customId, ...(values ? { values } : {}) },
  });

/** Every select of a reply by custom id, with the values it starts on. */
const selected = (reply: unknown) => {
  const found: Record<string, { values: string[]; defaults: string[] }> = {};
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const item = node as {
      type?: number;
      custom_id?: string;
      options?: { value: string; default?: boolean }[];
      components?: unknown[];
    };
    if (item.type === 3 && item.custom_id && item.options)
      found[item.custom_id] = {
        values: item.options.map((o) => o.value),
        defaults: item.options.filter((o) => o.default).map((o) => o.value),
      };
    for (const child of item.components ?? []) walk(child);
  };
  walk((reply as { data: unknown }).data);
  return found;
};

const saved = () => inServer((_, sql) => dutyOptIns(sql, "me"));
const rows = () =>
  inServer((_, sql) =>
    sql
      .exec<{ duty: string; at: number }>(
        "SELECT duty, at FROM duty_optins WHERE person_id = 'me' ORDER BY duty",
      )
      .toArray(),
  );

const user = { id: userId, username: "Skater" };
const dm = (customId: string, values?: string[]) => {
  outbound.mockImplementation(async () =>
    Response.json({ roles: [role], user }),
  );
  const { guild_id: _g, member: _m, ...rest } = press(customId, values);
  return workshop().handleDm({ ...rest, user });
};

describe("Duties in Discord", () => {
  it("opens one select per team the player is on, starting on the duties the web saved", async () => {
    await seed();
    await inServer((_, sql) =>
      saveDutyOptIns(sql, "me", "t1", ["water", "beer"], 100),
    );
    const open = (await workshop().handle(
      press("tm:me:-:duties"),
    )) as unknown as {
      type: number;
      data: { flags: number };
    };
    expect(open.type).toBe(7);
    expect(open.data.flags & 64).toBe(64);
    expect(open.data.flags & (1 << 15)).toBe(1 << 15);
    const json = text(open);
    expect(json).toContain("Blue Team");
    expect(json).not.toContain("Purple Team");
    expect(json).toContain("tm:me:t1:duties-save");
    expect(json).toContain("### Your turns: beer and water");
    const select = selected(open)["tm:me:t1:duties-save"];
    expect(select?.values).toEqual([
      "beer",
      "pucks",
      "water",
      "snacks",
      "laundry",
      "scorekeeper",
    ]);
    expect(select?.defaults).toEqual(["beer", "water"]);
  });

  it("says the next turn in words, and none for a game put away", async () => {
    await seed();
    const soon = Math.floor(Date.now() / 1000) + 3 * 86400;
    await inServer((_, sql) => {
      sql.exec(
        "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at) VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2027-01-01', '21:30', 'Wolves', 'manual', 'scheduled', 0, 0)",
        soon,
        soon + 3600,
      );
      sql.exec(
        "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES ('g1', 'beer', 'me', 'someone', 0)",
      );
    });
    // A turn has a picture, so the answer is queued to follow the press.
    const open = async () => {
      await workshop().handle(press("tm:me:-:duties"));
      return inServer((_, sql) =>
        sql
          .exec<{ response: string }>("SELECT response FROM replies")
          .toArray()
          .map((row) => row.response)
          .join(),
      );
    };
    expect(await open()).toContain("**Your turn:**");
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET archived_at = 1 WHERE id = 'g1'"),
    );
    expect(
      text(await workshop().handle(press("tm:me:-:duties"))),
    ).not.toContain("**Your turn:**");
  });

  it("saves the choice in place and the web reads it back; a duty kept keeps its date", async () => {
    await seed();
    await inServer((_, sql) => saveDutyOptIns(sql, "me", "t1", ["water"], 100));
    const reply = await workshop().handle(
      press("tm:me:t1:duties-save", ["water", "pucks"]),
    );
    expect((reply as unknown as { type: number }).type).toBe(7);
    expect(text(reply)).toContain("Duties saved");
    expect(await saved()).toEqual([
      { teamId: "t1", duties: ["pucks", "water"] },
    ]);
    const kept = (await rows()).find((row) => row.duty === "water");
    expect(kept?.at).toBe(100);
    // What the web saves afterwards is what Discord shows next.
    await inServer((_, sql) =>
      saveDutyOptIns(sql, "me", "t1", ["scorekeeper"], 200),
    );
    const again = await workshop().handle(press("tm:me:-:duties"));
    expect(selected(again)["tm:me:t1:duties-save"]?.defaults).toEqual([
      "scorekeeper",
    ]);
  });

  it("clears every duty when nothing is chosen", async () => {
    await seed();
    await inServer((_, sql) => saveDutyOptIns(sql, "me", "t1", ["beer"], 100));
    await workshop().handle(press("tm:me:t1:duties-save", []));
    expect(await saved()).toEqual([]);
  });

  it("writes once when Discord delivers the same press twice", async () => {
    await seed();
    const id = nextId();
    const first = await workshop().handle(
      press("tm:me:t1:duties-save", ["beer"], member, id),
    );
    // A redelivery, even with other values, replays the first answer and writes nothing.
    const second = await workshop().handle(
      press("tm:me:t1:duties-save", ["snacks"], member, id),
    );
    expect(text(second)).toBe(text(first));
    expect(await saved()).toEqual([{ teamId: "t1", duties: ["beer"] }]);
  });

  it("refuses a player on no team, another team and an unknown duty", async () => {
    await seed();
    expect(
      text(await workshop().handle(press("tm:me:-:duties", undefined, loner))),
    ).toContain("Not on a team yet");
    expect(
      text(
        await workshop().handle(press("tm:me:t1:duties-save", ["beer"], loner)),
      ),
    ).toContain("Not on this team");
    expect(
      text(await workshop().handle(press("tm:me:t2:duties-save", ["beer"]))),
    ).toContain("Not on this team");
    expect(
      text(await workshop().handle(press("tm:me:t1:duties-save", ["curling"]))),
    ).toContain("Choose a duty");
    expect(await rows()).toEqual([]);
  });

  it("opens and saves duties in a direct message", async () => {
    await seed();
    const open = await dm(`tm:dm:${guildId}:-:duties`);
    expect(selected(open)[`tm:dm:${guildId}:mg:t1:duties-save`]).toBeDefined();
    const reply = await dm(`tm:dm:${guildId}:t1:duties-save`, ["beer"]);
    expect(text(reply)).toContain("Duties saved");
    expect(await saved()).toEqual([{ teamId: "t1", duties: ["beer"] }]);
  });

  /** The player joins teams t3 to t<last>, each with a role of its own. */
  const joinTeams = async (last: number) => {
    const roleOf = (n: number) =>
      `1000000000000001${String(n).padStart(2, "0")}`;
    await inServer((_, sql) => {
      for (let n = 3; n <= last; n++) {
        sql.exec(
          "INSERT INTO teams (id, name) VALUES (?, ?)",
          `t${n}`,
          `Team ${String.fromCharCode(62 + n)}`,
        );
        sql.exec(
          "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
          `t${n}`,
          roleOf(n),
        );
      }
    });
    const roles = [role];
    for (let n = 3; n <= last; n++) roles.push(roleOf(n));
    return { ...member, roles };
  };

  it("shows all six teams of a player on six teams, with no page buttons", async () => {
    await seed();
    const six = await joinTeams(7);
    const open = await workshop().handle(
      press("tm:me:-:duties", undefined, six),
    );
    expect(Object.keys(selected(open))).toHaveLength(6);
    expect(text(open)).not.toContain("tm:me:1:duties");
  });

  it("pages teams past the message limit, in place, and keeps the page on save", async () => {
    await seed();
    const many = await joinTeams(14);
    const asMany = (customId: string, values?: string[]) =>
      press(customId, values, many);
    const first = await workshop().handle(asMany("tm:me:-:duties"));
    const firstIds = Object.keys(selected(first));
    expect(firstIds).toHaveLength(8);
    expect(text(first)).toContain("tm:me:1:duties");
    const second = (await workshop().handle(
      asMany("tm:me:1:duties"),
    )) as unknown as { type: number };
    expect(second.type).toBe(7);
    const secondIds = Object.keys(selected(second));
    expect(secondIds).toHaveLength(5);
    expect(secondIds.some((id) => firstIds.includes(id))).toBe(false);
    expect(text(second)).toContain("tm:me:0:duties");
    const team = secondIds[0]?.split(":")[2] ?? "";
    const savedOn = await workshop().handle(
      asMany(`tm:me:${team}:duties-save`, ["beer"]),
    );
    expect(Object.keys(selected(savedOn))).toEqual(secondIds);
  });

  it("is reached from My games through Everything, for a player on a team only", async () => {
    await seed();
    // Everything lists duties once a team has one on.
    await inServer((_, sql) => {
      sql.exec("INSERT INTO team_duties (team_id, duty) VALUES ('*', 'beer')");
    });
    const opened = async (who?: typeof loner) => {
      const next = text(
        await workshop().handle(press("tm:me:-:my-games", undefined, who)),
      );
      expect(next).toContain("tm:me:-:everything");
      return text(
        await workshop().handle(press("tm:me:-:everything", undefined, who)),
      );
    };
    expect(await opened()).toContain('"value":"duties"');
    expect(await opened(loner)).not.toContain('"value":"duties"');
  });
});

describe("Sub requests in Discord", () => {
  const prefs = (who: "me" | "lone" = "me") =>
    inServer((_, sql) => playerPrefs(sql, who));

  it("sets one deadline from Discord, reuses it on redelivery and lets the same player turn it off by DM", async () => {
    await seed();
    const open = await workshop().handle(press("tm:me:-:sub-prefs"));
    const control = "tm:me:0:sub-until";
    const choice = selected(open)[control]?.values[0] ?? "";
    expect(text(open)).toContain("Captains of your teams may ask you to sub");
    expect(text(open)).toContain("Those Captains see it");
    const first = press(control, [choice]);
    const saved = await workshop().handle(first);
    expect(text(saved)).toContain(`before 10:00 PM`);
    expect(selected(saved)["tm:me:1:sub-until"]?.defaults).toEqual([choice]);
    expect(text(await workshop().handle(first))).toBe(text(saved));
    const read = () =>
      inServer((_, sql) =>
        playerPrefs(sql, "me", Math.floor(Date.now() / 1000)),
      );
    expect((await read()).subAvailableUntil).toBe(Number(choice));
    expect(text(await workshop().handle(press(control, [choice])))).toContain(
      "Sub requests changed",
    );
    const stopped = await dm(`tm:dm:${guildId}:1:sub-until`, ["off"]);
    expect(text(stopped)).not.toContain("before <t:");
    expect((await read()).subAvailableUntil).toBeUndefined();
    expect(
      text(await workshop().handle(press("tm:me:2:sub-until", []))),
    ).toContain("24 hours");
    const hidden = await workshop().handle(press("tm:me:-:sub-who", ["off"]));
    expect(text(hidden)).not.toContain("sub-until");
  });

  it("opens on the default and says on each option what it changes", async () => {
    await seed();
    const open = await workshop().handle(press("tm:me:-:sub-prefs"));
    const json = text(open);
    expect(json).toContain("Only teams that list you as a sub");
    expect(json).not.toContain("Sub at any position.");
    const selects = selected(open);
    expect(selects["tm:me:-:sub-who"]?.values).toEqual(["any", "teams", "off"]);
    expect(selects["tm:me:-:sub-who"]?.defaults).toEqual(["teams"]);
    expect(selects["tm:me:-:sub-at"]?.values).toEqual(["C", "W", "D", "G"]);
    expect(selects["tm:me:-:sub-at"]?.defaults).toEqual([]);
  });

  it("starts on what the web saved and the web reads what Discord saves", async () => {
    await seed();
    await inServer((_, sql) =>
      savePlayerPrefs(sql, "me", {
        subRequests: "any",
        subPositions: ["D", "C"],
      }),
    );
    const open = await workshop().handle(press("tm:me:-:sub-prefs"));
    expect(selected(open)["tm:me:-:sub-who"]?.defaults).toEqual(["any"]);
    expect(selected(open)["tm:me:-:sub-at"]?.defaults).toEqual(["C", "D"]);

    const who = await workshop().handle(press("tm:me:-:sub-who", ["off"]));
    expect((who as unknown as { type: number }).type).toBe(7);
    expect(text(who)).toContain("Sub requests saved");
    const at = await workshop().handle(press("tm:me:-:sub-at", ["G", "W"]));
    expect(selected(at)["tm:me:-:sub-at"]?.defaults).toEqual(["W", "G"]);
    expect(await prefs()).toEqual({
      subRequests: "off",
      subPositions: ["W", "G"],
    });
    // Nothing chosen means any position, as on the web.
    await workshop().handle(press("tm:me:-:sub-at", []));
    expect((await prefs()).subPositions).toEqual([]);
  });

  it("keeps both of two preferences changed at once", async () => {
    await seed();
    await Promise.all([
      workshop().handle(press("tm:me:-:sub-who", ["any"])),
      workshop().handle(press("tm:me:-:sub-at", ["D"])),
    ]);
    expect(await prefs()).toEqual({
      subRequests: "any",
      subPositions: ["D"],
    });
  });

  it("writes once when Discord delivers the same press twice", async () => {
    await seed();
    const id = nextId();
    const first = await workshop().handle(
      press("tm:me:-:sub-who", ["any"], member, id),
    );
    const second = await workshop().handle(
      press("tm:me:-:sub-who", ["off"], member, id),
    );
    expect(text(second)).toBe(text(first));
    expect((await prefs()).subRequests).toBe("any");
  });

  it("refuses a value outside the choices and saves for a player on no team", async () => {
    await seed();
    expect(
      text(await workshop().handle(press("tm:me:-:sub-who", ["all"]))),
    ).toContain("Choose who may ask you to sub");
    expect(
      text(await workshop().handle(press("tm:me:-:sub-at", ["X"]))),
    ).toContain("Choose positions from C, W, D and G");
    expect(await prefs()).toEqual({ subRequests: "teams", subPositions: [] });
    await workshop().handle(press("tm:me:-:sub-who", ["off"], loner));
    expect((await prefs("lone")).subRequests).toBe("off");
  });

  it("opens and saves sub requests in a direct message", async () => {
    await seed();
    const open = await dm(`tm:dm:${guildId}:-:sub-prefs`);
    expect(selected(open)[`tm:dm:${guildId}:-:sub-who`]).toBeDefined();
    const reply = await dm(`tm:dm:${guildId}:-:sub-who`, ["any"]);
    expect(text(reply)).toContain("Sub requests saved");
    expect((await prefs()).subRequests).toBe("any");
  });

  it("is offered from My games", async () => {
    await seed();
    expect(text(await workshop().handle(press("tm:me:-:my-games")))).toContain(
      "tm:me:-:sub-prefs",
    );
  });
});
