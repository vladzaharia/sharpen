import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { applyDisciplineAction } from "../src/team/discipline";
import { teamModule } from "../src/team/module";
import { seedRules } from "../src/team/rules/store";
import { guildId, interaction, nextId, userId, workshop } from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const role = "100000000000000031";
const otherId = "100000000000000051";
const member = {
  user: { id: userId, username: "Skater" },
  roles: [role],
  permissions: "0",
};
const other = {
  user: { id: otherId, username: "Other" },
  roles: [role],
  permissions: "0",
};
const text = (response: unknown) => JSON.stringify(response);

const inServer = <T>(run: (core: Core, sql: SqlStorage) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

const seed = async () => {
  const id = await inServer((core, sql) => {
    seedRules(core.storage);
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    chooseBook(sql, "t1");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      role,
    );
    sql.exec("INSERT INTO people (id, name) VALUES ('me', 'Skater')");
    sql.exec("INSERT INTO people (id, name) VALUES ('oth', 'Other')");
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'me', ?)",
      userId,
      JSON.stringify([role]),
    );
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'oth', ?)",
      otherId,
      JSON.stringify([role]),
    );
    const made = applyDisciplineAction(
      {
        sql,
        who: { access: { manager: true }, actorId: "boss", rank: () => null },
        personId: undefined,
        now: Math.floor(Date.now() / 1000),
        zone: "America/Los_Angeles",
      },
      { action: "susp-add", teamId: "t1", personId: "me", games: 3 },
    );
    const suspensionId = made.suspensionId as string;
    // Linked to the seeded league, whose rules give the appeal days.
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', '9941', '2132', '1', 'm', 1)",
    );
    sql.exec(
      "UPDATE suspensions SET provider = 'khl', league_ref = '9941' WHERE id = ?",
      suspensionId,
    );
    return suspensionId;
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("settings", {
      timeZone: "America/Los_Angeles",
      captainRoleId: "",
      alternateRoleId: "",
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
  });
  return id;
};

const press = (customId: string, who = member, id = nextId()) =>
  interaction({
    id,
    member: who,
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: { custom_id: customId },
  });

const row = (id: string) =>
  inServer((_, sql) =>
    sql
      .exec<{ version: number; appeal_sent_on: string | null }>(
        "SELECT version, appeal_sent_on FROM suspensions WHERE id = ?",
        id,
      )
      .toArray(),
  );

describe("Record appeal in Discord", () => {
  it("offers Record appeal on the player's own profile and only theirs", async () => {
    const id = await seed();
    const own = text(await workshop().handle(press("profile:view")));
    expect(own).toContain(`tm:me:${id}:appeal`);
    expect(own).toContain("Record appeal");
    const theirs = text(
      await workshop().handle(
        interaction({
          member: other,
          type: 2,
          data: { name: "profile", options: [] },
        }),
      ),
    );
    expect(theirs).not.toContain(`tm:me:${id}:appeal`);
  });

  it("asks to confirm, records once and shows the appeal sent", async () => {
    const id = await seed();
    const [before] = await row(id);
    const open = (await workshop().handle(
      press(`tm:me:${id}:appeal`),
    )) as unknown as {
      type: number;
      data: { flags: number };
    };
    expect(open.type).toBe(4);
    expect(open.data.flags & 64).toBe(64);
    expect(open.data.flags & (1 << 15)).toBe(1 << 15);
    expect(text(open)).toContain("Appeal by");
    expect((await row(id))[0]?.appeal_sent_on).toBeNull();
    const confirm = `tm:me:${id}:appeal-confirm:${before?.version}`;
    expect(text(open)).toContain(confirm);
    const requestId = nextId();
    const done = await workshop().handle(press(confirm, member, requestId));
    expect((done as unknown as { type: number }).type).toBe(7);
    expect(text(done)).toContain("Appeal sent");
    expect(text(done)).not.toContain("appeal-confirm");
    const [after] = await row(id);
    expect(after?.appeal_sent_on).toBeTruthy();
    const redelivered = await workshop().handle(
      press(confirm, member, requestId),
    );
    expect(text(redelivered)).toBe(text(done));
    expect((await row(id))[0]).toEqual(after);
  });

  it("refuses someone else's suspension, whoever presses", async () => {
    const id = await seed();
    const [before] = await row(id);
    const confirm = `tm:me:${id}:appeal-confirm:${before?.version}`;
    const captainRole = "100000000000000061";
    await runInDurableObject(workshop(), (_, state) => {
      const settings =
        state.storage.kv.get<Record<string, unknown>>("settings");
      state.storage.kv.put("settings", {
        ...settings,
        captainRoleId: captainRole,
      });
    });
    const manager = { ...other, permissions: "32" };
    const captain = { ...other, roles: [role, captainRole] };
    for (const who of [other, manager, captain]) {
      expect(
        text(await workshop().handle(press(`tm:me:${id}:appeal`, who))),
      ).toContain("Only the player");
      expect(text(await workshop().handle(press(confirm, who)))).toContain(
        "Only the player",
      );
    }
    expect((await row(id))[0]).toEqual(before);
  });

  it("records after the deadline, as the web does, and shows the deadline as passed", async () => {
    const id = await seed();
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE suspensions SET on_date = '2020-01-01' WHERE id = ?",
        id,
      ),
    );
    const [before] = await row(id);
    const open = text(await workshop().handle(press(`tm:me:${id}:appeal`)));
    expect(open).toContain("Appeal deadline passed");
    expect(open).toContain(`appeal-confirm:${before?.version}`);
    const done = text(
      await workshop().handle(
        press(`tm:me:${id}:appeal-confirm:${before?.version}`),
      ),
    );
    expect(done).toContain("Appeal sent");
    expect((await row(id))[0]?.appeal_sent_on).toBeTruthy();
  });

  it("shows how the suspension stands now when it changed since", async () => {
    const id = await seed();
    const [before] = await row(id);
    await inServer((_, sql) =>
      sql.exec("UPDATE suspensions SET version = version + 1 WHERE id = ?", id),
    );
    const reply = await workshop().handle(
      press(`tm:me:${id}:appeal-confirm:${before?.version}`),
    );
    expect((reply as unknown as { type: number }).type).toBe(7);
    expect(text(reply)).toContain("This suspension changed");
    expect(text(reply)).toContain(
      `appeal-confirm:${(before?.version ?? 0) + 1}`,
    );
    expect((await row(id))[0]?.appeal_sent_on).toBeNull();
  });

  it("refuses a player with no suspension", async () => {
    const id = await seed();
    await inServer((_, sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('lone', 'Loner')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000077', 'lone', '[]')",
      );
    });
    expect(
      text(
        await workshop().handle(
          press(`tm:me:${id}:appeal`, {
            user: { id: "100000000000000077", username: "Loner" },
            roles: [],
            permissions: "0",
          }),
        ),
      ),
    ).toContain("Only the player");
  });
});
