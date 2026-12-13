import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, beforeEach, expect } from "vitest";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import { guildId, namespace, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

export const now = Date.parse("2030-01-01T12:00Z") / 1000;
export const zone = "America/Los_Angeles";
export const blue = "100000000000000031";
const red = "100000000000000032";
const captain = "100000000000000041";
export const alternate = "100000000000000042";
export const manager = "100000000000000043";
const actor = (id: string, name: string, ...roles: string[]): Actor => ({
  id: `1000000000000002${id}`,
  name,
  roles,
  permissions: "0",
});
export const people = {
  cap: actor("01", "Kim", blue, captain),
  alt: actor("02", "Sam", blue, alternate),
  player: actor("03", "Bo", blue),
  both: actor("04", "Lee", blue, red),
  rival: actor("05", "Kim", red, captain),
  mgr: actor("06", "Pat", manager),
  sub: actor("07", "Alex"),
};
export const inServer = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => run(state.storage.sql, state.storage)),
  );

export function setupGameExtras() {
  let restore = () => {};
  beforeAll(() => {
    restore = useTeamModule(teamModule);
  });
  afterAll(() => restore());
  afterEach(() => expect(outbound).not.toHaveBeenCalled());
  beforeEach(() => seedGameExtras(guildId));
}

export async function seedGameExtras(server: string) {
  const room = namespace().getByName(server);
  await room.bootstrap(server);
  await runInDurableObject(room, (_, { storage }) =>
    storage.transactionSync(() => {
      const sql = storage.sql;
      for (const [team, name, role] of [
        ["t1", "Blue", blue],
        ["t2", "Red", red],
      ] as const) {
        sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", team, name);
        sql.exec(
          "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
          team,
          role,
        );
      }
      for (const [id, who] of Object.entries(people)) {
        sql.exec(
          "INSERT INTO people (id, name, number) VALUES (?, ?, '00')",
          id,
          who.name,
        );
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
          who.id,
          id,
          JSON.stringify(who.roles),
        );
      }
      for (const [id, team, start] of [
        ["g1", "t1", now + 3600],
        ["g2", "t2", now + 3600],
        ["g3", "t1", now + 86400],
      ] as const)
        sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, note, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '2030-01-01', '05:00', 'Wolves', 'Private game note', 'manual', 0, 0)`,
          id,
          team,
          start,
          start + 3600,
          zone,
        );
      storage.kv.put("settings", {
        ...storage.kv.get<object>("settings"),
        timeZone: zone,
        captainRoleId: captain,
        alternateRoleId: alternate,
        managerRoleIds: [manager],
      });
      storage.kv.put("guild-id", server);
      storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    }),
  );
}

export const gathering = (patch: object = {}) => ({
  requestId: crypto.randomUUID(),
  action: "event-add",
  team: "t1",
  title: "Drinks",
  date: "2030-01-01",
  start: "19:00",
  end: "21:00",
  place: "Private booth",
  ...patch,
});
export const reply = (eventId: string, answer = "in") => ({
  action: "event-answer",
  eventId,
  requestId: crypto.randomUUID(),
  answer,
});
export const write = (who: Actor, input: Record<string, unknown>) =>
  workshop().gamedayEventAction(who, input);
export const answer = (who: Actor, input: Record<string, unknown>) =>
  workshop().playerAction(who, input);
