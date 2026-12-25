/** A change that lands mid-send, a reader of one game of several, and messages Discord will not take. */

import { runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import {
  changeTick,
  keepManyGames,
  lineDue,
  lineTakenBack,
  newDate,
  severalChanged,
} from "../src/team/change-notices";
import { teamModule } from "../src/team/module";
import { movedManyDone } from "../src/team/nudges";
import { guildId, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const NOW = Date.parse("2030-01-01T20:00:00Z");
const READER = "100000000000000001";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const inServer = <T>(run: (core: Core, sql: SqlStorage) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(
      {
        storage: state.storage,
        env: { DISCORD_BOT_TOKEN: "x" },
      } as unknown as Core,
      state.storage.sql,
    ),
  );

beforeEach(async () => {
  vi.setSystemTime(new Date(NOW));
  await inServer((core, sql) => {
    core.storage.kv.put("guild-id", guildId);
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    for (const id of ["g1", "g2"])
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, rink, source, status, created_at, updated_at, previous_starts_at)
         VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-02', '19:00', 'Wolves', 'Rink A', 'manual', 'scheduled', 0, 0, ?)`,
        id,
        NOW / 1000 + 31 * 3600,
        NOW / 1000 + 33 * 3600,
        NOW / 1000 + 30 * 3600,
      );
    sql.exec(
      "INSERT INTO posts (id, kind, module, channel_id, message_id, expires_at, publish_at, next_attempt) VALUES ('game:g1:card', 'team:game', 'team', '200000000000000000', '300000000000000000', 0, 0, 0)",
    );
  });
});

const rows = (sql: SqlStorage) =>
  sql
    .exec(
      "SELECT kind, place, message_id FROM person_messages WHERE user_id = ''",
    )
    .toArray();
const sent = () => Response.json({ id: "400000000000000000" });

describe("a moved game, at the edges", () => {
  /** Ticks while `during` happens in the first request, then once more. */
  const twice = (during: (sql: SqlStorage) => void) =>
    inServer(async (core, sql) => {
      const calls: string[] = [];
      lineDue(sql, "g1");
      outbound.mockImplementation(async (_, init) => {
        calls.push(String(init?.method));
        if (calls.length === 1) during(sql);
        return sent();
      });
      await changeTick(core, () => [READER]);
      await changeTick(core, () => [READER], NOW + 61_000);
      return calls;
    });

  it("says a change that lands while the line is being sent", async () => {
    expect(await twice((sql) => lineDue(sql, "g1"))).toEqual(["POST", "PATCH"]);
  });

  it("removes the line of a game back on while it was being sent", async () => {
    expect(await twice((sql) => lineTakenBack(sql, "g1"))).toEqual([
      "POST",
      "DELETE",
    ]);
  });

  it("keeps a newer change when Discord refuses the line", async () => {
    await inServer(async (core, sql) => {
      lineDue(sql, "g1");
      outbound.mockImplementation(async () => {
        lineDue(sql, "g1");
        return Response.json({ code: 50013 }, { status: 403 });
      });
      await changeTick(core, () => [READER]);
      expect(rows(sql)).toMatchObject([{ kind: "line", place: "due" }]);
    });
  });

  it("names no game to somebody who is not its player", async () => {
    await inServer((core) =>
      expect(
        severalChanged(core, READER, "nobody", ["g1", "g2"]),
      ).toBeUndefined(),
    );
  });

  it.each([
    { status: 400, ticks: 1 },
    { status: 500, ticks: 24 },
  ])("gives up an old message answered $status", async ({ status, ticks }) => {
    await inServer(async (core, sql) => {
      let calls = 0;
      newDate(sql, "g1", "Postponed");
      sql.exec("UPDATE posts SET message_id = '500000000000000000'");
      outbound.mockImplementation(async () => {
        calls++;
        return Response.json({ code: 0 }, { status });
      });
      for (let hour = 0; hour <= 25; hour++)
        await changeTick(core, () => [], NOW + hour * 3_600_000);
      expect(calls).toBe(ticks);
      expect(rows(sql)).toEqual([]);
    });
  });

  it("gives up an old message whose new ticket never goes out", async () => {
    await inServer(async (core, sql) => {
      newDate(sql, "g1", "Postponed");
      await changeTick(core, () => [], NOW);
      await changeTick(core, () => [], NOW + 24 * 3_600_000);
      expect(rows(sql)).toEqual([]);
    });
  });

  it("forgets the games of a message that never goes out", async () => {
    await inServer((core) => {
      keepManyGames(core, "game:g1:moved:1:1", ["g1", "g2"]);
      movedManyDone(core, "game:g1:moved:1:1");
      expect(
        core.storage.kv.get("change-games:game:g1:moved:1:1"),
      ).toBeUndefined();
    });
  });
});
