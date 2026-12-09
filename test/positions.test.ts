import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TEAMS_OFF } from "../src/copy";
import { InputError } from "../src/errors";
import type { ModalComponent } from "../src/protocol";
import { teamModule } from "../src/team/module";
import {
  readRanking,
  saveRanking,
  validateRanking,
} from "../src/team/positions";
import { positionsModal } from "../src/team/positions-discord";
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
const ranking = (
  c: number | null,
  w: number | null,
  d: number | null,
  g: number | null,
) => ({ C: c, W: w, D: d, G: g });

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
        state: "setup",
      }),
    ),
  ).toBe("");
  expect(
    await failure((w) =>
      w.mutate(admin, guildId, {
        requestId: crypto.randomUUID(),
        action: "module-state",
        state: "on",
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
const all = (c: string, w: string, d: string, g: string) => ({
  C: c,
  W: w,
  D: d,
  G: g,
});
const stored = () =>
  runInDurableObject(workshop(), (_, state) => {
    const person = state.storage.sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM profiles WHERE discord_id = ?",
        userId,
      )
      .one().person_id;
    return readRanking(state.storage.sql, person);
  });

describe("position ranking rules", () => {
  it("accepts ranks 1 to 4 and No, each rank once, with a 1st choice", () => {
    expect(validateRanking(ranking(1, 2, 3, null))).toEqual(
      ranking(1, 2, 3, null),
    );
    expect(validateRanking(all("1", "no", "2", "no"))).toEqual(
      ranking(1, null, 2, null),
    );
    expect(() => validateRanking(ranking(1, 1, 3, 4))).toThrow(
      "Use each rank once",
    );
    expect(() => validateRanking(ranking(null, 2, 3, null))).toThrow(
      "Pick a 1st choice",
    );
    expect(() => validateRanking(ranking(null, null, null, null))).toThrow(
      "Pick a 1st choice",
    );
    expect(() => validateRanking(ranking(5, 2, 3, 4))).toThrow(InputError);
    expect(() => validateRanking({ C: 1, W: 2, D: 3 })).toThrow(
      "Choose a rank for Goalie",
    );
  });

  it("writes the whole ranking at once, so a 1st and 2nd swap meets no unique index", async () => {
    await registerPlayer();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const person = sql
        .exec<{ person_id: string }>("SELECT person_id FROM profiles")
        .one().person_id;
      saveRanking(sql, person, ranking(1, 2, 3, null), "self", "a", 10);
      saveRanking(sql, person, ranking(2, 1, 3, null), "self", "a", 20);
      expect(readRanking(sql, person)).toEqual({
        ranking: ranking(2, 1, 3, null),
        source: "self",
        updatedAt: 20,
      });
      expect(
        sql
          .exec("SELECT 1 FROM position_ranks WHERE person_id = ?", person)
          .toArray(),
      ).toHaveLength(4);
      // A failed save keeps the previous ranking.
      expect(() =>
        saveRanking(sql, person, ranking(1, 1, 3, 4), "self", "a", 30),
      ).toThrow(InputError);
      expect(readRanking(sql, person)?.ranking).toEqual(ranking(2, 1, 3, null));
    });
  });

  it("an import never replaces a ranking a person or a Captain entered", async () => {
    await registerPlayer();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const person = sql
        .exec<{ person_id: string }>("SELECT person_id FROM profiles")
        .one().person_id;
      expect(
        saveRanking(sql, person, ranking(1, 2, null, null), "import", "i", 1),
      ).toBe(true);
      expect(
        saveRanking(sql, person, ranking(2, 1, null, null), "import", "i", 2),
      ).toBe(true);
      expect(
        saveRanking(sql, person, ranking(3, 1, 2, null), "self", userId, 3),
      ).toBe(true);
      expect(
        saveRanking(sql, person, ranking(1, 2, null, null), "import", "i", 4),
      ).toBe(false);
      expect(readRanking(sql, person)).toMatchObject({
        source: "self",
        ranking: ranking(3, 1, 2, null),
      });
      expect(
        saveRanking(sql, person, ranking(1, null, null, 2), "ca", "captain", 5),
      ).toBe(true);
      expect(
        saveRanking(sql, person, ranking(2, 1, null, null), "import", "i", 6),
      ).toBe(false);
      expect(
        saveRanking(sql, person, ranking(2, 1, null, null), "self", userId, 7),
      ).toBe(true);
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
      "Team management is off",
    );
  });

  it("gives no select option an emoji", () => {
    const { data } = positionsModal("x", null);
    const options = JSON.stringify(data).match(/"label":"(1st|No)"[^}]*/g);
    expect(options?.length).toBeGreaterThan(0);
    expect(JSON.stringify(data)).not.toContain('"emoji"');
  });

  it("opens the modal, saves a swap, and shows the ranking on the profile card", async () => {
    await registerPlayer();
    await teamsOn();
    const card = text(
      await workshop().handle(interaction({ data: { name: "profile" } })),
    );
    expect(card).toContain("tm:me:-:ranks");
    expect(card).toContain("No positions set");

    const modal = (await workshop().handle(
      press("tm:me:-:ranks"),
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
    expect(modal.data.title).toBe("Positions");
    expect(modal.data.custom_id).toBe("tm:me:-:ranks-submit");
    expect(modal.data.components.map((c) => c.label)).toEqual([
      "Center",
      "Wing",
      "Defense",
      "Goalie",
    ]);
    expect(
      modal.data.components[0]?.component.options.map((o) => o.label),
    ).toEqual(["1st", "2nd", "3rd", "4th", "No"]);

    const saved = await workshop().handle(submit(all("1", "2", "3", "no")));
    expect(saved).toMatchObject({ type: 7 });
    const line = text(saved);
    expect(line).toContain("Center 1st");
    expect(line).toContain("Wing 2nd");
    expect(line).toContain("Defense 3rd");
    expect(line).not.toContain("Goalie");
    expect((await stored())?.ranking).toEqual(ranking(1, 2, 3, null));

    const reopened = (await workshop().handle(
      press("tm:me:-:ranks"),
    )) as unknown as typeof modal;
    expect(
      reopened.data.components.map((c) =>
        c.component.options.findIndex((o) => o.default),
      ),
    ).toEqual([0, 1, 2, 4]);

    expect(
      text(await workshop().handle(submit(all("2", "1", "3", "no")))),
    ).toContain("Wing 1st");
    expect((await stored())?.ranking).toEqual(ranking(2, 1, 3, null));
    // The same submission twice writes the same ranking.
    await workshop().handle(submit(all("2", "1", "3", "no")));
    expect((await stored())?.ranking).toEqual(ranking(2, 1, 3, null));
  });

  it("refuses a repeated rank or no 1st choice and reopens with the submitted values", async () => {
    await registerPlayer();
    await teamsOn();
    await workshop().handle(submit(all("1", "2", "3", "4")));
    const twice = text(
      await workshop().handle(submit(all("1", "1", "no", "2"))),
    );
    expect(twice).toContain("Use each rank once");
    expect(twice).toContain("tm:me:11n2:ranks");
    const none = text(
      await workshop().handle(submit(all("2", "no", "3", "no"))),
    );
    expect(none).toContain("Pick a 1st choice");
    expect((await stored())?.ranking).toEqual(ranking(1, 2, 3, 4));
    const reopened = (await workshop().handle(
      press("tm:me:11n2:ranks"),
    )) as unknown as {
      data: {
        components: { component: { options: { default?: boolean }[] } }[];
      };
    };
    expect(
      reopened.data.components.map((c) =>
        c.component.options.findIndex((o) => o.default),
      ),
    ).toEqual([0, 0, 4, 1]);
  });

  it("works from a direct message", async () => {
    await registerPlayer();
    await teamsOn();
    const {
      guild_id: _g,
      member: _m,
      ...rest
    } = press(`tm:dm:${guildId}:-:ranks`);
    const user = { id: userId, username: "Skater" };
    outbound.mockImplementation(async () =>
      Response.json({ roles: [role], user }),
    );
    const modal = (await workshop().handleDm({ ...rest, user })) as unknown as {
      type: number;
      data: { custom_id: string };
    };
    expect(modal.type).toBe(9);
    expect(modal.data.custom_id).toBe(`tm:dm:${guildId}:-:ranks-submit`);
    const {
      guild_id: _g2,
      member: _m2,
      ...sub
    } = submit(all("3", "1", "no", "no"), modal.data.custom_id);
    expect(text(await workshop().handleDm({ ...sub, user }))).toContain(
      "Wing 1st",
    );
    expect((await stored())?.ranking).toEqual(ranking(3, 1, null, null));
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
        positions: ranking(1, 2, 3, 4),
      }),
    ).toEqual({ error: `${TEAMS_OFF}.` });
  });

  it("saves the member's own ranking and reads it back", async () => {
    await registerPlayer();
    await teamsOn();
    expect(await workshop().profilePositions(player)).toEqual({
      ranking: null,
    });
    const requestId = crypto.randomUUID();
    const payload = {
      requestId,
      action: "positions-save",
      positions: ranking(1, null, 2, 3),
    };
    await workshop().profileMutation(player, payload);
    await workshop().profileMutation(player, payload);
    expect(await workshop().profilePositions(player)).toEqual({
      ranking: ranking(1, null, 2, 3),
    });
    await workshop().profileMutation(player, {
      requestId: crypto.randomUUID(),
      action: "positions-save",
      positions: ranking(2, null, 1, 3),
    });
    expect((await workshop().profilePositions(player))?.ranking).toEqual(
      ranking(2, null, 1, 3),
    );
    const bad = await workshop().submitProfile(player, {
      requestId: crypto.randomUUID(),
      action: "positions-save",
      positions: ranking(1, 1, 2, 3),
    });
    expect(bad).toEqual({ error: "Use each rank once" });
    expect((await workshop().profilePositions(player))?.ranking).toEqual(
      ranking(2, null, 1, 3),
    );
  });

  it("never writes another member's ranking", async () => {
    await registerPlayer();
    await teamsOn();
    const other = "100000000000000077";
    await registerPlayer(other);
    const refused = await workshop().submitProfile(player, {
      requestId: crypto.randomUUID(),
      action: "positions-save",
      profileId: other,
      positions: ranking(1, 2, 3, 4),
    });
    expect(refused).toHaveProperty("error");
  });
});
