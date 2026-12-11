import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { dutyOptIns, saveDutyOptIns } from "../src/team/duties";
import { teamModule } from "../src/team/module";
import { playerPrefs, savePlayerPrefs } from "../src/team/player-prefs";
import { guildId, interaction, nextId, userId, workshop } from "./helpers";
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
    expect(open.type).toBe(4);
    expect(open.data.flags & 64).toBe(64);
    expect(open.data.flags & (1 << 15)).toBe(1 << 15);
    const json = text(open);
    expect(json).toContain("Blue Team");
    expect(json).not.toContain("Purple Team");
    expect(json).toContain("tm:me:t1:duties-save");
    expect(json).toContain("Captains can pick you.");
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

  it("is offered from My games to a player on a team and not to one on none", async () => {
    await seed();
    expect(text(await workshop().handle(press("tm:me:-:my-games")))).toContain(
      "tm:me:-:duties",
    );
    expect(
      text(
        await workshop().handle(press("tm:me:-:my-games", undefined, loner)),
      ),
    ).not.toContain("tm:me:-:duties");
  });
});

describe("Sub requests in Discord", () => {
  const prefs = (who: "me" | "lone" = "me") =>
    inServer((_, sql) => playerPrefs(sql, who));

  it("opens on the default and says under each select what it changes", async () => {
    await seed();
    const open = await workshop().handle(press("tm:me:-:sub-prefs"));
    const json = text(open);
    expect(json).toContain("Asks from your teams");
    expect(json).toContain("Sub at any position.");
    const selects = selected(open);
    expect(selects["tm:me:-:sub-who"]?.values).toEqual(["off", "teams", "any"]);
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
    expect(text(open)).toContain("Sub at Center, Defense.");

    const who = await workshop().handle(press("tm:me:-:sub-who", ["off"]));
    expect((who as unknown as { type: number }).type).toBe(7);
    expect(text(who)).toContain("Sub requests saved");
    expect(text(who)).toContain("No sub asks");
    const at = await workshop().handle(press("tm:me:-:sub-at", ["G", "W"]));
    expect(text(at)).toContain("Sub at Wing, Goalie.");
    expect(await prefs()).toEqual({
      subRequests: "off",
      subPositions: ["W", "G"],
    });
    // Nothing chosen means any position, as on the web.
    await workshop().handle(press("tm:me:-:sub-at", []));
    expect((await prefs()).subPositions).toEqual([]);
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

  it("is offered from My games", async () => {
    await seed();
    expect(text(await workshop().handle(press("tm:me:-:my-games")))).toContain(
      "tm:me:-:sub-prefs",
    );
  });
});
