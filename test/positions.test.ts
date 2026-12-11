import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TEAMS_OFF } from "../src/copy";
import { InputError } from "../src/errors";
import type { ModalComponent } from "../src/protocol";
import { teamModule } from "../src/team/module";
import {
  playerKind,
  readPositions,
  savePositions,
  saveTeamKind,
  skaterPositions,
  validatePositions,
  validateRanking,
} from "../src/team/positions";
import { positionsModal } from "../src/team/positions-discord";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import {
  admin,
  failure,
  guildId,
  interaction,
  registerPlayer,
  teamsOff,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const text = (response: unknown) => JSON.stringify(response);
const role = "100000000000000031";
const ranking = (c: number | null, w: number | null, d: number | null) => ({
  C: c,
  W: w,
  D: d,
});
const skater = (c: number | null, w: number | null, d: number | null) => ({
  kind: "skater",
  ...ranking(c, w, d),
});

async function teamsOn() {
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.sql.exec(
      "INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')",
    );
    state.storage.sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      role,
    );
  });
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/roles"))
      return Response.json([{ id: role, name: "r", permissions: "0" }]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request in test");
  });
  expect(
    await failure((w) =>
      w.mutate(admin, guildId, {
        requestId: crypto.randomUUID(),
        action: "module-state",
        module: "team",
        on: true,
      }),
    ),
  ).toBe("");
  expect(
    await failure((w) =>
      w.mutate(admin, guildId, {
        requestId: crypto.randomUUID(),
        action: "module-state",
        module: "team",
        on: true,
      }),
    ),
  ).toBe("");
}
const player = { ...admin, permissions: "0" };
const press = (custom_id: string) =>
  interaction({
    type: 3,
    data: { custom_id },
    message: { flags: 64 } as never,
  });
const submit = (
  values: Record<string, string>,
  custom_id = "tm:me:-:ranks-submit",
) =>
  interaction({
    type: 5,
    message: { flags: 64 } as never,
    data: {
      custom_id,
      components: Object.entries(values).map(
        ([id, value]): ModalComponent => ({
          type: 18,
          component: { type: 3, custom_id: id, values: [value] },
        }),
      ),
    },
  });
const all = (c: string, w: string, d: string) => ({ C: c, W: w, D: d });
const stored = () =>
  runInDurableObject(workshop(), (_, state) => {
    const person = state.storage.sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM profiles WHERE discord_id = ?",
        userId,
      )
      .one().person_id;
    return readPositions(state.storage.sql, person);
  });

const personIn = (sql: SqlStorage) =>
  sql.exec<{ person_id: string }>("SELECT person_id FROM profiles").one()
    .person_id;

describe("position rules", () => {
  it("accepts ranks 1 to 3 and No for a Skater, each rank once, with a 1st choice", () => {
    expect(validateRanking(ranking(1, 2, 3))).toEqual(ranking(1, 2, 3));
    expect(validateRanking(all("1", "no", "2"))).toEqual(ranking(1, null, 2));
    expect(() => validateRanking(ranking(1, 1, 3))).toThrow(
      "Use each rank once",
    );
    expect(() => validateRanking(ranking(null, 2, 3))).toThrow(
      "Pick a 1st choice",
    );
    expect(() => validateRanking(ranking(null, null, null))).toThrow(
      "Pick a 1st choice",
    );
    expect(() => validateRanking(ranking(4, 2, 1))).toThrow(InputError);
    expect(() => validateRanking({ C: 1, W: 2 })).toThrow(
      "Choose a rank for Defense",
    );
  });

  it("needs Skater or Goalie, ranks only a Skater and clears a Goalie's ranking", () => {
    expect(() => validatePositions(ranking(1, 2, 3))).toThrow(
      "Choose Skater or Goalie",
    );
    expect(() => validatePositions({ kind: "both" })).toThrow(
      "Choose Skater or Goalie",
    );
    expect(validatePositions({ kind: "goalie", ...ranking(1, 2, 3) })).toEqual({
      kind: "goalie",
      ranking: null,
    });
    expect(validatePositions(skater(2, 1, null))).toEqual({
      kind: "skater",
      ranking: ranking(2, 1, null),
    });
    expect(() => validatePositions({ kind: "skater" })).toThrow(
      "Choose a rank for Center",
    );
  });

  it("writes the whole answer at once, so a 1st and 2nd swap meets no unique index", async () => {
    await registerPlayer();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const person = personIn(sql);
      savePositions(sql, person, skater(1, 2, 3), "self", "a", 10);
      savePositions(sql, person, skater(2, 1, 3), "self", "a", 20);
      expect(readPositions(sql, person)).toEqual({
        kind: "skater",
        ranking: ranking(2, 1, 3),
        source: "self",
        updatedAt: 20,
      });
      expect(
        sql
          .exec("SELECT 1 FROM position_ranks WHERE person_id = ?", person)
          .toArray(),
      ).toHaveLength(3);
      // A failed save keeps the previous answer.
      expect(() =>
        savePositions(sql, person, skater(1, 1, 3), "self", "a", 30),
      ).toThrow(InputError);
      expect(readPositions(sql, person)?.ranking).toEqual(ranking(2, 1, 3));
      // Goalie keeps the skating ranks: readers check the kind, and a team that has them skate still can.
      savePositions(sql, person, { kind: "goalie" }, "self", "a", 40);
      expect(
        sql
          .exec("SELECT 1 FROM position_ranks WHERE person_id = ?", person)
          .toArray(),
      ).toHaveLength(3);
      expect(playerKind(sql, person, null)).toBe("goalie");
      expect(skaterPositions(sql, person, null)).toEqual([]);
      saveTeamKind(sql, person, "t1", "skater", "ca", "a", 50);
      expect(skaterPositions(sql, person, "t1")).toEqual(["W", "C", "D"]);
    });
  });

  it("reads Skater or Goalie per team over the person's own, and a Skater's ranked positions", async () => {
    await registerPlayer();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const person = personIn(sql);
      expect(playerKind(sql, person, "t1")).toBeNull();
      expect(skaterPositions(sql, person, "t1")).toEqual([]);
      savePositions(sql, person, skater(2, null, 1), "self", "a", 1);
      expect(playerKind(sql, person, "t1")).toBe("skater");
      expect(playerKind(sql, person, null)).toBe("skater");
      expect(skaterPositions(sql, person, "t1")).toEqual(["D", "C"]);
      saveTeamKind(sql, person, "t2", "goalie", "ca", "captain", 2);
      expect(playerKind(sql, person, "t2")).toBe("goalie");
      expect(skaterPositions(sql, person, "t2")).toEqual([]);
      expect(playerKind(sql, person, "t1")).toBe("skater");
      // The person's own answer applies to every team again.
      savePositions(sql, person, skater(1, 2, 3), "self", "a", 3);
      expect(playerKind(sql, person, "t2")).toBe("skater");
      expect(skaterPositions(sql, person, "t2")).toEqual(["C", "W", "D"]);
    });
  });

  it("an import never replaces an answer a person or a Captain gave", async () => {
    await registerPlayer();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const person = personIn(sql);
      expect(
        savePositions(sql, person, skater(1, 2, null), "import", "i", 1),
      ).toBe(true);
      expect(
        savePositions(sql, person, { kind: "goalie" }, "import", "i", 2),
      ).toBe(true);
      expect(
        savePositions(sql, person, skater(3, 1, 2), "self", userId, 3),
      ).toBe(true);
      expect(
        savePositions(sql, person, skater(1, 2, null), "import", "i", 4),
      ).toBe(false);
      expect(readPositions(sql, person)).toMatchObject({
        source: "self",
        ranking: ranking(3, 1, 2),
      });
      expect(
        savePositions(sql, person, { kind: "goalie" }, "ca", "captain", 5),
      ).toBe(true);
      expect(
        savePositions(sql, person, skater(2, 1, null), "import", "i", 6),
      ).toBe(false);
      expect(playerKind(sql, person, null)).toBe("goalie");
    });
  });
});

describe("team-0025-player-kind", () => {
  it("turns Goalie 1st into Goalie, drops Goalie from any other ranking and leaves no ranking unanswered", async () => {
    await registerPlayer();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const legacy = (person: string, ranks: Record<string, number | null>) => {
        sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", person, person);
        for (const [position, rank] of Object.entries(ranks))
          sql.exec(
            "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES (?, ?, ?, 'ca', 'x', 5)",
            person,
            position,
            rank,
          );
      };
      legacy("goalie", { C: 2, W: null, D: null, G: 1 });
      legacy("between", { C: 1, W: 3, D: null, G: 2 });
      legacy("fourth", { C: 3, W: 1, D: 2, G: 4 });
      legacy("never", { C: 1, W: null, D: null, G: null });
      sql.exec("INSERT INTO people (id, name) VALUES ('blank', 'blank')");
      sql.exec("DROP TABLE player_kinds");
      TEAM_SCHEMA_MIGRATIONS.find(
        (m) => m.name === "team-0025-player-kind",
      )?.run(sql);
      expect(playerKind(sql, "goalie", "t1")).toBe("goalie");
      expect(skaterPositions(sql, "goalie", "t1")).toEqual([]);
      // The Goalie keeps the skating ranks, closed up after the G row went.
      expect(
        sql
          .exec(
            "SELECT position, rank FROM position_ranks WHERE person_id = 'goalie' AND rank IS NOT NULL",
          )
          .toArray(),
      ).toEqual([{ position: "C", rank: 1 }]);
      expect(readPositions(sql, "between")).toMatchObject({
        kind: "skater",
        ranking: ranking(1, 2, null),
        source: "ca",
      });
      expect(skaterPositions(sql, "fourth", null)).toEqual(["W", "D", "C"]);
      expect(readPositions(sql, "fourth")?.ranking).toEqual(ranking(3, 1, 2));
      expect(skaterPositions(sql, "never", null)).toEqual(["C"]);
      expect(playerKind(sql, "blank", null)).toBeNull();
      expect(
        sql.exec("SELECT 1 FROM position_ranks WHERE position = 'G'").toArray(),
      ).toHaveLength(0);
    });
  });
});

describe("Positions in Discord", () => {
  it("is hidden while teams are off", async () => {
    await registerPlayer();
    await teamsOff();
    const card = text(
      await workshop().handle(interaction({ data: { name: "profile" } })),
    );
    expect(card).not.toContain("Positions");
    expect(card).not.toContain("tm:me");
    expect(text(await workshop().handle(press("tm:me:-:ranks")))).toContain(
      "Teams are off",
    );
  });

  it("refuses the Skater button before opening the modal while teams are off", async () => {
    await registerPlayer();
    await teamsOff();
    const reply = (await workshop().handle(
      press("tm:me:-:ranks-skater"),
    )) as unknown as { type: number };
    expect(reply.type).not.toBe(9);
    expect(text(reply as never)).toContain("Teams are off");
  });

  it("refuses a submitted answer while teams are off and stores nothing", async () => {
    await registerPlayer();
    await teamsOff();
    expect(text(await workshop().handle(submit(all("1", "2", "3"))))).toContain(
      "Teams are off",
    );
    expect(await stored()).toBeNull();
  });

  it("gives no select option an emoji", () => {
    const { data } = positionsModal("x", null);
    const options = JSON.stringify(data).match(/"label":"(1st|No)"[^}]*/g);
    expect(options?.length).toBeGreaterThan(0);
    expect(JSON.stringify(data)).not.toContain('"emoji"');
  });

  it("asks Skater or Goalie first, ranks only a Skater, and shows the answer on the profile card", async () => {
    await registerPlayer();
    await teamsOn();
    const card = text(
      await workshop().handle(interaction({ data: { name: "profile" } })),
    );
    expect(card).toContain("tm:me:-:ranks");
    expect(card).toContain("No positions set");

    const ask = (await workshop().handle(
      press("tm:me:-:ranks"),
    )) as unknown as {
      type: number;
      data: { flags: number };
    };
    expect(ask.type).toBe(4);
    expect(ask.data.flags & 64).toBe(64);
    expect(ask.data.flags & 32768).toBe(32768);
    const asked = text(ask);
    expect(asked).toContain('"label":"Skater"');
    expect(asked).toContain('"label":"Goalie"');
    expect(asked).toContain("tm:me:-:ranks-skater");
    expect(asked).toContain("tm:me:-:ranks-goalie");

    const modal = (await workshop().handle(
      press("tm:me:-:ranks-skater"),
    )) as unknown as {
      type: number;
      data: {
        title: string;
        custom_id: string;
        components: {
          label: string;
          component: {
            custom_id: string;
            options: { label: string; default?: boolean }[];
          };
        }[];
      };
    };
    expect(modal.type).toBe(9);
    expect(modal.data.title).toBe("Skater");
    expect(modal.data.custom_id).toBe("tm:me:-:ranks-submit");
    expect(modal.data.components.map((c) => c.label)).toEqual([
      "Center",
      "Wing",
      "Defense",
    ]);
    expect(
      modal.data.components[0]?.component.options.map((o) => o.label),
    ).toEqual(["1st", "2nd", "3rd", "No"]);

    const saved = await workshop().handle(submit(all("1", "2", "3")));
    expect(saved).toMatchObject({ type: 7 });
    const line = text(saved);
    expect(line).toContain("Center 1st");
    expect(line).toContain("Wing 2nd");
    expect(line).toContain("Defense 3rd");
    expect(line).not.toContain("Goalie");
    expect(await stored()).toMatchObject({
      kind: "skater",
      ranking: ranking(1, 2, 3),
    });

    const reopened = (await workshop().handle(
      press("tm:me:-:ranks-skater"),
    )) as unknown as typeof modal;
    expect(
      reopened.data.components.map((c) =>
        c.component.options.findIndex((o) => o.default),
      ),
    ).toEqual([0, 1, 2]);

    expect(
      text(await workshop().handle(submit(all("2", "1", "no")))),
    ).toContain("Wing 1st");
    expect((await stored())?.ranking).toEqual(ranking(2, 1, null));
    // The same submission twice writes the same ranking.
    await workshop().handle(submit(all("2", "1", "no")));
    expect((await stored())?.ranking).toEqual(ranking(2, 1, null));

    // Goalie is one step, and clears the ranking.
    const goalie = text(await workshop().handle(press("tm:me:-:ranks-goalie")));
    expect(goalie).toContain("Goalie");
    expect(goalie).not.toContain("Wing 1st");
    expect(await stored()).toMatchObject({ kind: "goalie", ranking: null });
    // Changing back to Skater asks for a ranking again.
    const back = (await workshop().handle(
      press("tm:me:-:ranks-skater"),
    )) as unknown as typeof modal;
    expect(back.type).toBe(9);
    expect(
      back.data.components.map((c) =>
        c.component.options.findIndex((o) => o.default),
      ),
    ).toEqual([-1, -1, -1]);
  });

  it("refuses a repeated rank or no 1st choice and reopens with the submitted values", async () => {
    await registerPlayer();
    await teamsOn();
    await workshop().handle(submit(all("1", "2", "3")));
    const twice = text(await workshop().handle(submit(all("1", "1", "no"))));
    expect(twice).toContain("Use each rank once");
    expect(twice).toContain("tm:me:11n:ranks");
    const none = text(await workshop().handle(submit(all("2", "no", "3"))));
    expect(none).toContain("Pick a 1st choice");
    expect((await stored())?.ranking).toEqual(ranking(1, 2, 3));
    const reopened = (await workshop().handle(
      press("tm:me:11n:ranks"),
    )) as unknown as {
      data: {
        components: { component: { options: { default?: boolean }[] } }[];
      };
    };
    expect(
      reopened.data.components.map((c) =>
        c.component.options.findIndex((o) => o.default),
      ),
    ).toEqual([0, 0, 3]);
  });

  it("works from a direct message", async () => {
    await registerPlayer();
    await teamsOn();
    const user = { id: userId, username: "Skater" };
    outbound.mockImplementation(async () =>
      Response.json({ roles: [role], user }),
    );
    const dm = async (body: ReturnType<typeof press>) => {
      const { guild_id: _g, member: _m, ...rest } = body;
      return workshop().handleDm({ ...rest, user });
    };
    const ask = text(await dm(press(`tm:dm:${guildId}:-:ranks`)));
    expect(ask).toContain(`tm:dm:${guildId}:-:ranks-skater`);
    expect(ask).toContain(`tm:dm:${guildId}:-:ranks-goalie`);
    const modal = (await dm(
      press(`tm:dm:${guildId}:-:ranks-skater`),
    )) as unknown as {
      type: number;
      data: { custom_id: string };
    };
    expect(modal.type).toBe(9);
    expect(modal.data.custom_id).toBe(`tm:dm:${guildId}:-:ranks-submit`);
    expect(
      text(await dm(submit(all("3", "1", "no"), modal.data.custom_id))),
    ).toContain("Wing 1st");
    expect((await stored())?.ranking).toEqual(ranking(3, 1, null));
    expect(text(await dm(press(`tm:dm:${guildId}:-:ranks-goalie`)))).toContain(
      "Positions saved",
    );
    expect((await stored())?.kind).toBe("goalie");
  });
});

describe("Positions on the web profile", () => {
  it("is absent while teams are off and refused", async () => {
    await registerPlayer();
    await teamsOff();
    expect(await workshop().profilePositions(player)).toBeUndefined();
    expect(
      await workshop().submitProfile(player, {
        requestId: crypto.randomUUID(),
        action: "positions-save",
        positions: skater(1, 2, 3),
      }),
    ).toEqual({ error: `${TEAMS_OFF}.` });
  });

  it("saves the member's own answer and reads it back", async () => {
    await registerPlayer();
    await teamsOn();
    expect(await workshop().profilePositions(player)).toEqual({
      kind: null,
      ranking: null,
    });
    const requestId = crypto.randomUUID();
    const payload = {
      requestId,
      action: "positions-save",
      positions: skater(1, null, 2),
    };
    await workshop().profileMutation(player, payload);
    await workshop().profileMutation(player, payload);
    expect(await workshop().profilePositions(player)).toEqual({
      kind: "skater",
      ranking: ranking(1, null, 2),
    });
    await workshop().profileMutation(player, {
      requestId: crypto.randomUUID(),
      action: "positions-save",
      positions: skater(2, null, 1),
    });
    expect((await workshop().profilePositions(player))?.ranking).toEqual(
      ranking(2, null, 1),
    );
    const bad = await workshop().submitProfile(player, {
      requestId: crypto.randomUUID(),
      action: "positions-save",
      positions: skater(1, 1, 2),
    });
    expect(bad).toEqual({ error: "Use each rank once" });
    await workshop().profileMutation(player, {
      requestId: crypto.randomUUID(),
      action: "positions-save",
      positions: { kind: "goalie", ...ranking(1, 2, 3) },
    });
    expect(await workshop().profilePositions(player)).toEqual({
      kind: "goalie",
      ranking: null,
    });
  });

  it("refuses the same input in Discord and on the web with the same words", async () => {
    await registerPlayer();
    await teamsOn();
    for (const [values, refusal] of [
      [all("1", "1", "no"), "Use each rank once"],
      [all("2", "no", "3"), "Pick a 1st choice"],
    ] as const) {
      expect(text(await workshop().handle(submit(values)))).toContain(refusal);
      expect(
        await workshop().submitProfile(player, {
          requestId: crypto.randomUUID(),
          action: "positions-save",
          positions: {
            kind: "skater",
            ...Object.fromEntries(
              Object.entries(values).map(([k, v]) => [
                k,
                v === "no" ? null : Number(v),
              ]),
            ),
          },
        }),
      ).toEqual({ error: refusal });
    }
    expect(
      await workshop().submitProfile(player, {
        requestId: crypto.randomUUID(),
        action: "positions-save",
        positions: ranking(1, 2, 3),
      }),
    ).toEqual({ error: "Choose Skater or Goalie" });
    // The same answer saved from each surface reads back the same.
    await workshop().handle(submit(all("2", "1", "no")));
    const fromDiscord = await stored();
    await workshop().profileMutation(player, {
      requestId: crypto.randomUUID(),
      action: "positions-save",
      positions: skater(2, 1, null),
    });
    expect({ ...(await stored()), updatedAt: 0 }).toEqual({
      ...fromDiscord,
      updatedAt: 0,
    });
  });

  it("a Captain saves their own answer like anyone else", async () => {
    const captainId = "100000000000000078";
    await registerPlayer(captainId);
    await teamsOn();
    const captain = { ...player, id: captainId, roles: ["100000000000000041"] };
    expect(
      await failure((w) =>
        w.profileMutation(captain, {
          requestId: crypto.randomUUID(),
          action: "positions-save",
          positions: skater(1, 2, 3),
        }),
      ),
    ).toBe("");
    expect((await workshop().profilePositions(captain))?.ranking).toEqual(
      ranking(1, 2, 3),
    );
  });

  it("never writes another member's answer", async () => {
    await registerPlayer();
    await teamsOn();
    const other = "100000000000000077";
    await registerPlayer(other);
    const refused = await workshop().submitProfile(player, {
      requestId: crypto.randomUUID(),
      action: "positions-save",
      profileId: other,
      positions: skater(1, 2, 3),
    });
    expect(refused).toHaveProperty("error");
  });
});
