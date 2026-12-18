import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { Profiles } from "../src/profiles";
import {
  type Answerer,
  answer,
  answerCounts,
  answerOf,
  answersFor,
  noReply,
  registeredFor,
  requestReconfirm,
} from "../src/team/availability";
import { addGame } from "../src/team/games";
import { teamModule } from "../src/team/module";
import type { Rank } from "../src/team/ranks";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const NOW = Date.UTC(2026, 11, 9, 12) / 1000;
let sequence = 0;
const members = ["cap", "alt", "p1", "p2", "p3"];

/** Ranks by person id; `outsider` is on no team. */
const ranks: Record<string, Rank> = {
  cap: "captain",
  alt: "alternate",
  p1: "player",
  p2: "player",
  p3: "player",
};
const as = (personId: string): Answerer => ({
  personId,
  rank: () => ranks[personId] ?? null,
  onTeam: (_, id) => id in ranks,
});
const fails = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
};

async function inServer<T>(
  run: (ctx: { sql: SqlStorage; gameId: string; startsAt: number }) => T,
  name = `team-availability-${sequence++}`,
  seed = true,
): Promise<T> {
  const stub = namespace().getByName(name);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    let gameId = "";
    let startsAt = 0;
    if (seed) {
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      for (const id of [...members, "outsider"])
        sql.exec("INSERT OR IGNORE INTO people(id) VALUES (?)", id);
      const row = addGame(
        sql,
        { access: { manager: true }, actorId: "m", rank: () => null },
        "America/Los_Angeles",
        NOW,
        { teamId: team, date: "2027-01-12", time: "20:30" },
      );
      gameId = row.id;
      startsAt = row.starts_at;
    }
    return run({ sql, gameId, startsAt });
  });
}

describe("answers", () => {
  it("records a player's own answer with timing and a note, and keeps them when only the status changes", () =>
    inServer(({ sql, gameId }) => {
      answer(sql, as("p1"), NOW, {
        gameId,
        status: "in",
        late: true,
        note: " Bring pucks ",
      });
      expect(answerOf(sql, gameId, "p1")).toMatchObject({
        status: "in",
        timing: "late",
        note: "Bring pucks",
        source: "card",
        set_by: "p1",
        version: 0,
      });
      answer(sql, as("p1"), NOW + 60, { gameId, status: "maybe" });
      expect(answerOf(sql, gameId, "p1")).toMatchObject({
        status: "maybe",
        timing: "late",
        note: "Bring pucks",
        first_set_at: NOW,
        version: 1,
      });
      answer(sql, as("p1"), NOW + 90, { gameId, status: "in", early: true });
      expect(answerOf(sql, gameId, "p1")?.timing).toBe("late_early");
      answer(sql, as("p1"), NOW + 120, { gameId, status: "out" });
      expect(answerOf(sql, gameId, "p1")).toMatchObject({
        status: "out",
        timing: "on_time",
        note: "Bring pucks",
      });
      expect(
        sql.exec("SELECT COUNT(*) AS n FROM availability_log").one().n,
      ).toBe(4);
    }));

  it("validates the status, the note, the source and the caller", () =>
    inServer(({ sql, gameId }) => {
      const base = { gameId, status: "in" as const };
      expect(
        fails(() =>
          answer(sql, as("p1"), NOW, { ...base, status: "x" as never }),
        ),
      ).toBe("Choose In, Maybe or Out.");
      expect(
        fails(() =>
          answer(sql, as("p1"), NOW, { ...base, note: "x".repeat(61) }),
        ),
      ).toBe("Keep it under 60 characters.");
      expect(
        fails(() =>
          answer(sql, as("p1"), NOW, { ...base, note: "I will kill you" }),
        ),
      ).toMatch(/threats/);
      expect(
        fails(() => answer(sql, as("p1"), NOW, { ...base, source: "ca" })),
      ).toBe("This request is out of date.");
      expect(fails(() => answer(sql, as("outsider"), NOW, base))).toBe(
        "You are not on this team.",
      );
      expect(
        fails(() => answer(sql, as("p1"), NOW, { ...base, gameId: "nope" })),
      ).toBe("Game not found.");
      expect(answersFor(sql, gameId)).toEqual([]);
    }));
});

describe("answer for", () => {
  it("lets a Captain or an Alternate answer for a player and records who did it", () =>
    inServer(({ sql, gameId }) => {
      const result = answer(sql, as("cap"), NOW, {
        gameId,
        personId: "p2",
        status: "maybe",
      });
      expect(result.forOther).toBe(true);
      expect(answerOf(sql, gameId, "p2")).toMatchObject({
        status: "maybe",
        source: "ca",
        set_by: "cap",
      });
      answer(sql, as("alt"), NOW + 1, { gameId, personId: "p2", status: "in" });
      expect(answerOf(sql, gameId, "p2")?.set_by).toBe("alt");
      expect(
        sql
          .exec<{ set_by: string }>(
            "SELECT set_by FROM availability_log ORDER BY id",
          )
          .toArray()
          .map((r) => r.set_by),
      ).toEqual(["cap", "alt"]);
    }));

  it("refuses a player answering for another, a person off the team, and a card source", () =>
    inServer(({ sql, gameId }) => {
      expect(
        fails(() =>
          answer(sql, as("p1"), NOW, { gameId, personId: "p2", status: "in" }),
        ),
      ).toBe("Captains and Alternates only");
      expect(
        fails(() =>
          answer(sql, as("cap"), NOW, {
            gameId,
            personId: "outsider",
            status: "in",
          }),
        ),
      ).toBe("That player is not on this team.");
      expect(
        fails(() =>
          answer(sql, as("cap"), NOW, {
            gameId,
            personId: "p2",
            status: "in",
            source: "card",
          }),
        ),
      ).toBe("This request is out of date.");
      expect(answersFor(sql, gameId)).toEqual([]);
    }));
});

describe("closing and duplicates", () => {
  it("closes at the start for players and for answer for", () =>
    inServer(({ sql, gameId, startsAt }) => {
      answer(sql, as("p1"), startsAt - 1, { gameId, status: "in" });
      expect(
        fails(() => answer(sql, as("p1"), startsAt, { gameId, status: "out" })),
      ).toBe("Answers closed");
      expect(
        fails(() =>
          answer(sql, as("cap"), startsAt + 5, {
            gameId,
            personId: "p2",
            status: "in",
          }),
        ),
      ).toBe("Answers closed");
      expect(answerOf(sql, gameId, "p1")?.status).toBe("in");
    }));

  it("refuses a cancelled game", () =>
    inServer(({ sql, gameId }) => {
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = ?", gameId);
      expect(
        fails(() => answer(sql, as("p1"), NOW, { gameId, status: "in" })),
      ).toBe("Answers closed");
    }));

  it("treats a repeated request as no change", () =>
    inServer(({ sql, gameId }) => {
      const request = { gameId, status: "in" as const, note: "Late bus" };
      const first = answer(sql, as("p1"), NOW, request);
      const again = answer(sql, as("p1"), NOW + 30, request);
      expect(first.changed).toBe(true);
      expect(again.changed).toBe(false);
      expect(answerOf(sql, gameId, "p1")).toMatchObject({
        version: 0,
        set_at: NOW,
      });
      expect(
        sql.exec("SELECT COUNT(*) AS n FROM availability_log").one().n,
      ).toBe(1);
    }));

  it("refuses a stale version and clears a reconfirm flag", () =>
    inServer(({ sql, gameId }) => {
      answer(sql, as("p1"), NOW, {
        gameId,
        status: "in",
        expectedVersion: null,
      });
      expect(
        fails(() =>
          answer(sql, as("p1"), NOW, {
            gameId,
            status: "out",
            expectedVersion: null,
          }),
        ),
      ).toBe("Answers changed.");
      requestReconfirm(sql, gameId);
      const again = answer(sql, as("p1"), NOW + 5, {
        gameId,
        status: "in",
        expectedVersion: 0,
      });
      expect(again.changed).toBe(true);
      expect(answerOf(sql, gameId, "p1")).toMatchObject({
        reconfirm: 0,
        version: 1,
      });
    }));
});

describe("reads", () => {
  it("counts answers, lists the In players and the members with no reply", () =>
    inServer(({ sql, gameId }) => {
      answer(sql, as("p1"), NOW, { gameId, status: "in" });
      answer(sql, as("p2"), NOW + 1, { gameId, status: "maybe" });
      answer(sql, as("cap"), NOW + 2, { gameId, status: "in" });
      expect(answerCounts(sql, gameId)).toEqual({ in: 2, maybe: 1, out: 0 });
      expect(registeredFor(sql, gameId)).toEqual(["p1", "cap"]);
      expect(noReply(sql, gameId, members)).toEqual(["alt", "p3"]);
    }));
});

describe("concurrency and restart", () => {
  it("keeps every answer when many arrive at once, and one person's changes stay ordered", () =>
    inServer(async ({ sql, gameId }) => {
      for (let i = 0; i < 40; i++)
        sql.exec("INSERT INTO people(id) VALUES (?)", `x${i}`);
      const everyone = (id: string): Answerer => ({
        personId: id,
        rank: () => "player",
        onTeam: () => true,
      });
      const statuses = ["in", "maybe", "out"] as const;
      await Promise.all([
        ...Array.from({ length: 40 }, async (_, i) =>
          answer(sql, everyone(`x${i}`), NOW + i, {
            gameId,
            status: statuses[i % 3] ?? "in",
          }),
        ),
        ...[...statuses, ...statuses, ...statuses].map(async (status, i) =>
          answer(sql, as("p1"), NOW + 100 + i, { gameId, status }),
        ),
      ]);
      expect(answerCounts(sql, gameId)).toEqual({ in: 14, maybe: 13, out: 14 });
      expect(answerOf(sql, gameId, "p1")).toMatchObject({
        status: "out",
        version: 8,
      });
      expect(answersFor(sql, gameId)).toHaveLength(41);
      expect(
        sql.exec("SELECT COUNT(*) AS n FROM availability_log").one().n,
      ).toBe(40 + 9);
    }));

  it("keeps answers across a restart and migrates again without harm", async () => {
    const name = `team-availability-restart-${sequence++}`;
    const gameId = await inServer(({ sql, gameId }) => {
      answer(sql, as("p1"), NOW, { gameId, status: "in", note: "Goalie gear" });
      return gameId;
    }, name);
    await inServer(
      ({ sql }) => {
        expect(answerOf(sql, gameId, "p1")).toMatchObject({
          status: "in",
          note: "Goalie gear",
        });
        const after = answer(sql, as("p1"), NOW + 5, { gameId, status: "in" });
        expect(after.changed).toBe(false);
        answer(sql, as("p1"), NOW + 6, { gameId, status: "out" });
        expect(answerOf(sql, gameId, "p1")?.version).toBe(1);
      },
      name,
      false,
    );
  });
});
