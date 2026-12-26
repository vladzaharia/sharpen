import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { messageSize } from "../src/discord-layout";
import type { Message } from "../src/protocol";
import { type Answerer, answer } from "../src/team/availability";
import { PARTS } from "../src/team/captain/part";
import { DUTIES, saveDutiesOn } from "../src/team/duties";
import { teamModule } from "../src/team/module";
import { saveGameSettings } from "../src/team/settings";
import { expectRich } from "./discord-expect";
import {
  channelId,
  guildId,
  interaction,
  shown,
  userId,
  workshop,
} from "./helpers";
import { allowNoControl } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const nowSeconds = () => Math.floor(Date.now() / 1000);
const captain = {
  user: { id: userId, username: "Skater" },
  roles: [teamRole, captainRole],
  permissions: "0",
};
const as = (personId: string): Answerer => ({
  personId,
  rank: () => "player",
  onTeam: () => true,
});

/** The fullest Captain state: duties on, over the maximum with a waitlist, a sub ask running, a lineup published. */
async function seed() {
  await runInDurableObject(workshop(), async (_, state) => {
    const sql = state.storage.sql;
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    sql.exec("INSERT INTO people (id, name) VALUES ('cap', 'Skipper')");
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'cap', ?)",
      userId,
      JSON.stringify([teamRole, captainRole]),
    );
    for (let n = 1; n <= 30; n++) {
      sql.exec(
        "INSERT INTO people (id, name) VALUES (?, ?)",
        `p${n}`,
        `Player ${n}`,
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        `1000000000000002${String(n).padStart(2, "0")}`,
        `p${n}`,
        JSON.stringify([teamRole]),
      );
    }
    for (let n = 1; n <= 3; n++) {
      sql.exec(
        "INSERT INTO people (id, name) VALUES (?, ?)",
        `s${n}`,
        `Sub ${n}`,
      );
      sql.exec(
        "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES ('t1', ?, 'W', ?, 'cap', 0)",
        `s${n}`,
        n,
      );
    }
    const at = nowSeconds() + 3 * 86400;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-15', '19:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      at,
      at + 3600,
    );
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("settings", {
      timeZone: "America/Los_Angeles",
      captainRoleId: captainRole,
      alternateRoleId: "",
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
    saveGameSettings(sql, "t1", { max_skaters: 10, max_goalies: 2 });
    saveDutiesOn(sql, "t1", [...DUTIES]);
    for (let n = 1; n <= 30; n++)
      answer(sql, as(`p${n}`), nowSeconds(), { gameId: "g1", status: "in" });
  });
}

const click = (customId: string, values?: string[]) =>
  workshop().handle(
    interaction({
      member: captain,
      channel_id: channelId,
      type: 3,
      message: { id: "100000000000000050", flags: 64 },
      data: { custom_id: customId, ...(values ? { values } : {}) },
    }),
  );

/** Discord's limits: 5 buttons or one select in a row, 40 components, 4000 characters, and the project's 5 rows in a container. */
function expectWithinLimits(response: unknown, where: string) {
  const message = (response as { data: Message }).data;
  expectRich(message);
  const size = messageSize(message);
  expect(size.components, `${where}: components`).toBeLessThanOrEqual(40);
  expect(size.text, `${where}: text`).toBeLessThanOrEqual(4000);
  for (const container of message.components ?? []) {
    if (container.type !== 17) continue;
    const rows = container.components.filter((part) => part.type === 1);
    expect(rows.length, `${where}: rows`).toBeLessThanOrEqual(5);
    for (const row of rows) {
      const selects = row.components.filter((c) => c.type !== 2);
      expect(selects.length, `${where}: select row`).toBeLessThanOrEqual(1);
      if (selects.length)
        expect(row.components.length, `${where}: select alone`).toBe(1);
    }
  }
}

describe("every part of a game stays inside Discord's limits", () => {
  it.each(PARTS)(
    "%s, with duties on, over the maximum and a sub ask running",
    async (part) => {
      allowNoControl();
      await seed();
      await click("tm:game:g1:ask-all:w");
      expectWithinLimits(
        await shown(await click("tm:game:g1:part", [part])),
        part,
      );
    },
  );
  it.each(PARTS)(
    "%s, with duties on and over the maximum before a sub ask",
    async (part) => {
      await seed();
      expectWithinLimits(
        await shown(await click("tm:game:g1:part", [part])),
        part,
      );
    },
  );
});
