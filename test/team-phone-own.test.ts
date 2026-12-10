import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PHONE_CHANGE_LABEL,
  PHONE_CLEARED_LINE,
  PHONE_NONE,
  PHONE_SAVED_BY,
  PHONE_WHO,
} from "../src/copy";
import type { Core } from "../src/core/module";
import { teamModule } from "../src/team/module";
import { setPhone } from "../src/team/phone";
import { teamProfileSection } from "../src/team/profile";
import { guildId, interaction, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const text = (value: unknown) => JSON.stringify(value);
const inServer = <T>(run: (sql: SqlStorage, core: Core) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );
const roles = { captainRoleId: "c", alternateRoleId: "a" };
const NUMBER = "+14155550132";
const MINE = "415 555 0132";
const mine = "200000000000000011";
const theirs = "200000000000000012";
let sequence = 0;

/** Two people with profiles on a team that is on, nothing saved yet. */
async function seed() {
  const n = ++sequence;
  await workshop().bootstrap(guildId);
  await inServer((sql, core) => {
    core.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
    );
    for (const [id, discord] of [
      [`a${n}`, mine],
      [`b${n}`, theirs],
    ] as const) {
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, '1')",
        id,
        id,
      );
      sql.exec(
        "INSERT OR REPLACE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
        discord,
        id,
      );
    }
  });
  return { me: `a${n}`, other: `b${n}` };
}

const member = (id: string) => ({
  user: { id, username: "u" },
  roles: [],
  permissions: "0",
});
const profileOf = async (id: string) =>
  text(
    await workshop().handle(
      interaction({
        member: member(id),
        type: 2,
        data: { name: "profile" },
      }),
    ),
  );
const press = async (id: string, custom: string) =>
  text(
    await workshop().handle(
      interaction({
        member: member(id),
        type: 3,
        data: { custom_id: custom },
        message: { flags: 64 } as never,
      }),
    ),
  );
const save = (person: string, by: string, phone: string, manager = false) =>
  inServer((sql) =>
    setPhone(sql, by, person, phone, 1, {
      roles,
      ...(manager ? { manager: true, role: "captain" as const } : {}),
    }),
  );

describe("own phone on the Discord profile", () => {
  it("none: says so, who sees it, and offers Add my number only", async () => {
    await seed();
    const shown = await profileOf(mine);
    expect(shown).toContain(PHONE_NONE);
    expect(shown).toContain(PHONE_WHO);
    expect(shown).toContain(`tm:dm:${guildId}:-:phone-change`);
    expect(shown).toContain("Add my number");
    expect(shown).not.toContain("phone-clear");
    expect(shown).not.toContain(PHONE_CLEARED_LINE);
  });

  it("own: shows the number with Change and Clear", async () => {
    const { me } = await seed();
    await save(me, me, MINE);
    const shown = await profileOf(mine);
    expect(shown).toContain(NUMBER);
    expect(shown).toContain(PHONE_WHO);
    expect(shown).toContain(PHONE_CHANGE_LABEL);
    expect(shown).not.toContain("Add my number");
    expect(shown).toContain("phone-clear");
    for (const line of Object.values(PHONE_SAVED_BY))
      expect(shown).not.toContain(line);
  });

  it("set by a Captain: says so by role, never by name", async () => {
    const { me, other } = await seed();
    await save(me, other, MINE, true);
    const shown = await profileOf(mine);
    expect(shown).toContain(NUMBER);
    expect(shown).toContain(PHONE_SAVED_BY.captain);
    expect(shown).toContain("phone-clear");
  });

  it("refused: no number, nobody can add one, Add my number to lift it", async () => {
    const { me } = await seed();
    await save(me, me, "");
    const shown = await profileOf(mine);
    expect(shown).toContain(PHONE_NONE);
    expect(shown).toContain(PHONE_CLEARED_LINE);
    expect(shown).toContain("Add my number");
    expect(shown).not.toContain("phone-clear");
  });

  it("another person sees no phone and no phone controls", async () => {
    const { me, other } = await seed();
    await save(me, me, MINE);
    const section = await inServer((_, core) =>
      teamProfileSection(core, me, other),
    );
    expect(text(section)).not.toContain(NUMBER);
    expect(text(section)).not.toContain("phone-");
    expect(text(section)).not.toContain(PHONE_WHO);
    const theirOwn = await profileOf(theirs);
    expect(theirOwn).not.toContain(NUMBER);
    expect(theirOwn).toContain(PHONE_NONE);
  });

  it("no notice or outbound post carries a number", async () => {
    const { me } = await seed();
    await save(me, me, MINE);
    const queued = await inServer((sql) =>
      sql
        .exec<{ message: string }>("SELECT message FROM notices")
        .toArray()
        .map((row) => row.message)
        .join(""),
    );
    expect(queued).not.toContain(NUMBER);
    expect(text(outbound.mock.calls)).not.toContain(NUMBER);
  });

  it("Clear from the profile clears it, and the profile then shows none", async () => {
    const { me } = await seed();
    await save(me, me, MINE);
    const cleared = await press(mine, `tm:dm:${guildId}:-:phone-clear`);
    expect(cleared).toContain("Number cleared");
    expect(
      await inServer(
        (sql) =>
          sql
            .exec("SELECT 1 FROM person_phones WHERE person_id = ?", me)
            .toArray().length,
      ),
    ).toBe(0);
    const shown = await profileOf(mine);
    expect(shown).toContain(PHONE_NONE);
    expect(shown).not.toContain(NUMBER);
  });
});
