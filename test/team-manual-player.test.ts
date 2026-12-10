import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SERVER_PAUSED, WRITE_REFUSAL } from "../src/copy";
import type { Who } from "../src/team/games";
import { addManualPlayer } from "../src/team/manual-player";
import { teamModule } from "../src/team/module";
import { playerKind } from "../src/team/positions";
import { ensureRoster, readRoster } from "../src/team/roster";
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
// A Discord heading carries no trailing period.

const NOW = 1_800_000_000;
const who = (
  rank: "captain" | "alternate" | "player" | null,
  manager = false,
): Who => ({
  access: { manager },
  actorId: "actor",
  rank: (team) => (team === "t1" ? rank : "captain"),
});
const add = (
  sql: SqlStorage,
  by: Who,
  input: Partial<Parameters<typeof addManualPlayer>[3]> = {},
) =>
  addManualPlayer(sql, by, NOW, {
    teamId: "t1",
    name: "Pat Lee",
    jersey: "12",
    kind: "skater",
    ...input,
  });
const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error as Error & { field?: string };
  }
  return null;
};
const manualRows = () =>
  inServer((sql) =>
    sql
      .exec<{ id: string; name: string; number: string }>(
        "SELECT id, name, number FROM people WHERE origin = 'manual' ORDER BY id",
      )
      .toArray(),
  );

describe("add a player by hand", () => {
  it("creates the person, the place on the team and the team's kind", async () => {
    await seed();
    await inServer((sql) => {
      const added = add(sql, who("captain"), {
        name: "  Pat Lee ",
        jersey: "07",
        kind: "goalie",
      });
      expect(added).toMatchObject({
        name: "Pat Lee",
        jersey: "7",
        kind: "goalie",
      });
      expect(
        sql
          .exec(
            "SELECT 1 FROM team_players WHERE team_id = 't1' AND person_id = ?",
            added.personId,
          )
          .toArray(),
      ).toHaveLength(1);
      expect(playerKind(sql, added.personId, "t1")).toBe("goalie");
      expect(
        sql
          .exec(
            "SELECT source FROM player_kinds WHERE person_id = ?",
            added.personId,
          )
          .toArray(),
      ).toEqual([{ source: "ca" }]);
    });
  });

  it("checks the name, the jersey number and the kind", async () => {
    await seed();
    await inServer((sql) => {
      const by = who("alternate");
      expect(refusal(() => add(sql, by, { name: "   " }))?.field).toBe("name");
      expect(refusal(() => add(sql, by, { name: "x".repeat(61) }))?.field).toBe(
        "name",
      );
      expect(add(sql, by, { name: "x".repeat(60), jersey: "" }).jersey).toBe(
        "",
      );
      for (const jersey of ["100", "-1", "a", "1.5"])
        expect(refusal(() => add(sql, by, { name: "Jo", jersey }))?.field).toBe(
          "jersey",
        );
      expect(add(sql, by, { name: "Zero", jersey: "0" }).jersey).toBe("0");
      expect(
        refusal(() => add(sql, by, { name: "Jo", kind: "wing" }))?.field,
      ).toBe("kind");
    });
  });

  it("refuses a number another player of the team has, and names the player", async () => {
    await seed();
    await inServer((sql) => {
      const error = refusal(() =>
        add(sql, who("captain"), { name: "Newcomer", jersey: "9" }),
      );
      expect(error?.field).toBe("jersey");
      expect(error?.message).toContain("Rookie");
      expect(
        refusal(() =>
          add(sql, who("captain"), { name: "Newcomer", jersey: "10" }),
        ),
      ).toBeNull();
    });
  });

  it("refuses the same name unless the caller confirms", async () => {
    await seed();
    await inServer((sql) => {
      const by = who("captain");
      const error = refusal(() => add(sql, by, { name: "rookie", jersey: "" }));
      expect(error?.field).toBe("force");
      expect(error?.message).toContain("Rookie");
      expect(
        add(sql, by, { name: "rookie", jersey: "", confirm: true }).name,
      ).toBe("rookie");
    });
  });

  it("is for a Captain or Alternate of the team or a manager", async () => {
    await seed();
    await inServer((sql) => {
      const other: Who = {
        access: { manager: false },
        actorId: "x",
        rank: (t) => (t === "t1" ? null : "captain"),
      };
      expect(refusal(() => add(sql, who("player")))?.message).toContain(
        "Captain",
      );
      expect(refusal(() => add(sql, other))?.message).toContain("Captain");
      expect(refusal(() => add(sql, who(null)))).not.toBeNull();
      expect(
        refusal(() => add(sql, who(null, true), { name: "Boss Add" })),
      ).toBeNull();
    });
  });
});

describe("Add player in Discord", () => {
  const submit = (
    values: Record<string, string>,
    id = undefined as string | undefined,
    who = captain,
    game = "g1",
  ) =>
    interaction({
      ...(id ? { id } : {}),
      member: who,
      type: 5,
      message: { id: "100000000000000050", flags: 64 },
      data: {
        custom_id: `tm:game:t1:player-add-submit:${game}`,
        components: Object.entries(values).map(([custom_id, value]) => ({
          type: 18,
          component:
            custom_id === "kind"
              ? { type: 3, custom_id, values: [value] }
              : { type: 4, custom_id, value },
        })),
      },
    });

  it("is on the Answers tab for the Captain, opens a modal, and adds once per delivery", async () => {
    await seed();
    const id = await game();
    expect(text(await send(click(`tm:game:${id}:manage`)))).toContain(
      `tm:game:t1:player-add:${id}`,
    );
    expect(
      text(await send(click(`tm:game:${id}:manage`, player))),
    ).not.toContain("player-add");
    const open = (await send(
      click(`tm:game:t1:player-add:${id}`),
    )) as unknown as { type: number; data: { title: string } };
    expect(open.type).toBe(9);
    expect(open.data.title).toBe("Add player");
    const form = submit(
      { name: "Pat Lee", jersey: "12", kind: "goalie" },
      "100000000000000777",
      captain,
      id,
    );
    const first = await send(form);
    expect(text(first)).toContain("Player added");
    expect(text(first)).toContain(`tm:game:${id}:answers`);
    await send(form);
    expect(await manualRows()).toHaveLength(1);
    expect(text(await send(click(`tm:game:${id}:manage`)))).toContain(
      "Pat Lee",
    );
  });

  it("refuses a player, keeps what was typed for Add anyway, and adds the same name when confirmed", async () => {
    await seed();
    const id = await game();
    expect(
      text(
        await send(
          submit(
            { name: "Zed", jersey: "", kind: "skater" },
            undefined,
            player,
            id,
          ),
        ),
      ),
    ).toContain(WRITE_REFUSAL.replace(/\.$/, ""));
    expect(await manualRows()).toHaveLength(0);
    const refused = text(
      await send(
        submit(
          { name: "Rookie", jersey: "", kind: "skater" },
          undefined,
          captain,
          id,
        ),
      ),
    );
    expect(refused).toContain("already on the team");
    expect(refused).toContain("player-add-anyway");
    expect(await manualRows()).toHaveLength(0);
    expect(
      text(await send(click(`tm:game:t1:player-add-anyway:${id}`))),
    ).toContain("Player added");
    expect(await manualRows()).toHaveLength(1);
  });

  it("is refused while the server is paused", async () => {
    await seed();
    const id = await game();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", { at: 1 }),
    );
    const reply = await send(
      submit(
        { name: "Pat Lee", jersey: "", kind: "skater" },
        undefined,
        captain,
        id,
      ),
    );
    expect(text(reply)).toContain(SERVER_PAUSED);
    expect(await manualRows()).toHaveLength(0);
  });

  it("is answered for and placed in the lineup like any player", async () => {
    await seed();
    const id = await game();
    await send(
      submit(
        { name: "Pat Lee", jersey: "12", kind: "goalie" },
        undefined,
        captain,
        id,
      ),
    );
    const [manual] = await manualRows();
    const pick = await send(
      click(`tm:game:${id}:for`, captain, { values: [manual?.id ?? ""] }),
    );
    expect(text(pick)).toContain("Pat Lee");
    await send(click(`tm:game:${id}:in:${manual?.id}`, captain));
    expect(await answerRows()).toContainEqual({
      person_id: manual?.id,
      status: "in",
      source: "ca",
      set_by: "cap",
    });
    const slots = await inServer((sql) =>
      ensureRoster(sql, id, "cap", NOW).slots.filter(
        (slot) => slot.personId === manual?.id,
      ),
    );
    expect(slots.map((slot) => slot.slot)).toEqual(["G1"]);
    expect(
      await inServer((sql) => readRoster(sql, id)?.slots.length),
    ).toBeGreaterThan(0);
  });
});
