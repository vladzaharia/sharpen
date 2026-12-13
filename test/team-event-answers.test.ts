import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EVENT_CANCELLED, EVENT_ENDED } from "../src/copy";
import type { PlayerSchedule } from "../src/player/views";
import type { Actor } from "../src/settings";
import type { Answerer } from "../src/team/availability";
import {
  answerEvent,
  eventAnswerCounts,
  eventAnswers,
} from "../src/team/event-answers";
import { cancelEvent, forgetTeamEvents } from "../src/team/events";
import { removeTeamGames } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { guildId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

/** The suite's frozen clock (test/setup.ts). */
const NOW = Date.UTC(2030, 0, 1, 12) / 1000;
const HOUR = 3600;
const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const people = {
  captain: {
    id: "100000000000000601",
    name: "Cap",
    roles: [teamRole, captainRole],
  },
  player: { id: "100000000000000602", name: "Rookie", roles: [teamRole] },
  other: { id: "100000000000000603", name: "Other", roles: [teamRole] },
  stranger: { id: "100000000000000604", name: "Stranger", roles: [] },
};
type Name = keyof typeof people;
const actor = (n: Name): Actor => ({ ...people[n], permissions: "0" });
const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) => run(state.storage.sql));
const act = (n: Name, body: Record<string, unknown>, requestId?: string) =>
  workshop().playerAction(actor(n), {
    requestId: requestId ?? crypto.randomUUID(),
    ...body,
  });
const refusal = async (...args: Parameters<typeof act>) => {
  const out = await act(...args);
  return "error" in out ? out.error : "";
};
const as = (personId: string, teams: string[] = ["t1"]): Answerer => ({
  personId,
  rank: (teamId) => (teams.includes(teamId) ? "player" : null),
  onTeam: () => true,
});
const fails = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
};
const answersOf = (eventId: string) =>
  inServer((sql) =>
    sql
      .exec<{ person_id: string; status: string }>(
        "SELECT person_id, status FROM event_answers WHERE event_id = ? ORDER BY person_id",
        eventId,
      )
      .toArray(),
  );

async function seed() {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    for (const table of ["event_answers", "team_events", "games"])
      sql.exec(`DELETE FROM ${table}`);
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    for (const n of Object.keys(people) as Name[]) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name, number) VALUES (?, ?, '7')",
        n,
        people[n].name,
      );
      sql.exec(
        "INSERT OR REPLACE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        people[n].id,
        n,
        JSON.stringify(people[n].roles),
      );
    }
    const stored = state.storage.kv.get<object>("settings") ?? {};
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: "",
      managerRoleIds: [],
    });
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
}

let count = 0;
/** An event of t1 that starts after `from` seconds from now and lasts an hour. */
const event = (from = 86400, team = "t1", cancelledAt: number | null = null) =>
  inServer((sql) => {
    const id = `ea${++count}`;
    sql.exec(
      "INSERT INTO team_events (id, team_id, title, starts_at, ends_at, cancelled_at, created_by, created_at, updated_by, updated_at) VALUES (?, ?, 'Skate', ?, ?, ?, 'captain', 0, 'captain', 0)",
      id,
      team,
      NOW + from,
      NOW + from + HOUR,
      cancelledAt,
    );
    return id;
  });

describe("event answers", () => {
  beforeEach(seed);

  it("answers, changes and counts", async () => {
    const id = await event();
    await inServer((sql) => {
      expect(answerEvent(sql, as("player"), id, "in", NOW).changed).toBe(true);
      answerEvent(sql, as("other"), id, "maybe", NOW + 1);
      expect(answerEvent(sql, as("player"), id, "in", NOW + 2).changed).toBe(
        false,
      );
      const changed = answerEvent(sql, as("player"), id, "out", NOW + 3);
      expect(changed).toMatchObject({
        changed: true,
        answer: { status: "out", version: 1, setAt: NOW + 3 },
      });
      expect(eventAnswerCounts(sql, id)).toEqual({ in: 0, maybe: 1, out: 1 });
      expect(eventAnswers(sql, id).map((a) => a.personId)).toEqual([
        "other",
        "player",
      ]);
    });
  });

  it("refuses a non-member, a cancelled event, an ended event and a bad answer", async () => {
    const [open, cancelled, ended] = [
      await event(),
      await event(86400, "t1", NOW),
      await event(-2 * HOUR),
    ];
    await inServer((sql) => {
      expect(fails(() => answerEvent(sql, as("x", []), open, "in", NOW))).toBe(
        "Event not found.",
      );
      expect(
        fails(() => answerEvent(sql, as("player"), "nope", "in", NOW)),
      ).toBe("Event not found.");
      expect(
        fails(() => answerEvent(sql, as("player"), cancelled, "in", NOW)),
      ).toBe(EVENT_CANCELLED);
      expect(
        fails(() => answerEvent(sql, as("player"), ended, "in", NOW)),
      ).toBe(EVENT_ENDED);
      expect(
        fails(() => answerEvent(sql, as("player"), open, "yes" as never, NOW)),
      ).toBe("Choose In, Maybe or Out.");
      expect(eventAnswers(sql, open)).toEqual([]);
    });
  });

  it("the answer ends exactly when the event does", async () => {
    const id = await event(-HOUR + 60);
    await inServer((sql) => {
      expect(answerEvent(sql, as("player"), id, "in", NOW).changed).toBe(true);
      expect(
        fails(() => answerEvent(sql, as("player"), id, "out", NOW + 60)),
      ).toBe(EVENT_ENDED);
    });
  });

  it("the player action answers once per request id and refuses a changed body", async () => {
    const id = await event();
    const requestId = crypto.randomUUID();
    const body = { action: "event-answer", eventId: id, answer: "in" };
    const first = await act("player", body, requestId);
    expect(first).toMatchObject({
      result: {
        answer: { eventId: id, status: "in", changed: true },
        counts: { in: 1, maybe: 0, out: 0 },
      },
    });
    expect(await act("player", body, requestId)).toEqual(first);
    expect(await refusal("player", { ...body, answer: "out" }, requestId)).toBe(
      "This request is out of date.",
    );
    expect(await answersOf(id)).toEqual([
      { person_id: "player", status: "in" },
    ]);
  });

  it("cannot replay a reply and its old totals after cancellation clears it", async () => {
    const id = await event();
    const body = { action: "event-answer", eventId: id, answer: "in" };
    const key = crypto.randomUUID();
    expect(await act("player", body, key)).toHaveProperty(
      "result.counts.in",
      1,
    );
    await inServer((sql) => {
      cancelEvent(
        sql,
        { personId: "captain", teamId: "t1", mayManage: true },
        id,
        1,
        NOW,
      );
    });
    expect(await act("player", body, key)).toEqual({ error: EVENT_CANCELLED });
    expect(await answersOf(id)).toEqual([]);
  });

  it("the player action refuses a stranger, a bad answer and a missing event", async () => {
    const id = await event();
    expect(
      await refusal("stranger", {
        action: "event-answer",
        eventId: id,
        answer: "in",
      }),
    ).toMatch(/Profile not found|Event not found/);
    expect(
      await refusal("player", {
        action: "event-answer",
        eventId: id,
        answer: "yes",
      }),
    ).toBe("Choose In, Maybe or Out.");
    expect(
      await refusal("player", {
        action: "event-answer",
        eventId: "nope",
        answer: "in",
      }),
    ).toBe("Event not found.");
    expect(await answersOf(id)).toEqual([]);
  });

  it("two answers from one person at once leave one row", async () => {
    const id = await event();
    const results = await Promise.all([
      act("player", { action: "event-answer", eventId: id, answer: "in" }),
      act("player", { action: "event-answer", eventId: id, answer: "maybe" }),
    ]);
    expect(results.every((r) => !("error" in r))).toBe(true);
    const stored = await answersOf(id);
    expect(stored).toHaveLength(1);
    // Requests run one after the other: the one that wrote last holds version 1.
    const versions = results.map((r) =>
      "result" in r
        ? (r.result as { answer: { status: string; version: number } }).answer
        : null,
    );
    expect(versions.find((a) => a?.version === 1)?.status).toBe(
      stored[0]?.status,
    );
  });

  it("an expected version that is not the stored one is refused", async () => {
    const id = await event();
    const send = (extra: Record<string, unknown>) =>
      refusal("player", {
        action: "event-answer",
        eventId: id,
        answer: "in",
        ...extra,
      });
    expect(await send({ expectedVersion: 3 })).toBe("Answers changed.");
    expect(await send({ expectedVersion: "x" })).toBe(
      "This request is out of date.",
    );
    expect(await send({ expectedVersion: null })).toBe("");
    expect(await send({ expectedVersion: 0 })).toBe("");
    expect(
      await refusal("player", {
        action: "event-answer",
        eventId: id,
        answer: "out",
        expectedVersion: null,
      }),
    ).toBe("Answers changed.");
  });

  it("an archived team's event takes no answers", async () => {
    const id = await event();
    await inServer((sql) => {
      sql.exec("UPDATE teams SET archived_at = ? WHERE id = 't1'", NOW);
      expect(fails(() => answerEvent(sql, as("player"), id, "in", NOW))).toBe(
        "Event not found.",
      );
      sql.exec("UPDATE teams SET archived_at = NULL WHERE id = 't1'");
    });
  });

  it("counts and names only people still on the team", async () => {
    const id = await event();
    await inServer((sql) => {
      answerEvent(sql, as("player"), id, "in", NOW);
      answerEvent(sql, as("other"), id, "out", NOW);
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = 'other'");
      expect(eventAnswerCounts(sql, id)).toEqual({ in: 1, maybe: 0, out: 0 });
      expect(eventAnswers(sql, id).map((a) => a.personId)).toEqual(["player"]);
    });
  });

  it("answers survive a restart", async () => {
    const id = await event();
    await act("player", {
      action: "event-answer",
      eventId: id,
      answer: "maybe",
    });
    await evictDurableObject(workshop());
    expect(await answersOf(id)).toEqual([
      { person_id: "player", status: "maybe" },
    ]);
    await act("other", { action: "event-answer", eventId: id, answer: "in" });
    expect(await answersOf(id)).toHaveLength(2);
  });

  it("cancelling, forgetting a team's events and deleting a team remove the answers", async () => {
    const [a, b, c] = [await event(), await event(), await event()];
    await inServer((sql) => {
      for (const id of [a, b, c]) answerEvent(sql, as("player"), id, "in", NOW);
      cancelEvent(
        sql,
        { personId: "captain", mayManage: true, teamId: "t1" },
        a,
        1,
        NOW,
      );
      expect(eventAnswers(sql, a)).toEqual([]);
      expect(eventAnswers(sql, b)).toHaveLength(1);
      forgetTeamEvents(sql, "t1");
      expect(sql.exec("SELECT 1 FROM event_answers").toArray()).toEqual([]);
    });
    const d = await event();
    await inServer((sql) => {
      answerEvent(sql, as("player"), d, "out", NOW);
      removeTeamGames(sql, "t1");
      expect(sql.exec("SELECT 1 FROM event_answers").toArray()).toEqual([]);
    });
  });

  it("the schedule read says what I answered, who is coming and whether I may answer", async () => {
    const [open, cancelled] = [
      await event(),
      await event(2 * 86400, "t1", NOW),
    ];
    await act("player", {
      action: "event-answer",
      eventId: open,
      answer: "in",
    });
    await act("other", {
      action: "event-answer",
      eventId: open,
      answer: "out",
    });
    const events = async (n: Name) =>
      (
        (await workshop().player(actor(n), "schedule", {
          from: "2030-01-01",
          to: "2030-01-06",
        })) as PlayerSchedule
      ).items.flatMap((i) => (i.type === "event" ? [i.event] : []));
    const mine = await events("player");
    expect(mine.find((e) => e.id === open)).toMatchObject({
      teamName: "Blue Team",
      timeZone: "America/Los_Angeles",
      myAnswer: "in",
      myAnswerVersion: 0,
      canAnswer: true,
      counts: { in: 1, maybe: 0, out: 1 },
    });
    expect(mine.find((e) => e.id === cancelled)).toMatchObject({
      myAnswer: null,
      canAnswer: false,
      counts: { in: 0, maybe: 0, out: 0 },
    });
    const captain = await events("captain");
    expect(captain.find((e) => e.id === open)).toMatchObject({
      myAnswer: null,
      myAnswerVersion: null,
      canAnswer: true,
    });
    expect(await events("stranger")).toEqual([]);
  });

  it("Game Day's events read lists who answered, with the counts", async () => {
    const id = await event();
    await act("player", {
      action: "event-answer",
      eventId: id,
      answer: "maybe",
    });
    const read = (await workshop().gamedayEvents(actor("captain"), {
      team: "t1",
      from: NOW,
      to: NOW + 3 * 86400,
    })) as { view?: { events: Record<string, unknown>[] } };
    expect(read.view?.events).toMatchObject([
      {
        id,
        counts: { in: 0, maybe: 1, out: 0 },
        answers: [
          { personId: "player", name: "Rookie", numeral: "7", answer: "maybe" },
        ],
      },
    ]);
  });
});
