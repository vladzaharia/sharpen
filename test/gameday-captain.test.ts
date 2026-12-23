import {
  env,
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Core } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import { alertMessage, alertRef } from "../src/team/alerts";
import { detectDiscipline } from "../src/team/discipline-alerts";
import {
  decideWarning,
  type Warning,
  warningById,
} from "../src/team/discipline-warning";
import type { TeamContext } from "../src/team/discord";
import { eligibility } from "../src/team/eligibility";
import { type Run, review as raise } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import { seedRules } from "../src/team/rules/store";
import { scheduleAlert, syncScheduleAlerts } from "../src/team/schedule-alerts";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import {
  channelId,
  guildId,
  interaction,
  teamsOff,
  userId,
  workshop,
} from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";
import { messageViolations } from "./message-rules";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const alternateRole = "100000000000000033";
const otherRole = "100000000000000034";
const sharpenerRole = "100000000000000035";
const managerRole = "100000000000000036";
const actor = (
  id: string,
  name: string,
  roles: string[],
  permissions = "0",
) => ({
  id,
  name,
  roles,
  permissions,
});
const skater = actor(userId, "Skater", [teamRole, captainRole]);
const alt = actor("100000000000000008", "Alt", [teamRole, alternateRole]);
const rival = actor("100000000000000009", "Rival", [otherRole, captainRole]);
const member = actor("100000000000000010", "Member", [teamRole]);
const sharpener = actor("100000000000000011", "Sharpener", [
  teamRole,
  sharpenerRole,
]);
const dual = actor("100000000000000014", "Dual", [
  teamRole,
  otherRole,
  captainRole,
]);
const manager = actor("100000000000000012", "Manager", [managerRole]);
const administrator = actor("100000000000000013", "Admin", [], "32");
type AlertRow = Parameters<typeof alertMessage>[1];
const inServer = <T>(run: (sql: SqlStorage, core: Core) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );

// Dates far ahead, so they stay in the future: the fall-back and spring-forward Sundays of 2040.
const ON = "2040-01-12";
const input = {
  teamId: "t1",
  kind: "game",
  date: ON,
  time: "20:30",
  opponent: "Wolves",
  rink: "Rink 2",
};

async function seed() {
  await inServer((sql) => {
    sql.exec(
      "INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team'), ('t2', 'Red Team')",
    );
    for (const [team, role] of [
      ["t1", teamRole],
      ["t2", otherRole],
    ])
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    for (const [who, person] of [
      [skater, "cap"],
      [alt, "alt"],
      [rival, "riv"],
      [member, "mem"],
      [sharpener, "sharp"],
      [manager, "man"],
      [administrator, "adm"],
      [dual, "dual"],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", person, who.name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(who.roles),
      );
    }
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    const stored = state.storage.kv.get<Record<string, unknown>>("settings");
    const hour = (n: number) =>
      `${String((new Date().getUTCHours() - 8 + 24 + n) % 24).padStart(2, "0")}:00`;
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      operatorRoleId: sharpenerRole,
      managerRoleIds: [managerRole],
      team: { state: "on", quietStart: hour(3), quietEnd: hour(4) },
    });
  });
}

type Who = ReturnType<typeof actor>;
const op = (who: Who, body: Record<string, unknown>, opId?: string) =>
  workshop().submitGameday(who, {
    opId: opId ?? crypto.randomUUID(),
    ...body,
  });
const dashboard = (who: Who, body: Record<string, unknown>) =>
  workshop().submitTeam(who, { requestId: crypto.randomUUID(), ...body });
type Saved = {
  saved: true;
  changed: boolean;
  current: Record<string, unknown> | null;
  revision: number;
};
const saved = async (outcome: ReturnType<typeof op>) => {
  const value = await outcome;
  if ("error" in value) throw new Error(`${value.code}: ${value.error}`);
  return value.result as Saved;
};
const refused = async (outcome: ReturnType<typeof op>) => {
  const value = await outcome;
  if (!("error" in value)) throw new Error("expected a refusal");
  return value as { error: string; code: string; field?: string };
};
const make = async (teamId = "t1") => {
  const outcome = await dashboard(manager, {
    action: "game-add",
    ...input,
    teamId,
  });
  if ("error" in outcome) throw new Error(outcome.error);
  return (outcome.result as { gameId: string }).gameId;
};
type Snapshot = {
  revision: number;
  post: { failed: boolean; reason: string | null; retryable: boolean };
  leagueChanges: {
    id: string;
    kind: string;
    what: string;
    league: string | null;
    ours: string | null;
    choices: { decision: string; label: string; target: string | null }[];
  }[];
  people: { id: string; suspended: boolean }[];
};
const snapshot = async (who: Who, gameId: string) =>
  (await workshop().gamedayGame(who, gameId, null)).game as Snapshot;

/** The game's post stopped for good with a reason, still being tried, or sent. */
const post = (
  gameId: string,
  state: "failed" | "retrying" | "sent",
  key = "card",
  publishAt = 0,
) =>
  inServer((sql) =>
    sql.exec(
      `INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, active, attempts, last_error)
       VALUES (?, 'game-card', 'c', ?, 0, ?, 0, 'team', ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET active = excluded.active, attempts = excluded.attempts, last_error = excluded.last_error, message_id = excluded.message_id`,
      `game:${gameId}:${key}`,
      state === "sent" ? "m1" : null,
      publishAt,
      gameId,
      state === "failed" ? 0 : 1,
      state === "sent" ? 0 : 20,
      state === "failed"
        ? "Discord denied access to the channel."
        : state === "retrying"
          ? "HTTP 500"
          : null,
    ),
  );
const postState = (gameId: string) =>
  inServer((sql) =>
    sql
      .exec<{ active: number; attempts: number; last_error: string | null }>(
        "SELECT active, attempts, last_error FROM posts WHERE id = ?",
        `game:${gameId}:card`,
      )
      .one(),
  );
const score = (goalsFor: number, goalsAgainst: number, result: string) => ({
  for: goalsFor,
  against: goalsAgainst,
  decidedIn: null,
  result,
});
const review = (
  gameId: string,
  id = "rv1",
  kind = "result",
  field = "",
  detail: object = { league: score(3, 2, "W"), yours: score(2, 3, "L") },
) =>
  inServer((sql) =>
    sql.exec(
      `INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at)
       VALUES (?, ?, 't1', ?, ?, ?, ?, 1, 1)`,
      id,
      gameId,
      kind,
      `game:${gameId}`,
      field,
      JSON.stringify(detail),
    ),
  );
const decision = (id = "rv1") =>
  inServer(
    (sql) =>
      sql
        .exec<{ decision: string | null }>(
          "SELECT decision FROM league_review WHERE id = ?",
          id,
        )
        .one().decision,
  );
const revisionOfGame = (gameId: string) =>
  inServer(
    (sql) =>
      sql
        .exec<{ gameday_revision: number }>(
          "SELECT gameday_revision FROM games WHERE id = ?",
          gameId,
        )
        .one().gameday_revision,
  );
const goalsOf = (gameId: string) =>
  inServer(
    (sql) =>
      sql
        .exec<{ goals_for: number | null }>(
          "SELECT goals_for FROM games WHERE id = ?",
          gameId,
        )
        .one().goals_for,
  );
const rinkOf = (gameId: string) =>
  inServer(
    (sql) =>
      sql
        .exec<{ rink: string }>("SELECT rink FROM games WHERE id = ?", gameId)
        .one().rink,
  );
const suspend = (id = "s1", teamId: string | null = "t1", person = "mem") =>
  inServer((sql) =>
    sql.exec(
      "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, note, entered_by, created_at) VALUES (?, ?, ?, 'entered', 'active', '2030-01-01', 2, 'private reason', 'man', 0)",
      id,
      person,
      teamId,
    ),
  );

const setup = async () => {
  await seed();
  await inServer((sql) =>
    sql.exec(
      "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'mem', 'm', 0)",
    ),
  );
  return make();
};

const retry = (who: Who, gameId: string, extra: Record<string, unknown> = {}) =>
  op(who, { action: "post-retry", gameId, ...extra });
const decide = (
  who: Who,
  gameId: string,
  choice: string,
  extra: Record<string, unknown> = {},
) =>
  op(who, {
    action: "league-decide",
    gameId,
    id: "rv1",
    decision: choice,
    ...extra,
  });
const mark = (who: Who, gameId: string, state = "served", version = 0) =>
  op(who, {
    action: "susp-game-mark",
    gameId,
    personId: "mem",
    state,
    expectedVersion: version,
  });
const appeal = (who: Who, teamId = "t1", id = "s1", version = 0) =>
  op(who, { action: "susp-appeal", teamId, id, expectedVersion: version });

/** A card post the alarm can send now: the channel is verified and the team has it. */
const sendable = (gameId: string) =>
  inServer((sql, core) => {
    recordVerified(core.storage, [channelId]);
    sql.exec(
      `INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject)
       VALUES (?, 'game-card', ?, ?, 0, 0, 'team', ?)`,
      `game:${gameId}:card`,
      channelId,
      Date.now() + 86_400_000,
      gameId,
    );
  });
const tick = async () => {
  await runInDurableObject(workshop(), (_, state) =>
    state.storage.setAlarm(Date.now()),
  );
  await runDurableObjectAlarm(workshop());
};
const sends = () =>
  outbound.mock.calls.filter(
    ([url, init]) =>
      init?.method === "POST" &&
      String(url).endsWith(`/channels/${channelId}/messages`),
  ).length;

describe("Game Day post retry", () => {
  it("shows a failed post in words and queues it again for a Captain, once per op", async () => {
    const gameId = await setup();
    expect((await snapshot(skater, gameId)).post).toEqual({
      failed: false,
      reason: null,
      retryable: false,
    });
    await post(gameId, "failed");
    const before = await snapshot(skater, gameId);
    expect(before.post).toEqual({
      failed: true,
      reason: "Discord denied access to the channel.",
      retryable: true,
    });
    const opId = crypto.randomUUID();
    const first = await saved(
      op(skater, { action: "post-retry", gameId }, opId),
    );
    expect(first).toMatchObject({
      changed: true,
      current: { gameId, key: "card" },
    });
    expect(first.revision).toBe(before.revision + 1);
    expect(await postState(gameId)).toEqual({
      active: 1,
      attempts: 0,
      last_error: null,
    });
    expect((await snapshot(skater, gameId)).post.failed).toBe(false);
    // The same op again answers what it first did, and the post is not touched twice.
    await post(gameId, "failed");
    expect(
      await saved(op(skater, { action: "post-retry", gameId }, opId)),
    ).toEqual(first);
    expect((await postState(gameId)).active).toBe(0);
    expect(await revisionOfGame(gameId)).toBe(first.revision);
  });

  it("finds the posts of a game whose id is longer than 60 characters", async () => {
    const made = await setup();
    const gameId = `league:${"season-2143-division-5033-".repeat(3)}game_100%`;
    await inServer((sql) =>
      sql.exec("UPDATE games SET id = ? WHERE id = ?", gameId, made),
    );
    await post(gameId, "failed");
    expect((await snapshot(skater, gameId)).post.failed).toBe(true);
    await saved(op(skater, { action: "post-retry", gameId }));
    expect((await postState(gameId)).active).toBe(1);
    await post(gameId, "retrying");
    expect(await refused(retry(skater, gameId))).toEqual({
      code: "bad-input",
      error: "This post is still retrying.",
    });
  });

  it("names a stored reason in words, never a status code", async () => {
    const gameId = await setup();
    await post(gameId, "failed");
    await inServer((sql) =>
      sql.exec(
        "UPDATE posts SET last_error = 'HTTP 403 code 50013' WHERE id = ?",
        `game:${gameId}:card`,
      ),
    );
    const { post: shown } = await snapshot(alt, gameId);
    expect(shown.reason).toMatch(/^Discord/);
    expect(shown.reason).not.toMatch(/\d{3}/);
  });

  it("refuses while the post is still being tried, and a post that is not failed", async () => {
    const gameId = await setup();
    await post(gameId, "retrying");
    expect(await refused(retry(skater, gameId, { key: "card" }))).toEqual({
      code: "bad-input",
      error: "This post is still retrying.",
    });
    expect((await snapshot(skater, gameId)).post.failed).toBe(false);
    await inServer((sql) =>
      sql.exec(
        "UPDATE posts SET attempts = 0, last_error = NULL WHERE id = ?",
        `game:${gameId}:card`,
      ),
    );
    expect(await refused(retry(skater, gameId, { key: "card" }))).toEqual({
      code: "bad-input",
      error: "This post is waiting to be sent.",
    });
    await post(gameId, "sent");
    expect(await refused(retry(skater, gameId, { key: "card" }))).toEqual({
      code: "bad-input",
      error: "Post not found.",
    });
  });

  it("answers a second retry while the first is queued, and sends the post once", async () => {
    // Tried with its picture first, then in words.
    expectLogs("picture_refused", "post_unavailable");
    const gameId = await setup();
    await sendable(gameId);
    outbound.mockImplementation(
      async () => new Response("{}", { status: 403 }),
    );
    await tick();
    expect((await snapshot(skater, gameId)).post.failed).toBe(true);
    await saved(retry(skater, gameId));
    // The real state after a retry: queued, no attempts, no error.
    expect(await postState(gameId)).toEqual({
      active: 1,
      attempts: 0,
      last_error: null,
    });
    expect(await refused(retry(alt, gameId))).toEqual({
      code: "bad-input",
      error: "This post is waiting to be sent.",
    });
    outbound.mockReset();
    outbound.mockImplementation(async () =>
      Response.json({ id: "2000000000000001" }),
    );
    vi.setSystemTime(Date.now() + 5_000);
    await tick();
    expect(sends()).toBe(1);
    expect((await snapshot(skater, gameId)).post.failed).toBe(false);
    await tick();
    expect(sends()).toBe(1);
  });

  it("moves the game's revision when its post stops for good and when it is sent", async () => {
    // Tried with its picture first, then in words.
    expectLogs("picture_refused", "post_unavailable");
    const gameId = await setup();
    await sendable(gameId);
    const start = (await snapshot(skater, gameId)).revision;
    outbound.mockImplementation(
      async () => new Response("{}", { status: 403 }),
    );
    await tick();
    const failed = await snapshot(skater, gameId);
    expect(failed.post.failed).toBe(true);
    expect(failed.revision).toBeGreaterThan(start);
    await saved(retry(skater, gameId));
    outbound.mockReset();
    outbound.mockImplementation(async () =>
      Response.json({ id: "2000000000000001" }),
    );
    vi.setSystemTime(Date.now() + 5_000);
    const queued = (await snapshot(skater, gameId)).revision;
    await tick();
    const sent = await snapshot(skater, gameId);
    expect(sent.post.failed).toBe(false);
    expect(sent.revision).toBeGreaterThan(queued);
  });

  it("shows a post of a called-off game as failed with no retry, and clears it when a newer post is sent or the game ends", async () => {
    const gameId = await setup();
    await post(gameId, "failed");
    await saved(op(alt, { action: "game-cancel", gameId }));
    expect((await snapshot(skater, gameId)).post).toEqual({
      failed: true,
      reason: "Discord denied access to the channel.",
      retryable: false,
    });
    expect(await refused(retry(skater, gameId))).toEqual({
      code: "bad-input",
      error: "This post can no longer be sent.",
    });
    // A newer post of the game that went out answers it.
    await post(gameId, "sent", "reminder", 100);
    expect((await snapshot(skater, gameId)).post.failed).toBe(false);
    await inServer((sql) =>
      sql.exec("DELETE FROM posts WHERE id = ?", `game:${gameId}:reminder`),
    );
    expect((await snapshot(skater, gameId)).post.failed).toBe(true);
    // The game ending clears a card that did not go out; the result post stays until sent.
    await inServer((sql) =>
      sql.exec("UPDATE games SET ends_at = 1 WHERE id = ?", gameId),
    );
    expect((await snapshot(skater, gameId)).post.failed).toBe(false);
    await post(gameId, "failed", "result");
    expect((await snapshot(skater, gameId)).post).toMatchObject({
      failed: true,
      retryable: false,
    });
  });

  it("answers a Captain of another team, a sharpener and a player with one refusal; a manager acts for any team", async () => {
    const gameId = await setup();
    await post(gameId, "failed");
    const answers = [];
    for (const who of [rival, sharpener, member])
      answers.push(await refused(retry(who, gameId)));
    expect(answers[0]).toMatchObject({ code: "not-captain" });
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect(await refused(retry(skater, "nope"))).toEqual(answers[0]);
    expect((await postState(gameId)).active).toBe(0);
    await saved(retry(manager, gameId));
    expect((await postState(gameId)).active).toBe(1);
    const other = await make("t2");
    await post(other, "failed");
    await saved(retry(administrator, other));
    expect((await postState(other)).active).toBe(1);
  });
});

describe("Game Day league changes", () => {
  it("shows a change in words with its two answers and applies either one", async () => {
    const gameId = await setup();
    await review(gameId);
    const shown = (await snapshot(alt, gameId)).leagueChanges;
    expect(shown).toEqual([
      {
        id: "rv1",
        kind: "result",
        what: "Result",
        league: "Won 3–2",
        ours: "Lost 2–3",
        choices: [
          { decision: "apply", label: "Use league", target: null },
          { decision: "keep", label: "Keep ours", target: null },
        ],
      },
    ]);
    const before = await revisionOfGame(gameId);
    const kept = await saved(decide(skater, gameId, "keep"));
    expect(kept).toMatchObject({
      changed: true,
      current: { reviewId: "rv1", decision: "keep", gameId },
    });
    expect(kept.revision).toBeGreaterThan(before);
    expect(await goalsOf(gameId)).toBeNull();
    expect((await snapshot(skater, gameId)).leagueChanges).toEqual([]);
    await review(gameId, "rv2");
    await saved(decide(alt, gameId, "apply", { id: "rv2" }));
    expect(await goalsOf(gameId)).toBe(3);
  });

  it("words a score as the Discord card and the web do, and a sheet change has no values", async () => {
    const gameId = await setup();
    await review(gameId, "rv1", "result", "", {
      league: { for: 2, against: 3, decidedIn: "OT", result: "OTL" },
      yours: { for: null, against: null, decidedIn: null, result: null },
    });
    await review(gameId, "rv2", "sheet", "", { league: {}, yours: {} });
    const shown = (await snapshot(skater, gameId)).leagueChanges;
    expect(
      shown.map(({ id, what, league, ours }) => ({ id, what, league, ours })),
    ).toEqual([
      { id: "rv1", what: "Result", league: "Lost 2–3 in overtime", ours: null },
      { id: "rv2", what: "Game sheet", league: null, ours: null },
    ]);
  });

  it("moves an open game's revision when a league sync raises, changes and closes a change", async () => {
    const gameId = await setup();
    const run = (sql: SqlStorage) =>
      ({ sql, now: 5, result: { held: [] } }) as unknown as Run;
    const held = {
      kind: "result",
      subject: `game:${gameId}`,
      gameId,
      teamId: "t1",
    } as const;
    const step = (league: unknown, yours: unknown) =>
      inServer((sql) => raise(run(sql), held as never, league, yours));
    const before = (await snapshot(skater, gameId)).revision;
    expect(await step(score(3, 2, "W"), score(2, 3, "L"))).toBe("held");
    const raised = await snapshot(skater, gameId);
    expect(raised.revision).toBeGreaterThan(before);
    expect(raised.leagueChanges).toHaveLength(1);
    expect(await step(score(4, 2, "W"), score(2, 3, "L"))).toBe("held");
    const changed = await snapshot(skater, gameId);
    expect(changed.revision).toBeGreaterThan(raised.revision);
    expect(changed.leagueChanges[0]?.league).toBe("Won 4–2");
    expect(await step(score(2, 3, "L"), score(2, 3, "L"))).toBe("agree");
    const closed = await snapshot(skater, gameId);
    expect(closed.revision).toBeGreaterThan(changed.revision);
    expect(closed.leagueChanges).toEqual([]);
  });

  it("does not offer a change only a manager decides, to a Captain or to a manager acting in Game Day", async () => {
    const gameId = await setup();
    await review(gameId, "rv1", "edited", "rink", {
      league: "Rink 9",
      yours: "Rink 2",
    });
    expect((await snapshot(skater, gameId)).leagueChanges).toEqual([]);
    for (const who of [skater, manager])
      expect(await refused(decide(who, gameId, "apply"))).toEqual({
        code: "bad-input",
        error: "Change not found.",
      });
    expect(await rinkOf(gameId)).toBe("Rink 2");
    expect(await decision()).toBeNull();
  });

  it("refuses a change of another game, a choice that is not one, and the same refusal for people who may not decide", async () => {
    const gameId = await setup();
    await review(gameId);
    const stranger = await make();
    expect(await refused(decide(skater, stranger, "keep"))).toEqual({
      code: "bad-input",
      error: "Change not found.",
    });
    expect(await refused(decide(skater, gameId, "later"))).toEqual({
      code: "bad-input",
      error: "Choose Use league or Keep ours.",
      field: "decision",
    });
    // A change of the other team's game, with the other team's id, is not found from this one.
    const reds = await make("t2");
    await inServer((sql) =>
      sql.exec(
        `INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at)
         VALUES ('rv9', ?, 't2', 'result', ?, '', ?, 1, 1)`,
        reds,
        `game:${reds}`,
        JSON.stringify({ league: score(1, 0, "W"), yours: score(0, 1, "L") }),
      ),
    );
    expect(
      await refused(decide(skater, gameId, "keep", { id: "rv9" })),
    ).toEqual({
      code: "bad-input",
      error: "Change not found.",
    });
    expect(
      await refused(decide(skater, reds, "keep", { id: "rv9" })),
    ).toMatchObject({
      code: "not-captain",
    });
    const first = await refused(decide(rival, gameId, "keep"));
    expect(first.code).toBe("not-captain");
    for (const who of [sharpener, member])
      expect(await refused(decide(who, gameId, "keep"))).toEqual(first);
    expect(await decision()).toBeNull();
    await saved(decide(manager, gameId, "keep"));
    expect(await decision()).toBe("keep");
  });

  it("lets one side win when the dashboard and Game Day answer the same change", async () => {
    const gameId = await setup();
    const onDashboard = (id: string, choice: string) =>
      dashboard(manager, { action: "league-decide", id, decision: choice });
    await review(gameId);
    // Game Day first: the dashboard gets the existing answer.
    await saved(decide(skater, gameId, "apply"));
    expect(await onDashboard("rv1", "keep")).toMatchObject({
      error: "Already decided.",
    });
    expect(await goalsOf(gameId)).toBe(3);
    // The dashboard first: Game Day is refused with the same answer, and nothing changes.
    await review(gameId, "rv3", "result", "", {
      league: score(5, 0, "W"),
      yours: score(3, 2, "W"),
    });
    const open = await revisionOfGame(gameId);
    expect(await onDashboard("rv3", "keep")).not.toHaveProperty("error");
    const answered = await revisionOfGame(gameId);
    expect(answered).toBeGreaterThan(open);
    expect(
      await refused(decide(skater, gameId, "apply", { id: "rv3" })),
    ).toEqual({ code: "bad-input", error: "Already decided." });
    expect(await goalsOf(gameId)).toBe(3);
    expect(await revisionOfGame(gameId)).toBe(answered);
  });
});

describe("Game Day suspensions", () => {
  it("marks a game served for a Captain, replays the op, and refuses a stale version", async () => {
    const gameId = await setup();
    await suspend();
    const opId = crypto.randomUUID();
    const body = {
      action: "susp-game-mark",
      gameId,
      personId: "mem",
      state: "served",
      expectedVersion: 0,
    };
    const first = await saved(op(skater, body, opId));
    expect(first).toMatchObject({
      changed: true,
      current: { gameId, personId: "mem", state: "served", version: 1 },
    });
    expect(await saved(op(skater, body, opId))).toEqual(first);
    expect(await refused(mark(skater, gameId, "not-served", 0))).toEqual({
      code: "bad-input",
      error: "This game changed. Reload and try again.",
    });
    const again = await saved(mark(alt, gameId, "not-served", 1));
    expect(again.current).toMatchObject({ state: "not-served", version: 2 });
    expect(again.revision).toBeGreaterThan(first.revision);
  });

  it("records an appeal for a suspension shown to the team, once", async () => {
    await setup();
    await suspend();
    const opId = crypto.randomUUID();
    const body = {
      action: "susp-appeal",
      teamId: "t1",
      id: "s1",
      expectedVersion: 0,
    };
    const first = await saved(op(skater, body, opId));
    expect(first).toMatchObject({
      changed: true,
      revision: 0,
      current: { id: "s1", version: 1 },
    });
    expect(first.current?.appealSentOn).toEqual(expect.any(String));
    expect(await saved(op(skater, body, opId))).toEqual(first);
    expect(await refused(appeal(alt, "t1", "s1", 0))).toEqual({
      code: "bad-input",
      error: "This suspension changed. Reload and try again.",
    });
  });

  it("gives a rival Captain, a sharpener and a player one refusal, and a manager what a Captain gets", async () => {
    const gameId = await setup();
    await suspend();
    const first = await refused(mark(rival, gameId));
    expect(first.code).toBe("not-captain");
    for (const who of [sharpener, member])
      expect(await refused(mark(who, gameId))).toEqual(first);
    for (const who of [rival, sharpener, member])
      expect(await refused(appeal(who))).toEqual(first);
    expect(await refused(appeal(rival, "t2"))).toEqual(first);
    // A suspension that arose on another team, of a person who is not on this one, is not shown to it.
    await suspend("s2", "t2", "riv");
    expect(await refused(appeal(skater, "t1", "s2"))).toEqual(first);
    expect(await refused(appeal(skater, "t1", "missing"))).toEqual(first);
    await saved(mark(manager, gameId));
    await saved(appeal(administrator));
    // Adding, lifting and the rest stay on the dashboard.
    for (const action of ["susp-add", "susp-lift", "susp-edit", "susp-restore"])
      expect(await refused(op(manager, { action, gameId }))).toEqual({
        code: "unknown-action",
        error: "Unknown action.",
      });
  });

  it("flags a suspended player in the snapshot without the length or reason", async () => {
    const gameId = await setup();
    await suspend();
    const shown = await snapshot(skater, gameId);
    const flags = shown.people.filter((person) => person.suspended);
    expect(flags.map((person) => person.id)).toEqual(["mem"]);
    expect(JSON.stringify(shown)).not.toContain("private reason");
  });

  it("keeps each field to the team: another team's person, and a player on both teams", async () => {
    const gameId = await setup();
    await suspend();
    // A person of the other team is refused like an unknown one.
    const outsider = await refused(
      op(skater, {
        action: "susp-game-mark",
        gameId,
        personId: "riv",
        state: "served",
        expectedVersion: 0,
      }),
    );
    expect(outsider).toEqual({
      code: "bad-input",
      error: "Choose a player on the team.",
      field: "personId",
    });
    expect(
      await refused(
        op(skater, {
          action: "susp-game-mark",
          gameId,
          personId: "nobody",
          state: "served",
          expectedVersion: 0,
        }),
      ),
    ).toEqual(outsider);
    // A player on both teams whose suspension arose on the other team: it counts no blue game.
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'riv', 'm', 0)",
      ),
    );
    await suspend("s3", "t2", "riv");
    expect(
      await refused(
        op(skater, {
          action: "susp-game-mark",
          gameId,
          personId: "riv",
          state: "served",
          expectedVersion: 0,
        }),
      ),
    ).toEqual({
      code: "bad-input",
      error: "No suspension counts this game.",
    });
    // The blue Captain sees it, and may not appeal it: the red Captains and the player may.
    expect(await refused(appeal(skater, "t1", "s3"))).toEqual({
      code: "bad-input",
      error:
        "You can’t record this. Only the player, a Captain, an Alternate or a manager can.",
    });
  });

  it("reads one team at a time for a Captain of two teams", async () => {
    const blue = await setup();
    const red = await make("t2");
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t2', 'mem', 'm', 0)",
      );
      for (const id of [blue, red])
        sql.exec(
          "UPDATE games SET starts_at = 1700000000, ends_at = 1700003600, local_date = '2030-06-01' WHERE id = ?",
          id,
        );
    });
    await suspend("s3", "t2", "mem");
    await saved(mark(dual, red));
    const read = async (team: string) =>
      (await workshop().gamedayDiscipline(dual, team)).view?.open ?? [];
    // Viewed as red: the red game and its mark.
    expect(await read("t2")).toMatchObject([
      {
        id: "s3",
        served: 1,
        remaining: 1,
        canMark: true,
        matches: [{ gameId: red, state: "served" }],
      },
    ]);
    // Viewed as blue: the suspension is shown, with the person's count, and none of red's games.
    const shown = await read("t1");
    expect(shown).toMatchObject([
      {
        id: "s3",
        served: 1,
        remaining: 1,
        canMark: false,
        canAppeal: false,
        matches: [],
      },
    ]);
    expect(JSON.stringify(shown)).not.toContain(red);
    expect(await mark(dual, blue)).toMatchObject({
      error: "No suspension counts this game.",
    });
  });

  it("reads a team's open suspensions and what its Captain may do", async () => {
    const gameId = await setup();
    await suspend();
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET starts_at = 1700000000, ends_at = 1700003600, local_date = '2030-06-01' WHERE id = ?",
        gameId,
      ),
    );
    const read = async (who: Who, team: unknown) =>
      workshop().gamedayDiscipline(who, team);
    const own = await read(skater, "t1");
    expect(own.error).toBeNull();
    expect(own.view).toMatchObject({
      teamId: "t1",
      open: [
        {
          id: "s1",
          personId: "mem",
          name: "Member",
          games: 2,
          openEnded: false,
          served: 0,
          remaining: 2,
          canMark: true,
          // No rules seeded on this server: the suspension still reads, appealable, with no deadline.
          canAppeal: true,
          appealDeadline: null,
          matches: [{ gameId, date: "2030-06-01", state: null, version: 0 }],
        },
      ],
    });
    expect(JSON.stringify(own.view)).not.toContain("private reason");
    await saved(mark(skater, gameId));
    const after = (await read(manager, "t1")).view?.open[0];
    expect(after).toMatchObject({
      served: 1,
      remaining: 1,
      matches: [{ state: "served", version: 1 }],
    });
    const refusal = await read(rival, "t1");
    expect(refusal).toMatchObject({ code: "not-captain", view: null });
    for (const who of [sharpener, member])
      expect(await read(who, "t1")).toMatchObject({
        code: refusal.code,
        error: refusal.error,
      });
    expect(await read(skater, "nope")).toMatchObject({ code: refusal.code });
  });
});

describe("Game Day game settings for a Captain", () => {
  it("adds, edits, cancels and restores a game from Game Day while the dashboard refuses a Captain", async () => {
    await setup();
    expect(
      "error" in (await dashboard(skater, { action: "game-add", ...input })),
    ).toBe(true);
    const added = await saved(op(skater, { action: "game-add", ...input }));
    const gameId = String(added.current?.gameId);
    expect(gameId).not.toBe("undefined");
    expect(
      "error" in
        (await dashboard(skater, { action: "game-cancel", id: gameId })),
    ).toBe(true);
    await saved(op(skater, { action: "game-edit", gameId, rink: "Rink 7" }));
    expect(await rinkOf(gameId)).toBe("Rink 7");
    await saved(op(alt, { action: "game-cancel", gameId }));
    expect((await snapshot(skater, gameId)).people).toBeDefined();
    await saved(op(alt, { action: "game-restore", gameId }));
    const status = await inServer(
      (sql) =>
        sql
          .exec<{ status: string }>(
            "SELECT status FROM games WHERE id = ?",
            gameId,
          )
          .one().status,
    );
    expect(status).toBe("scheduled");
  });
});

describe("Game Day Captain actions, restarts and gates", () => {
  it("answers a replay after the server restarts, without applying twice", async () => {
    const gameId = await setup();
    await post(gameId, "failed");
    const opId = crypto.randomUUID();
    const first = await saved(
      op(skater, { action: "post-retry", gameId }, opId),
    );
    await evictDurableObject(workshop());
    await post(gameId, "failed");
    expect(
      await saved(op(skater, { action: "post-retry", gameId }, opId)),
    ).toEqual(first);
    expect((await postState(gameId)).active).toBe(0);
  });

  it("replays every Captain op after the server restarts, without applying twice", async () => {
    const gameId = await setup();
    await suspend();
    await review(gameId);
    const bodies = [
      { action: "league-decide", gameId, id: "rv1", decision: "apply" },
      {
        action: "susp-game-mark",
        gameId,
        personId: "mem",
        state: "served",
        expectedVersion: 0,
      },
      { action: "susp-appeal", teamId: "t1", id: "s1", expectedVersion: 0 },
    ];
    for (const body of bodies) {
      const opId = crypto.randomUUID();
      const first = await saved(op(skater, body, opId));
      await evictDurableObject(workshop());
      expect(await saved(op(skater, body, opId))).toEqual(first);
    }
    expect(await goalsOf(gameId)).toBe(3);
    expect(
      await inServer((sql) => ({
        mark: sql
          .exec<{ version: number }>(
            "SELECT version FROM suspension_games WHERE game_id = ?",
            gameId,
          )
          .one().version,
        appeal: sql
          .exec<{ version: number }>(
            "SELECT version FROM suspensions WHERE id = 's1'",
          )
          .one().version,
      })),
    ).toEqual({ mark: 1, appeal: 1 });
  });

  it("marks the standing game for a queued op naming a game a merge absorbed", async () => {
    const gameId = await setup();
    await suspend();
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO gameday_ops (id, result, created_at) VALUES ('redirect:gone', ?, 0)",
        JSON.stringify({ to: gameId }),
      ),
    );
    expect(await saved(mark(skater, "gone"))).toMatchObject({
      current: { gameId, state: "served" },
    });
  });

  it("refuses while the server is paused", async () => {
    const gameId = await setup();
    await post(gameId, "failed");
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", { at: 0 }),
    );
    const said = await runInDurableObject(workshop(), async (instance) => {
      try {
        await instance.submitGameday(skater, {
          opId: crypto.randomUUID(),
          action: "post-retry",
          gameId,
        });
        return "accepted";
      } catch (error) {
        return error instanceof Error ? error.message : "unknown";
      }
    });
    expect(said).toContain("paused");
    expect((await postState(gameId)).active).toBe(0);
  });

  it("refuses while Teams is off", async () => {
    const gameId = await setup();
    await post(gameId, "failed");
    await teamsOff();
    expect((await refused(retry(skater, gameId))).code).toBe("teams-off");
    expect(await workshop().teamRefusal()).toBeTruthy();
  });
});

describe("early warnings in Game Day", () => {
  const warn = (gameId: string, id = "w1") =>
    inServer((sql) => {
      sql.exec(
        "INSERT INTO discipline_events (id, person_id, team_id, game_id, kind, local_date, ordinal, minimum, basis, warning) VALUES (?, 'mem', 't1', ?, 'three-penalty', '2030-01-01', 1, 2, '{}', 'open')",
        id,
        gameId,
      );
    });
  const detect = () =>
    inServer((_, core) =>
      detectDiscipline(core, Math.floor(Date.now() / 1000)),
    );
  const alertOpen = () =>
    inServer(
      (sql) =>
        sql
          .exec(
            "SELECT 1 FROM ca_alerts WHERE kind = 'suspension' AND resolved_at IS NULL AND json_extract(detail, '$.key') = 'warn:w1'",
          )
          .toArray().length === 1,
    );
  const review = (who: Who, decision: string, opId?: string) =>
    op(
      who,
      {
        action: "susp-review",
        reviewId: "w1",
        decision,
        ...(decision === "keep"
          ? { target: "other", version: 0 }
          : {
              games: "2",
              date: new Date(Date.now() - 2 * 86400000)
                .toISOString()
                .slice(0, 10),
            }),
      },
      opId,
    );

  it("adopts an open warning alert raised without a game id instead of raising a second", async () => {
    const gameId = await setup();
    await warn(gameId);
    await detect();
    await inServer((sql) =>
      sql.exec("UPDATE ca_alerts SET game_id = NULL WHERE kind = 'suspension'"),
    );
    await detect();
    await detect();
    const rows = await inServer((sql) =>
      sql
        .exec<{ game_id: string | null }>(
          "SELECT game_id FROM ca_alerts WHERE kind = 'suspension' AND json_extract(detail, '$.key') = 'warn:w1'",
        )
        .toArray(),
    );
    expect(rows).toEqual([{ game_id: gameId }]);
  });

  it("lists the open warning for a Captain and refuses a player and another team's Captain", async () => {
    const gameId = await setup();
    await warn(gameId);
    const shown = (await snapshot(skater, gameId)) as unknown as {
      reviews: { id: string; name: string; minimum: number }[];
    };
    expect(shown.reviews).toEqual([
      expect.objectContaining({ id: "w1", name: "Member", minimum: 2 }),
    ]);
    const first = await refused(review(member, "keep"));
    expect(first.code).toBe("not-captain");
    expect(await refused(review(rival, "keep"))).toEqual(first);
    expect(await refused(review(sharpener, "apply"))).toEqual(first);
    expect(
      await refused(
        op(skater, {
          action: "susp-review",
          reviewId: "nope",
          decision: "keep",
        }),
      ),
    ).toEqual(first);
  });

  it("Dismiss ends the alert once, a repeat delivery and a stale press change nothing", async () => {
    const gameId = await setup();
    await warn(gameId);
    await detect();
    expect(await alertOpen()).toBe(true);
    const opId = crypto.randomUUID();
    const done = await saved(review(skater, "keep", opId));
    expect(done.current).toMatchObject({ reviewId: "w1", decision: "keep" });
    expect(await saved(review(skater, "keep", opId))).toEqual(done);
    expect(await alertOpen()).toBe(false);
    const stale = await refused(review(alt, "apply"));
    expect(stale).toMatchObject({
      code: "bad-input",
      error: "Already decided",
    });
    expect(
      ((await snapshot(skater, gameId)) as unknown as { reviews: unknown[] })
        .reviews,
    ).toEqual([]);
  });

  it("asks for what Discord asks: no date or reason is assumed", async () => {
    const gameId = await setup();
    await warn(gameId);
    const bare = (decision: string) =>
      op(skater, { action: "susp-review", reviewId: "w1", decision });
    const keep = (reviewId: string, version: number) => ({
      action: "susp-review",
      reviewId,
      decision: "keep",
      version,
    });
    expect((await refused(bare("apply"))).field).toBe("date");
    expect((await refused(op(skater, keep("w1", 0)))).field).toBe("target");
    const shown = (await snapshot(skater, gameId)) as unknown as {
      reviewDates: string[];
    };
    expect(shown.reviewDates).toHaveLength(15);
  });

  it("refuses a dismissal of a warning that changed since it was shown", async () => {
    const gameId = await setup();
    await warn(gameId);
    const shown = async () =>
      (
        (await snapshot(skater, gameId)) as unknown as {
          reviews: { version: number }[];
        }
      ).reviews;
    expect(await shown()).toEqual([expect.objectContaining({ version: 0 })]);
    await inServer((sql) =>
      sql.exec("UPDATE discipline_events SET version = 1 WHERE id = 'w1'"),
    );
    for (const version of [undefined, 0])
      expect(
        await refused(
          op(skater, {
            action: "susp-review",
            reviewId: "w1",
            decision: "keep",
            target: "other",
            version,
          }),
        ),
      ).toMatchObject({
        error: "This warning changed. Reload and try again.",
      });
    expect(await shown()).toHaveLength(1);
  });

  it("a decision made in Discord removes the need from Game Day", async () => {
    const gameId = await setup();
    await warn(gameId);
    await detect();
    // The Discord Dismiss button calls the shared function.
    await inServer((sql, core) =>
      decideWarning(
        core,
        {
          sql,
          who: {
            access: { manager: false },
            rank: () => "captain",
            actorId: skater.id,
          },
          personId: "cap",
          now: Math.floor(Date.now() / 1000),
          zone: "America/Los_Angeles",
        },
        warningById(core, "w1") as Warning,
        { decision: "keep", reason: "other", version: 0 },
      ),
    );
    expect(await alertOpen()).toBe(false);
    const shown = (await snapshot(skater, gameId)) as unknown as {
      reviews: unknown[];
    };
    expect(shown.reviews).toEqual([]);
    expect((await refused(review(skater, "keep"))).error).toBe(
      "Already decided",
    );
  });

  it("Add suspension creates the suspension and ends the alert", async () => {
    const gameId = await setup();
    await warn(gameId);
    await detect();
    await saved(review(skater, "apply"));
    expect(await alertOpen()).toBe(false);
    const rows = await inServer((sql) =>
      sql
        .exec<{ games: number; state: string }>(
          "SELECT games, state FROM suspensions WHERE person_id = 'mem'",
        )
        .toArray(),
    );
    expect(rows).toEqual([{ games: 2, state: "active" }]);
    expect((await refused(review(skater, "keep"))).error).toBe(
      "Already decided",
    );
  });
});

describe("approvals in Game Day", () => {
  /** Mem is linked to a league player who is not on the team's roster; someone else is. */
  const offRoster = () =>
    inServer((sql) => {
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', '9941', '2143', '11260', 'test', 0)",
      );
      sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, first_seen, last_seen) VALUES ('khl', '9941', '2143', '11260', '900001', 0, 0)",
      );
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('mem', 'khl', '9941', '900002', 'test', 0)",
      );
    });
  const approve = (
    who: Who,
    gameId: string,
    extra: Record<string, unknown> = {},
    opId?: string,
  ) =>
    op(
      who,
      {
        action: "approval-set",
        gameId,
        personId: "mem",
        note: "Spare",
        ...extra,
      },
      opId,
    );
  const kinds = (gameId: string) =>
    inServer((sql) => eligibility(sql, gameId, "mem").map((i) => i.kind));
  type Approvals = {
    approvals: {
      personId: string;
      scope: string;
      note: string;
      by: string;
      at: number;
    }[];
  };

  it("refuses a player and another team's Captain", async () => {
    const gameId = await setup();
    await offRoster();
    const first = await refused(approve(member, gameId));
    expect(first.code).toBe("not-captain");
    expect(await refused(approve(rival, gameId))).toEqual(first);
    expect(await refused(approve(sharpener, gameId))).toEqual(first);
    expect(
      await refused(
        op(member, { action: "approval-clear", gameId, personId: "mem" }),
      ),
    ).toEqual(first);
    expect(await kinds(gameId)).toEqual(["not-on-roster"]);
  });

  it("a Captain approves; the issue, the audit and the snapshot say who and when", async () => {
    const gameId = await setup();
    await offRoster();
    expect(await kinds(gameId)).toEqual(["not-on-roster"]);
    const done = await saved(approve(skater, gameId));
    expect(done.changed).toBe(true);
    expect(await kinds(gameId)).toEqual(["approved"]);
    const shown = (await snapshot(alt, gameId)) as unknown as Approvals;
    expect(shown.approvals).toEqual([
      expect.objectContaining({
        personId: "mem",
        scope: "game",
        note: "Spare",
        by: "Skater",
      }),
    ]);
    expect(shown.approvals[0]?.at).toBeGreaterThan(0);
    expect(
      await inServer(
        (sql) =>
          sql
            .exec(
              "SELECT 1 FROM team_audit WHERE subject LIKE 'approval-set:%'",
            )
            .toArray().length,
      ),
    ).toBe(1);
  });

  it("an Alternate may approve and a manager acts for the team", async () => {
    const gameId = await setup();
    await offRoster();
    expect((await saved(approve(alt, gameId))).changed).toBe(true);
    expect(
      (await saved(approve(manager, gameId, { note: "Better" }))).changed,
    ).toBe(true);
    expect(
      ((await snapshot(skater, gameId)) as unknown as Approvals).approvals[0]
        ?.note,
    ).toBe("Better");
  });

  it("a repeat delivery and a stale press change nothing", async () => {
    const gameId = await setup();
    await offRoster();
    const opId = crypto.randomUUID();
    const done = await saved(approve(skater, gameId, {}, opId));
    expect(await saved(approve(skater, gameId, {}, opId))).toEqual(done);
    // Pressing again with the same note, and clearing what is not there, are no-ops.
    expect((await saved(approve(alt, gameId))).changed).toBe(false);
    expect(
      (
        await saved(
          op(skater, { action: "approval-clear", gameId, personId: "mem" }),
        )
      ).changed,
    ).toBe(true);
    expect(
      (
        await saved(
          op(alt, { action: "approval-clear", gameId, personId: "mem" }),
        )
      ).changed,
    ).toBe(false);
    expect(await kinds(gameId)).toEqual(["not-on-roster"]);
    expect(
      await inServer(
        (sql) =>
          sql
            .exec("SELECT 1 FROM team_audit WHERE subject LIKE 'approval-%'")
            .toArray().length,
      ),
    ).toBe(2);
  });

  it("refuses a note that is too long as input, not as a crash", async () => {
    const gameId = await setup();
    await offRoster();
    const long = await refused(
      approve(skater, gameId, { note: "x".repeat(61) }),
    );
    expect(long).toMatchObject({ code: "bad-input", field: "note" });
  });
});

describe("forfeit and discipline counts in the Game Day snapshot", () => {
  type Counts = {
    forfeit: {
      games: number | null;
      repeat: { ordinal: number; effect: string; games: number | null } | null;
    } | null;
    people: {
      id: string;
      discipline: {
        threePenalty: number;
        majors: number;
        months: number;
      } | null;
    }[];
  };
  const bind = (gameId: string) =>
    inServer((sql, core) => {
      seedRules(core.storage);
      chooseBook(sql, "t1");
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, name, state, started_at, started_by, discovered_at) VALUES ('khl', '9941', '2143', 'Fall 2030', 'imported', 1, 'm', 1)",
      );
      sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '9941', season_ref = '2143' WHERE id = ?",
        gameId,
      );
      const day = new Date().toISOString().slice(0, 10);
      sql.exec(
        "INSERT INTO discipline_events (id, person_id, team_id, game_id, kind, local_date, ordinal, basis) VALUES ('d1', 'mem', 't1', ?, 'three-penalty', ?, 1, '{}')",
        gameId,
        day,
      );
    });

  it("a Captain reads the rulebook's forfeit steps and a player's record", async () => {
    const gameId = await setup();
    await bind(gameId);
    const shown = (await snapshot(skater, gameId)) as unknown as Counts;
    expect(shown.forfeit).toEqual({
      effect: "forfeit",
      games: 2,
      repeat: null,
    });
    expect(shown.people.find((p) => p.id === "mem")?.discipline).toMatchObject({
      threePenalty: 1,
      majors: 0,
      months: 12,
    });
    await inServer((sql) =>
      sql.exec(
        `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time,
           kind, status, goals_for, goals_against, source, created_at, updated_at)
         VALUES ('gf', 't1', 'khl', '9941', '2143', 'rf', 1, 2, 'America/Los_Angeles', '2030-01-05', '19:00', 'game', 'forfeit', 0, 1, 'league', 1, 1)`,
      ),
    );
    expect(
      ((await snapshot(skater, gameId)) as unknown as Counts).forfeit,
    ).toEqual({
      effect: "forfeit",
      games: 2,
      repeat: { ordinal: 2, effect: "playoff-ban", games: 10 },
    });
  });

  it("refuses a player, another team's Captain and a Sharpener with no snapshot", async () => {
    const gameId = await setup();
    for (const who of [member, rival, sharpener]) {
      const read = await workshop().gamedayGame(who, gameId, null);
      expect(read).toMatchObject({ code: "not-captain", game: null });
    }
  });
});

describe("a changed time, rink or locker room, asked of Captains", () => {
  const SEEN = 500;
  const ask = (
    gameId: string,
    over: Record<string, unknown> = {},
    id = "q1",
    field = "rink",
    source = "rink",
  ) =>
    inServer((sql) =>
      sql.exec(
        `INSERT OR REPLACE INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at)
         VALUES (?, ?, 't1', 'edited', ?, ?, ?, 1, 1)`,
        id,
        gameId,
        source === "rink" ? `game:${gameId}:rink` : `game:${gameId}`,
        field,
        JSON.stringify({
          source,
          value: "North",
          league: "North",
          yours: "Rink 2",
          key: "North",
          seenAt: SEEN,
          ...over,
        }),
      ),
    );
  const coreOf = (run: (core: Core) => unknown) =>
    runInDurableObject(workshop(), async (_, state) =>
      run({
        storage: state.storage,
        env,
        league: { guildId },
      } as unknown as Core),
    );
  const synced = () =>
    coreOf((core) => syncScheduleAlerts(core, Math.floor(Date.now() / 1000)));
  const alertRows = () =>
    inServer((sql) =>
      sql
        .exec<{ id: string; resolved_at: number | null; detail: string }>(
          "SELECT id, resolved_at, detail FROM ca_alerts WHERE kind = 'schedule-change' ORDER BY created_at, id",
        )
        .toArray(),
    );
  const render = (dm = false) =>
    coreOf((core) =>
      core.storage.sql
        .exec<AlertRow>(
          "SELECT * FROM ca_alerts WHERE kind = 'schedule-change' ORDER BY created_at, id",
        )
        .toArray()
        .map((row) => alertMessage(core, row, dm)),
    ) as Promise<object[]>;
  const press = (
    who: Who,
    ref: string,
    action: string,
    arg: string | undefined,
    id = crypto.randomUUID(),
  ) =>
    coreOf((core) =>
      scheduleAlert({
        core,
        i: interaction({ id }),
        actor: who,
        access: { manager: who === manager } as never,
        dm: false,
        target: { scope: "alert", subject: ref, action, arg },
      } as TeamContext),
    ) as Promise<object>;
  const rinkNow = (gameId: string) => rinkOf(gameId);
  const refOf = async () => alertRef((await alertRows())[0]?.id ?? "");
  const clean = async () =>
    (await render()).flatMap((message) => messageViolations(message));

  it("raises one alert per question with the facts in words and two answers, and ends it with who answered", async () => {
    const gameId = await setup();
    await ask(gameId);
    await synced();
    await synced();
    expect(await alertRows()).toHaveLength(1);
    const open = JSON.stringify(await render());
    expect(open).toContain("Game has Rink 2");
    expect(open).toContain("Rink schedule says North");
    expect(open).toContain("Use rink schedule");
    expect(open).toContain("Keep ours");
    expect(open).not.toContain("dashboard");
    expect(await clean()).toEqual([]);
    // The source changes its value again: the same alert, edited in place, with the new marker on its buttons.
    await ask(gameId, {
      value: "South",
      league: "South",
      key: "South",
      seenAt: SEEN + 1,
    });
    await synced();
    expect(await alertRows()).toHaveLength(1);
    expect(JSON.stringify(await render())).toContain(`sched-use:${SEEN + 1}`);
    expect(JSON.stringify(await render())).toContain(
      "Rink schedule says South",
    );
    expect(await clean()).toEqual([]);
    // A Captain answers in Game Day: the alert says who and which way.
    await saved(
      op(skater, {
        action: "league-decide",
        gameId,
        id: "q1",
        decision: "apply",
        seenAt: SEEN + 1,
      }),
    );
    expect(await rinkNow(gameId)).toBe("South");
    expect((await alertRows())[0]?.resolved_at).not.toBeNull();
    const done = JSON.stringify(await render());
    expect(done).toContain("Skater used the rink schedule: South");
    expect(await clean()).toEqual([]);
    expect((await snapshot(skater, gameId)).leagueChanges).toEqual([]);
  });

  it("refuses an answer to a question of a game a merge absorbed, and changes nothing", async () => {
    const gameId = await setup();
    await ask("gone");
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO gameday_ops (id, result, created_at) VALUES ('redirect:gone', ?, 0)",
        JSON.stringify({ to: gameId }),
      ),
    );
    const refusal = await refused(
      op(skater, {
        action: "league-decide",
        gameId,
        id: "q1",
        decision: "apply",
        seenAt: SEEN,
      }),
    );
    expect(refusal.error).toBe("That game changed. Look again.");
    expect(await rinkNow(gameId)).toBe("Rink 2");
  });

  it("states the closed outcomes: kept, applied on its own, expired", async () => {
    const gameId = await setup();
    for (const [outcome, decided, by, words] of [
      ["keep", "keep", userId, "kept Rink 2"],
      ["apply", "apply", "Sharpen", "Nobody answered"],
      ["closed", "closed", "Sharpen", "that time passed"],
    ] as const) {
      await ask(gameId, {}, `q-${outcome}`);
      await synced();
      await inServer((sql) =>
        sql.exec(
          "UPDATE league_review SET decision = ?, decided_by = ?, decided_at = 9 WHERE id = ?",
          decided,
          by,
          `q-${outcome}`,
        ),
      );
      await synced();
      expect(JSON.stringify(await render())).toContain(words);
      expect(await clean()).toEqual([]);
      await inServer((sql) => sql.exec("DELETE FROM ca_alerts"));
    }
  });

  it("offers only Keep ours once the source time has passed, in Discord and in Game Day", async () => {
    const gameId = await setup();
    await ask(
      gameId,
      { league: "Mon 8:00 pm", yours: "Mon 9:00 pm", key: "5" },
      "q1",
      "time",
      "league",
    );
    await synced();
    const text = JSON.stringify(await render());
    expect(text).toContain("That time has passed");
    expect(text).not.toContain("Use league");
    expect(text).toContain("Keep ours");
    expect(await clean()).toEqual([]);
    const [change] = (await snapshot(skater, gameId)).leagueChanges;
    expect(change?.choices.map((choice) => choice.label)).toEqual([
      "Keep ours",
    ]);
    const stale = await refused(
      op(skater, {
        action: "league-decide",
        gameId,
        id: "q1",
        decision: "apply",
        seenAt: SEEN,
      }),
    );
    expect(stale.error).toContain("passed");
    expect(await decision("q1")).toBeNull();
  });

  it("refuses a player and another team's Captain in both places, and a stale marker", async () => {
    const gameId = await setup();
    await ask(gameId);
    await synced();
    const ref = await refOf();
    for (const who of [member, rival]) {
      expect(
        JSON.stringify(await press(who, ref, "sched-keep", String(SEEN))),
      ).toContain("Captains and Alternates only");
      expect(
        (
          await refused(
            op(who, {
              action: "league-decide",
              gameId,
              id: "q1",
              decision: "keep",
              seenAt: SEEN,
            }),
          )
        ).code,
      ).toBe("not-captain");
    }
    expect(await decision("q1")).toBeNull();
    const old = await refused(
      op(skater, {
        action: "league-decide",
        gameId,
        id: "q1",
        decision: "keep",
        seenAt: SEEN - 1,
      }),
    );
    expect(old.error).toContain("changed");
    // A stale press in Discord answers nothing and shows the question as it stands.
    const shown = JSON.stringify(
      await press(skater, ref, "sched-keep", String(SEEN - 1)),
    );
    expect(shown).toContain("sched-keep");
    expect(await decision("q1")).toBeNull();
  });

  it("answers once for a redelivered press and for two Captains at once, and Game Day follows Discord", async () => {
    const gameId = await setup();
    await ask(gameId);
    await synced();
    const ref = await refOf();
    const before = (await snapshot(skater, gameId)).revision;
    const first = await press(skater, ref, "sched-use", String(SEEN), "i-1");
    const again = await press(skater, ref, "sched-use", String(SEEN), "i-1");
    expect(again).toEqual(first);
    expect(await rinkNow(gameId)).toBe("North");
    // A second Captain pressing the other answer afterwards sees who decided and changes nothing.
    const second = JSON.stringify(
      await press(alt, ref, "sched-keep", String(SEEN)),
    );
    expect(second).toContain("Skater used the rink schedule: North");
    expect(await decision("q1")).toBe("apply");
    const snap = await snapshot(alt, gameId);
    expect(snap.leagueChanges).toEqual([]);
    expect(snap.revision).toBeGreaterThan(before);
    expect((await alertRows())[0]?.resolved_at).not.toBeNull();
  });

  it("rebuilds the alert table once: columns, kinds, both triggers and rows stay", async () => {
    const gameId = await setup();
    const migration = TEAM_SCHEMA_MIGRATIONS.find(
      (m) => m.name === "team-0042-schedule-change-alert",
    );
    expect(migration).toBeDefined();
    const shape = (sql: SqlStorage) => ({
      table: sql
        .exec<{ sql: string }>(
          "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ca_alerts'",
        )
        .one().sql,
      columns: sql
        .exec<{ name: string }>("PRAGMA table_info(ca_alerts)")
        .toArray()
        .map((c) => c.name),
      triggers: sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'ca_alerts' ORDER BY name",
        )
        .toArray()
        .map((t) => t.name),
    });
    const before = await inServer((sql) => {
      const now = shape(sql);
      sql.exec("DROP TABLE ca_alerts");
      sql.exec(now.table.replace(/,\s*'schedule-change'/, ""));
      const kind = /kind[^(]*\(\s*'([a-z-]+)'/.exec(
        now.table.replace(/,\s*'schedule-change'/, ""),
      )?.[1];
      sql.exec(
        "INSERT INTO ca_alerts (id, team_id, game_id, kind, detail, mention, created_at) VALUES ('old', 't1', ?, ?, '{}', 1, 7)",
        gameId,
        kind,
      );
      return now;
    });
    const revision = (await snapshot(skater, gameId)).revision;
    const after = await inServer((sql) => {
      migration?.run(sql);
      return shape(sql);
    });
    expect(after.columns).toEqual(before.columns);
    expect(after.triggers).toEqual(before.triggers);
    expect(after.triggers).toHaveLength(2);
    expect(after.table).toContain("'schedule-change'");
    const rows = await inServer((sql) =>
      sql
        .exec<{ id: string; mention: number; created_at: number }>(
          "SELECT id, mention, created_at FROM ca_alerts",
        )
        .toArray(),
    );
    expect(rows).toEqual([{ id: "old", mention: 1, created_at: 7 }]);
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO ca_alerts (id, team_id, game_id, kind, detail, mention, created_at) VALUES ('x', 't1', ?, 'schedule-change', '{}', 0, 8)",
        gameId,
      ),
    );
    expect((await snapshot(skater, gameId)).revision).toBeGreaterThan(revision);
    // A second run changes nothing.
    const again = await inServer((sql) => {
      migration?.run(sql);
      return shape(sql);
    });
    expect(again).toEqual(after);
    expect(
      await inServer(
        (sql) => sql.exec("SELECT id FROM ca_alerts").toArray().length,
      ),
    ).toBe(2);
  });

  it("lets a manager answer in Game Day and refuses a manager in Discord", async () => {
    const gameId = await setup();
    await ask(gameId);
    await synced();
    const ref = await refOf();
    expect(
      JSON.stringify(await press(manager, ref, "sched-keep", String(SEEN))),
    ).toContain("Captains and Alternates only");
    expect(await decision("q1")).toBeNull();
    await saved(
      op(manager, {
        action: "league-decide",
        gameId,
        id: "q1",
        decision: "keep",
        seenAt: SEEN,
      }),
    );
    expect(await decision("q1")).toBe("keep");
    expect((await alertRows())[0]?.resolved_at).not.toBeNull();
  });

  it("says who answered when a Captain presses after the question closed, in both places", async () => {
    const gameId = await setup();
    await ask(gameId);
    await synced();
    const ref = await refOf();
    await inServer((sql) =>
      sql.exec(
        "UPDATE league_review SET decision = 'closed', decided_by = 'Sharpen', decided_at = 9 WHERE id = 'q1'",
      ),
    );
    const shown = JSON.stringify(
      await press(skater, ref, "sched-use", String(SEEN)),
    );
    expect(shown).toContain("before anyone answered");
    expect(shown).not.toContain("sched-use");
    expect(await rinkNow(gameId)).toBe("Rink 2");
    const again = await refused(
      op(skater, {
        action: "league-decide",
        gameId,
        id: "q1",
        decision: "apply",
        seenAt: SEEN,
      }),
    );
    expect(again.error).toContain("Already decided");
  });

  it("ends the alert when its link is removed or its game is archived or called off, and never reopens an answered one", async () => {
    const gameId = await setup();
    await ask(gameId);
    await synced();
    await inServer((sql) =>
      sql.exec("DELETE FROM league_review WHERE id = 'q1'"),
    );
    await synced();
    expect((await alertRows())[0]?.resolved_at).not.toBeNull();
    await inServer((sql) => sql.exec("DELETE FROM ca_alerts"));
    for (const change of ["archived_at = 5", "status = 'cancelled'"]) {
      await ask(gameId);
      await synced();
      expect((await alertRows())[0]?.resolved_at).toBeNull();
      await inServer((sql) =>
        sql.exec(`UPDATE games SET ${change} WHERE id = ?`, gameId),
      );
      await synced();
      expect((await alertRows())[0]?.resolved_at).not.toBeNull();
      expect(JSON.stringify(await render())).toContain(
        "nothing is left to decide",
      );
      await inServer((sql) => {
        sql.exec(
          "UPDATE games SET archived_at = NULL, status = 'scheduled' WHERE id = ?",
          gameId,
        );
        sql.exec("DELETE FROM ca_alerts");
      });
    }
    // An answered question stays ended on later ticks.
    await ask(gameId);
    await synced();
    await saved(
      op(skater, {
        action: "league-decide",
        gameId,
        id: "q1",
        decision: "keep",
        seenAt: SEEN,
      }),
    );
    await synced();
    await synced();
    expect((await alertRows())[0]?.resolved_at).not.toBeNull();
    expect(await alertRows()).toHaveLength(1);
  });

  it("states the same facts in a direct message, with no answers", async () => {
    const gameId = await setup();
    await ask(gameId);
    await synced();
    const dm = JSON.stringify(await render(true));
    expect(dm).toContain("Game has Rink 2");
    expect(dm).toContain("Rink schedule says North");
    expect(dm).not.toContain("sched-use");
    expect(dm).not.toContain("sched-keep");
  });

  it("answers a press when the source rewrote the same value after the message was posted", async () => {
    const gameId = await setup();
    await ask(gameId);
    await synced();
    const ref = await refOf();
    await ask(gameId, { seenAt: SEEN + 5 });
    const shown = JSON.stringify(
      await press(skater, ref, "sched-use", String(SEEN)),
    );
    expect(await decision("q1")).toBe("apply");
    expect(shown).toContain("used the rink schedule");
  });
});
