import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { PlayerMe } from "../src/player/views";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import { development, startingSkills } from "../src/team/coaching/development";
import { clipLocation, saveEvidence } from "../src/team/coaching/evidence";
import { currentFocus, gameFocus } from "../src/team/coaching/focus-cues";
import type { Opportunity } from "../src/team/coaching/learning-types";
import { applyPractice } from "../src/team/coaching/practice";
import type { PracticeChange } from "../src/team/coaching/practice-api";
import {
  positionView,
  trainingPosition,
} from "../src/team/coaching/practice-reads";
import { validReplayManifest } from "../src/team/coaching/replay-format";
import { validHighlights } from "../src/team/coaching/replay-highlights";
import { replayLocation } from "../src/team/coaching/replays";
import { coachingPanel } from "../src/team/coaching/service";
import type { StudyLessons } from "../src/team/coaching/study-index";
import { digest } from "../src/team/coaching/study-library";
import type { Metric } from "../src/team/coaching/topics";
import type { ReviewedClip } from "../src/team/coaching/video-api";
import {
  type CoachingActor,
  type HoneData,
  honeView,
  opponentFor,
} from "../src/team/coaching/view";
import { runGameMerged } from "../src/team/league/game-merged";
import { teamModule } from "../src/team/module";
import { saveTeamKind } from "../src/team/positions";
import { setOverride } from "../src/team/ranks";
import { modelVersion } from "../src/team/smartmatch/store";
import { exerciseIds } from "../src/training/away/catalog";
import { planKey, routine } from "../src/training/away/session";
import { guildId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const now = Date.UTC(2030, 0, 15, 20) / 1000;
const day = 86400;
const actor = (userId: string, staff = false) =>
  ({
    guildId,
    userId,
    staff,
    teamId: "t",
    personId: `t-${userId}`,
    admin: false,
    review: false,
    now,
  }) satisfies CoachingActor;
const player = actor("a");
const captain = actor("b", true);
const alternate = actor("c", true);
const goalie = actor("d");
const db = <T>(f: (sql: SqlStorage, storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, ctx) => f(ctx.storage.sql, ctx.storage));
const read = (a: CoachingActor = player) => db((sql) => honeView(sql, a));
const write = (a: CoachingActor, body: Record<string, unknown>) =>
  db((_, storage) => {
    const data = coachingPanel(storage, a, body);
    if (!("practice" in data)) throw new Error("Expected the coaching view");
    return data;
  });

function card(
  data: HoneData,
  source: Opportunity["source"],
  key?: Metric,
  role?: Opportunity["role"],
) {
  const item = data.learning?.cards.find(
    (c) =>
      c.source === source &&
      (!key || c.key === key) &&
      (!role || c.role === role),
  );
  if (!item)
    throw new Error(
      `Missing ${source} lesson for ${key ?? role ?? "recording"}`,
    );
  return item;
}

function pick(data: HoneData, choice: Opportunity | null) {
  const version = data.learning?.version;
  if (!version) throw new Error("Expected a writable learning view");
  return {
    action: "focus",
    id: choice?.id ?? null,
    version,
    requestId: crypto.randomUUID(),
  };
}

function schedule(sql: SqlStorage, id = "next", days = 1) {
  seedGame(sql, "t", id, -days, {});
  sql.exec("UPDATE games SET status='scheduled' WHERE id=?", id);
}

beforeEach(async () => {
  await db((sql) => {
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    for (const a of [player, captain, alternate, goalie])
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,?,'[]')",
        a.userId,
        a.personId,
      );
    setOverride(
      sql,
      { administrator: true },
      "t",
      "t-b",
      "captain",
      "test",
      undefined,
      { captainRoleId: "", alternateRoleId: "" },
    );
    setOverride(
      sql,
      { administrator: true },
      "t",
      "t-c",
      "alternate",
      "test",
      undefined,
      { captainRoleId: "", alternateRoleId: "" },
    );
  });
});

// Synthetic reviewed decisions. Explicit per-game assignments are required
// for personal evidence, including jersey zero.
type Decision = [metric: Metric, observed: boolean | null, number?: 0 | 31];
function review(
  sql: SqlStorage,
  game: string,
  daysAgo: number,
  decisions: Decision[],
  kind: "game" | "practice" | "scrimmage" | "playoff" = "game",
  team = "t",
) {
  if (!sql.exec("SELECT 1 FROM games WHERE id=?", game).toArray().length)
    seedGame(sql, team, game, daysAgo, {});
  sql.exec("UPDATE games SET kind=?,status='final' WHERE id=?", kind, game);
  const session = kind === "practice" || kind === "scrimmage";
  const request = session
    ? { assignment: { numbers: [{ number: 0, goalie: false, color: 14 }] } }
    : {};
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
      home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
    SELECT 'job-'||id,team_id,id,id,'own',kind,'b','complete',ends_at,ends_at,starts_at,ends_at,
      team_id,json_array('name','wolves'),'Home','Wolves','home',?,'{}',1 FROM games WHERE id=?`,
    JSON.stringify(request),
    game,
  );
  const job = `job-${game}`;
  sql.exec(
    "INSERT INTO hone_numbers(job,number,person_id,goalie,color) VALUES(?,0,'t-a',0,?)",
    job,
    session ? 14 : 0,
  );
  if (!session && decisions.some(([, , number]) => number === 31))
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?,31,'t-d',1)",
      job,
    );
  const clips = decisions.map(([metric, observed, number], i): ReviewedClip => {
    const start = 10 * i;
    return {
      id: `clip-${i}`,
      start,
      end: start + 9,
      at: start + 4,
      score: 90,
      angle: number === 31 ? "goalie" : "rink",
      reads: [
        {
          metric,
          observed,
          side: metric.startsWith("scout") ? "away" : "home",
          at: start + 3.125,
          confidence: 0.98,
          sideConfidence: 0.95,
          number,
          numberConfidence: 0.99,
          sweater: session ? 14 : undefined,
        },
      ],
    };
  });
  saveEvidence(
    sql,
    {
      job,
      side: "home",
      seconds: 3600,
      maxClips: clips.length,
      skatersOnly: kind === "scrimmage",
      practice: kind === "practice",
    },
    {
      coverage: {
        complete: false,
        mode: "clips",
        seconds: 3600,
        sampledFrames: 18000,
        intervals: [{ start: 0, end: 3600 }],
      },
      clips,
      reviewed: clips.length,
      usage: emptyUsage(),
    },
    now - daysAgo * day + 3600,
  );
}

const ranking = () =>
  db((sql) => ({
    version: modelVersion(sql, "t", "next", "ranking"),
    roster: sql.exec("SELECT * FROM rosters WHERE game_id='next'").one(),
  }));

describe("Private learning in the Workshop", () => {
  it("keeps the chosen decision, precise counterexample and practice priority private across duplicate delivery and eviction", async () => {
    await db((sql) => {
      schedule(sql);
      review(sql, "first", 2, [
        ["touch", true, 0],
        ["touch", false, 0],
        ["touch", null, 0],
        ["press2", false],
      ]);
    });
    const before = await read();
    const touch = card(before, "personal", "touch");
    expect(touch.lesson.ice).toEqual({
      i: 2,
      count: 2,
      net: false,
      detail: "2s",
    });
    expect(touch.samples).toMatchObject([
      {
        game: "first",
        startsAt: now - 2 * day,
        count: { hits: 1, seen: 2, unclear: 1 },
        jump: { kind: "clip", subject: "personal", key: "touch", at: 13.125 },
        other: { kind: "clip", subject: "personal", key: "touch", at: 3.125 },
      },
    ]);
    const snapshot = await ranking();
    const request = pick(before, touch);
    await Promise.all([write(player, request), write(player, request)]);
    await evictDurableObject(workshop());
    const after = await write(player, request);
    expect(after.learning?.personal).toEqual({
      id: touch.id,
      since: now,
      baseline: touch.samples[0],
      practice: { ice: 0, away: 0 },
    });
    expect(after.practice.priorities[0]).toBe(2);
    expect(after.learning?.version).not.toBe(request.version);
    expect(await ranking()).toEqual(snapshot);
    expect(
      await db((sql) =>
        sql.exec("SELECT owner,revision FROM hone_focus").toArray(),
      ),
    ).toEqual([{ owner: "a", revision: 1 }]);
    expect(
      await db((sql) =>
        sql.exec("SELECT * FROM team_audit WHERE subject='film'").toArray(),
      ),
    ).toEqual([]);
    for (const peer of [goalie, captain, alternate]) {
      const guide = (await read(peer)).learning;
      expect(guide?.cards.map((c) => c.key)).toEqual(["press2"]);
      expect(guide?.personal).toBeUndefined();
      expect(JSON.stringify(guide)).not.toContain(touch.id);
    }
    await expect(write(player, pick(before, null))).rejects.toThrow(/changed/);
    const cleared = await write(player, pick(after, null));
    expect(cleared.learning?.personal).toBeUndefined();
    expect((await write(player, request)).learning?.personal).toBeUndefined();
  });

  it("keeps the original game as baseline and compares only a later, known decision of the same kind", async () => {
    await db((sql) => review(sql, "first", 4, [["press2", false, 0]]));
    const data = await read();
    const original = card(data, "personal", "press2");
    await write(player, pick(data, original));
    const later = { ...player, now: now + 7 * day };
    await db((sql) => {
      review(sql, "late-import", 1, [["press2", true, 0]]);
      review(sql, "another-decision", -1, [["support", true, 0]]);
      review(sql, "unknown", -2, [["press2", null, 0]]);
      review(sql, "team-only", -3, [["press2", true]]);
      review(sql, "practice", -4, [["press2", true, 0]], "practice");
      review(sql, "scrimmage", -5, [["press2", false, 0]], "scrimmage");
    });
    const interim = await read(later);
    expect(interim.learning?.personal?.baseline).toEqual(original.samples[0]);
    expect(interim.learning?.personal?.latest).toBeUndefined();
    expect(card(interim, "personal", "support").lesson.ice).toEqual(
      original.lesson.ice,
    );
    const contexts =
      interim.learning?.cards.filter(
        (c) => c.key === "press2" && c.source === "personal",
      ) ?? [];
    expect(new Set(contexts.map((c) => c.id)).size).toBe(3);
    expect(
      contexts.find((c) => c.id === original.id)?.samples.map((s) => s.game),
    ).toEqual(["late-import", "first"]);
    await db((sql) =>
      review(
        sql,
        "second",
        -6,
        [
          ["press2", true, 0],
          ["press2", null, 0],
        ],
        "playoff",
      ),
    );
    const focus = (await read(later)).learning?.personal;
    expect(focus?.baseline).toEqual(original.samples[0]);
    expect(focus?.latest).toMatchObject({
      game: "second",
      startsAt: now + 6 * day,
      count: { hits: 1, seen: 1, unclear: 1 },
    });
    await expect(write(later, pick(interim, null))).rejects.toThrow(/changed/);
  });

  it("keeps the exact competitive baseline behind ten newer scrimmages only while authorized", async () => {
    const decisions: Decision[] = [
      ["touch", true, 0],
      ["touch", false, 0],
      ["touch", null, 0],
    ];
    await db((sql) => review(sql, "league", 14, decisions));
    const before = await read();
    const original = card(before, "personal", "touch");
    const request = pick(before, original);
    const chosen = await write(player, request);
    const baseline = chosen.learning?.personal?.baseline;
    expect.assert(baseline?.jump && baseline.other);
    const counts = {
      game: "league",
      startsAt: now - 14 * day,
      title: baseline.title,
      count: { hits: 1, seen: 2, unclear: 1 },
    };
    await db((sql) => {
      for (let i = 1; i <= 10; i++)
        review(sql, `session-${i}`, i, [["touch", true, 0]], "scrimmage");
    });
    await evictDurableObject(workshop());
    const restored = await write(player, request);
    expect(restored.evidence?.personal[0]?.games.map((g) => g.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => `session-${i + 1}`),
    );
    expect(restored.learning?.personal).toEqual({
      id: original.id,
      since: now,
      baseline: counts,
      practice: { ice: 0, away: 0 },
    });
    expect(
      restored.learning?.cards.find((c) => c.id === original.id)?.samples,
    ).toEqual([counts]);
    expect((await read(captain)).learning?.personal).toBeUndefined();
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
    });
    expect((await write(player, request)).learning).toBeUndefined();
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1 WHERE team_id='t'");
    });
    expect((await read()).learning?.personal?.baseline).toEqual(counts);
    // The saved choice cannot expand the underlying 180-day evidence window.
    const cutoff = counts.startsAt + 180 * day;
    expect(
      (await read({ ...player, now: cutoff })).learning?.personal?.baseline,
    ).toEqual(counts);
    expect(
      (await read({ ...player, now: cutoff + 1 })).learning?.personal,
    ).toBeUndefined();
    await db((sql) => {
      review(sql, "other", 0.5, decisions);
      sql.exec(
        "UPDATE hone_jobs SET active=0,state='withdrawn' WHERE game_id='league'",
      );
    });
    const withdrawn = await write(player, request);
    expect(withdrawn.learning?.personal).toBeUndefined();
    expect(
      withdrawn.learning?.cards
        .find((c) => c.id === original.id)
        ?.samples.map((s) => s.game),
    ).toEqual(["other"]);
  });

  it("retains an older practice focus separately when another context becomes the most recent", async () => {
    await db((sql) =>
      review(sql, "drill", 5, [["touch", false, 0]], "practice"),
    );
    const data = await read();
    const old = card(data, "personal", "touch");
    await write(player, pick(data, old));
    await db((sql) => {
      review(sql, "scrim", -1, [["touch", true, 0]], "scrimmage");
      review(sql, "game", -2, [["touch", true, 0]]);
    });
    const later = { ...player, now: now + 4 * day };
    expect((await read(later)).learning?.personal).toEqual({
      id: old.id,
      since: now,
      baseline: old.samples[0],
      practice: { ice: 0, away: 0 },
    });
    await db((sql) =>
      review(sql, "repeat", -3, [["touch", true, 0]], "practice"),
    );
    expect((await read(later)).learning?.personal?.latest).toMatchObject({
      game: "repeat",
      session: "practice",
    });
    expect((await read(captain)).learning).toBeUndefined();
  });
});

describe("Practice against a focus", () => {
  it("counts only completed matching workouts and exact on-ice setups after the choice, preserving the original plan", async () => {
    await db((sql) => {
      schedule(sql);
      review(sql, "first", 4, [["finish", false, 0]]);
    });
    const snapshot = await ranking();
    const data = await read();
    const shot = card(data, "personal", "finish");
    expect(shot.lesson.ice).toEqual({
      i: 6,
      count: 2,
      net: false,
      detail: "2s",
    });
    expect(exerciseIds[shot.lesson.away]).toBe("split-squat");
    const custom = planKey(["squat", "split-squat"]);
    if (!custom) throw new Error("Missing workout");
    const exact = {
      op: "complete" as const,
      drills: [6],
      people: 2,
      goalie: false,
    };
    const train = (at: number, changes: PracticeChange[]) =>
      db((sql) => {
        const a = { ...player, now: at, priorities: [] };
        let revision = honeView(sql, a).practice.revision;
        for (const change of changes) {
          applyPractice(sql, a, revision++, change);
        }
        return honeView(sql, a);
      });
    function workout(key: string): PracticeChange[] {
      const plan = routine(key);
      if (!plan) throw new Error("Missing workout");
      return [
        { op: "strength", move: "start", key },
        ...plan.sets.map(
          (): PracticeChange => ({ op: "strength", move: "set", key }),
        ),
      ];
    }
    const planned = await train(now - 1, [
      {
        op: "edit",
        setup: {
          people: 2,
          goalie: false,
          small: false,
          basics: false,
          minutes: 30,
        },
        participants: [],
        drills: [2],
      },
      exact,
      ...workout("split-squat"),
    ]);
    const chosen = await write(player, pick(planned, shot));
    expect(chosen.practice.plan).toEqual(planned.practice.plan);
    const same = await train(now, [exact, ...workout(custom)]);
    expect(same.learning?.personal?.practice).toEqual({ ice: 0, away: 0 });
    const progress = await train(now + 1, [
      { ...exact, people: 1 },
      { ...exact, goalie: true },
      { ...exact, drills: [2] },
      ...workout("squat"),
      { op: "strength", move: "start", key: custom },
      { op: "strength", move: "set", key: custom },
    ]);
    expect(progress.learning?.personal?.practice).toEqual({ ice: 0, away: 0 });
    const finished = await train(now + 2, [
      { ...exact, drills: [2, 6] },
      ...workout(custom).slice(2),
    ]);
    expect(finished.learning?.personal?.practice).toEqual({ ice: 1, away: 1 });
    expect(finished.practice.plan).toEqual(planned.practice.plan);
    const ice = finished.practice.log[0];
    const away = finished.practice.strength?.log[0];
    if (!ice || !away) throw new Error("Missing training log");
    expect([ice.at, away.at]).toEqual([now + 2, now + 2]);
    const forgotten = await train(now + 3, [
      { op: "forget", id: ice.id },
      { op: "strength", move: "forget", key: away.id },
    ]);
    expect(forgotten.learning?.personal?.practice).toEqual({ ice: 0, away: 0 });
    expect(await ranking()).toEqual(snapshot);
  });
});

describe("Two-position players", () => {
  it("keeps Stride settings in sync with each personal practice view and leaves the roster alone", async () => {
    const user = { id: "a", name: "Skater", roles: [], permissions: "0" };
    const me = async (id = user.id) =>
      (await workshop().player({ ...user, id }, "me")) as PlayerMe;
    const settings = async (id?: string) =>
      (await me(id)).teams.map((team) => [team.id, team.coachingView]);
    await workshop().bootstrap(guildId);
    await db((sql) => {
      seedTeam(sql, "u");
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('u','t-a','t',0)",
      );
      saveTeamKind(sql, "t-a", "", "goalie", "self", "a");
      saveTeamKind(sql, "t-a", "u", "skater", "ca", "c");
    });
    const net = { position: "goalie", revision: 0 };
    const ice = { position: "skater", revision: 0 };
    expect(await settings()).toEqual([
      ["t", net],
      ["u", undefined],
    ]);
    await db((sql) => {
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('u',1,1)",
      );
    });
    expect(await settings()).toEqual([
      ["t", net],
      ["u", ice],
    ]);
    const change = {
      action: "practice",
      team: "t",
      revision: net.revision,
      requestId: crypto.randomUUID(),
      change: { op: "position", position: "skater" },
    };
    const set = () => workshop().honePanel(user, "player", "t", change);
    expect(await set()).toMatchObject({
      result: {
        practice: { position: "skater", usual: "goalie", revision: 1 },
      },
    });
    await evictDurableObject(workshop());
    expect(await set()).toMatchObject({
      result: { practice: { revision: 1 } },
    });
    expect(await settings()).toEqual([
      ["t", { ...ice, revision: 1 }],
      ["u", ice],
    ]);
    expect((await me()).kind).toBe("goalie");
    expect(await settings("b")).toEqual([["t", ice]]);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
      sql.exec("UPDATE team_hone SET plus_enabled=0 WHERE team_id='u'");
    });
    expect((await me()).teams.every((t) => !("coachingView" in t))).toBe(true);
  });

  const mutate = async (
    change: PracticeChange,
    data?: HoneData,
    owner: CoachingActor = player,
  ) =>
    write(owner, {
      action: "practice",
      requestId: crypto.randomUUID(),
      change,
      revision: (data ?? (await read(owner))).practice.revision,
    });
  it("separates earlier mixed saves when choosing a view for the first time", async () => {
    const setup = {
      people: 1,
      goalie: false,
      minutes: 30,
      basics: false,
      small: false,
    };
    await mutate({ op: "edit", setup, participants: [], drills: [16] });
    await mutate({ op: "strength", move: "add", key: "crease-step" });
    const skater = await mutate({ op: "position", position: "skater" });
    expect(skater.practice.plan?.drills).toEqual([16]);
    expect(skater.practice.strength?.plan).toBeUndefined();
    const net = await mutate({ op: "position", position: "goalie" });
    expect(net.practice.plan).toBeNull();
    expect(net.practice.strength?.plan).toEqual(["crease-step"]);
    const again = await mutate({ op: "position", position: "skater" });
    expect(again.practice.plan?.drills).toEqual([16]);
    expect(again.practice.strength?.plan).toBeUndefined();
  });
  it("keeps each role's own focus, history, skill and plans after a restart without changing the lineup", async () => {
    await db((sql) => {
      schedule(sql);
      review(sql, "skate", 4, [["touch", false, 0]]);
      review(sql, "net", 1, [["postSeal", false, 31]]);
      sql.exec("DELETE FROM hone_numbers WHERE job='job-net' AND number=0");
      sql.exec(
        "UPDATE hone_numbers SET person_id='t-a' WHERE job='job-net' AND number=31",
      );
    });
    const before = await read();
    const position = async (position: "skater" | "goalie") =>
      mutate({ op: "position", position });
    const skater = await position("skater");
    const s = card(skater, "personal", "touch");
    const saved = await write(player, pick(skater, s));
    expect(
      positionView(saved, false).learning?.cards.every(
        (c) => c.role === "skater",
      ),
    ).toBe(true);
    const setup = {
      people: 1,
      goalie: false,
      minutes: 30,
      basics: false,
      small: false,
    };
    await mutate({ op: "edit", setup, participants: [], drills: [16] });
    await mutate({ op: "strength", move: "add", key: "squat" });
    await mutate({ op: "goal", position: "skater", skill: "turns" });
    const inNet = await position("goalie");
    const view = positionView(inNet, false);
    expect(view.evidence?.personal.map((f) => f.key)).toEqual(["postSeal"]);
    expect(view.practice.plan).toBeNull();
    expect(view.practice.strength?.plan).toBeUndefined();
    expect(view.learning?.personal).toBeUndefined();
    expect(view.learning?.cards.every((c) => c.role === "goalie")).toBe(true);
    expect(trainingPosition(view, false)).toBe("goalie");
    const g = card(inNet, "personal", "postSeal");
    await write(player, pick(inNet, g));
    await mutate({
      op: "edit",
      setup: { ...setup, goalie: true },
      participants: [],
      drills: [52],
    });
    await mutate({ op: "strength", move: "add", key: "crease-step" });
    await mutate({ op: "start", position: "goalie", skill: "g-sightline" });
    await evictDurableObject(workshop());
    const back = await position("skater");
    expect(back.practice.plan?.drills).toEqual([16]);
    expect(back.practice.strength?.plan).toEqual(["squat"]);
    expect(back.practice.goals).toEqual({
      goalie: "g-sightline",
      skater: "turns",
    });
    expect(back.learning?.personal?.id).toBe(s.id);
    expect(
      positionView(back, false).evidence?.personal.map((f) => f.key),
    ).toEqual(["touch"]);
    expect(
      (await write(player, pick(back, null))).learning?.personal,
    ).toBeUndefined();
    const again = await position("goalie");
    expect(again.learning?.personal?.id).toBe(g.id);
    expect(again.practice.plan?.drills).toEqual([52]);
    expect(again.practice.strength?.plan).toEqual(["crease-step"]);
    expect(again.next).toEqual(before.next);
    expect((await read(goalie)).practice.position).toBeUndefined();
    expect((await read(captain)).practice.position).toBeUndefined();
    expect(
      await db((sql) => sql.exec("SELECT * FROM player_kinds").toArray()),
    ).toEqual([]);
  });
  it("starts without evidence, advances on the exact drill setup, and protects each player's choices", async () => {
    for (const position of ["goalie", "skater"] as const) {
      const options = startingSkills(position);
      expect(options).toHaveLength(8);
      for (const { skill } of options) {
        const plan = development(
          { goals: { [position]: skill.id }, log: [] },
          position,
        );
        expect(plan?.step).toMatchObject({
          count: 1,
          net: position === "goalie",
          done: false,
        });
      }
    }
    const base = await read();
    expect(development(base.practice, "goalie")?.step.i).toBe(52);
    const body = {
      action: "practice",
      revision: 0,
      change: { op: "position", position: "goalie" },
      requestId: crypto.randomUUID(),
    };
    const [first, second] = await Promise.all([
      write(player, body),
      write(player, body),
    ]);
    expect(first.practice).toEqual(second.practice);
    await expect(
      mutate({ op: "position", position: "skater" }, base),
    ).rejects.toThrow("changed");
    await expect(
      mutate({ op: "goal", position: "goalie", skill: "turns" }),
    ).rejects.toThrow("step");
    await expect(
      mutate({ op: "goal", position: "goalie", skill: "keep-spacing" }),
    ).rejects.toThrow("step");
    for (const [skill, goals] of [
      ["g-stance", { goalie: "g-stance" }],
      ["", {}],
    ] as const)
      expect(
        (await mutate({ op: "goal", position: "goalie", skill })).practice
          .goals,
      ).toEqual(goals);
    const logged = await mutate({
      op: "complete",
      drills: [52],
      people: 1,
      goalie: true,
    });
    expect(development(logged.practice, "goalie")).toMatchObject({
      count: 1,
      step: { i: 54 },
    });
    expect(development(logged.practice, "skater")?.count).toBe(0);
    expect(development((await read(goalie)).practice, "goalie")?.count).toBe(0);
    const entry = logged.practice.log[0];
    if (!entry) throw new Error("Missing practice");
    const removed = await mutate({ op: "forget", id: entry.id });
    expect(development(removed.practice, "goalie")?.count).toBe(0);
    await expect(
      mutate({ op: "position", position: "goalie" }, undefined, captain),
    ).rejects.toThrow("Stride");
    await db((sql) => sql.exec("UPDATE team_hone SET plus_granted=0"));
    expect((await read()).practice.position).toBeUndefined();
    await expect(
      mutate({ op: "position", position: "skater" }),
    ).rejects.toThrow("unavailable");
  });
});

describe("Game cues", () => {
  it("projects each scheduled rink without a locker room for players and staff", async () => {
    await db((sql) => {
      schedule(sql);
      schedule(sql, "last", -1);
      sql.exec(
        "UPDATE games SET rink='KCI, Rink 3',kind='practice',locker_room='private west' WHERE id='next'",
      );
      sql.exec(
        "UPDATE games SET rink='Everett',locker_room='private east' WHERE id='last'",
      );
    });
    for (const viewer of [player, captain]) {
      const { next, last } = await read(viewer);
      expect(next).toMatchObject({ id: "next", rink: "KCI, Rink 3" });
      expect(last).toMatchObject({ id: "last", rink: "Everett" });
      expect(JSON.stringify([next, last])).not.toContain("private");
    }
    await db((sql) => {
      sql.exec("UPDATE games SET rink=' ' WHERE id='next'");
    });
    expect((await read()).next).not.toHaveProperty("rink");
  });

  it("keeps goalie lessons private for a scheduled scrimmage while allowing a skater decision", async () => {
    await db((sql) => {
      schedule(sql);
      sql.exec("UPDATE games SET kind='scrimmage' WHERE id='next'");
      shotStudy(sql, 2);
      review(sql, "first", 3, [
        ["support", false],
        ["goalieSet", false, 31],
      ]);
    });
    const before = await read(captain);
    expect(before.next?.kind).toBe("scrimmage");
    const shot = card(before, "highlight", undefined, "goalie");
    const mine = await read(goalie);
    const own = card(mine, "personal", "goalieSet", "goalie");
    const saved = await write(goalie, pick(mine, own));
    expect(saved.learning?.personal?.id).toBe(own.id);
    expect(
      (await write(goalie, pick(saved, shot))).learning?.personal?.id,
    ).toBe(shot.id);
    await expect(write(captain, pick(before, shot))).rejects.toThrow(
      /current example/,
    );
    const shared = card(before, "team", "support", "skater");
    const after = await write(captain, pick(before, shared));
    expect(after.learning?.team?.id).toBe(shared.id);
    expect(after.learning?.personal).toBeUndefined();
    await expect(
      write(alternate, pick(await read(alternate), shot)),
    ).rejects.toThrow(/current example/);
    await evictDurableObject(workshop());
    const fresh = await read(goalie);
    expect(fresh.learning?.personal?.id).toBe(shot.id);
    expect(fresh.learning?.team?.id).toBe(shared.id);
    expect(gameFocus(fresh, false, "next")).toMatchObject([
      { title: shared.title, detail: "team" },
    ]);
    expect(
      await db((sql) => sql.exec("SELECT revision FROM hone_game_focus").one()),
    ).toEqual({ revision: 1 });
  });

  it("withholds an older goalie pin bound to the scrimmage itself, even on the recap", async () => {
    await db((sql) => {
      schedule(sql);
      shotStudy(sql, 2);
    });
    const before = await read(captain);
    const shot = card(before, "highlight", undefined, "goalie");
    const saved = await write(captain, pick(before, shot));
    expect(saved.learning?.team?.id).toBe(shot.id);
    await db((sql) => {
      sql.exec("UPDATE games SET kind='scrimmage' WHERE id='next'");
      // Simulate a cue saved under the old rule with the correct scrimmage
      // binding. A simple reschedule would already invalidate the key.
      const g = honeView(sql, captain).next;
      expect.assert(g);
      const binding = digest([
        "team",
        g.id,
        g.kind,
        g.opponent,
        g.title,
        g.startsAt,
        g.endsAt,
      ]);
      sql.exec(
        "UPDATE hone_game_focus SET selection=json_set(selection,'$.choice',?) WHERE game_id='next'",
        digest([binding, shot.id, shot.role, shot.lesson.ice]),
      );
    });
    await evictDurableObject(workshop());
    for (const viewer of [captain, player]) {
      const data = await read(viewer);
      expect(card(data, "highlight", undefined, "goalie").id).toBe(shot.id);
      expect(data.learning?.team).toBeUndefined();
      expect(currentFocus(data, viewer.staff)).toBeUndefined();
      expect(data.practice.priorities).not.toContain(shot.lesson.ice.i);
      expect(gameFocus(data, viewer.staff, "next")).toEqual([]);
      const later = await read({ ...viewer, now: now + 2 * day });
      expect(later.last?.id).toBe("next");
      expect(later.learning?.recap).toBeUndefined();
    }
  });

  it("shares only the group decision, once, with a separate player priority and an audit for the selected game", async () => {
    await db((sql) => {
      schedule(sql);
      review(sql, "first", 3, [
        ["touch", false, 0],
        ["touch", true],
        ["press2", false],
        ["goalieSet", false, 31],
      ]);
    });
    const member = await read();
    const personal = card(member, "personal", "touch");
    const report = await read(captain);
    const shared = card(report, "team", "touch");
    expect(shared.samples).toMatchObject([
      {
        count: { hits: 1, seen: 1, unclear: 0 },
        jump: { at: 13.125, subject: "team" },
      },
    ]);
    expect(report.learning?.cards.every((c) => c.source === "team")).toBe(true);
    expect((await read(goalie)).learning?.cards[0]).toMatchObject({
      source: "personal",
      role: "goalie",
      key: "goalieSet",
      lesson: { ice: { i: 31, detail: "3g" } },
    });
    await expect(write(captain, pick(report, personal))).rejects.toThrow(
      /current example/,
    );
    const other = await read(alternate);
    const earlier = pick(other, shared);
    await write(player, pick(member, personal));
    const exits = card(report, "team", "press2");
    const request = pick(report, exits);
    const revision = () =>
      db(
        (sql) =>
          sql
            .exec<{ gameday_revision: number }>(
              "SELECT gameday_revision FROM games WHERE id='next'",
            )
            .one().gameday_revision,
      );
    const start = await revision();
    const snapshot = await ranking();
    await Promise.all([write(captain, request), write(captain, request)]);
    await evictDurableObject(workshop());
    const coach = await write(captain, request);
    await expect(write(alternate, earlier)).rejects.toThrow(/changed/);
    expect(await revision()).toBe(start + 1);
    expect(await ranking()).toEqual(snapshot);
    expect(
      await db((sql) =>
        sql
          .exec("SELECT actor_id,at,after FROM team_audit WHERE subject='film'")
          .toArray(),
      ),
    ).toEqual([
      {
        actor_id: "b",
        at: now * 1000,
        after: JSON.stringify(["next", exits.id]),
      },
    ]);
    expect(coach.learning?.team).toEqual({
      id: exits.id,
      since: now,
      baseline: exits.samples[0],
    });
    expect(coach.learning?.personal).toBeUndefined();
    const mine = await read();
    expect(mine.learning?.team).toEqual(coach.learning?.team);
    expect(mine.learning?.personal?.id).toBe(personal.id);
    expect(mine.practice.priorities.slice(0, 2)).toEqual([2, 1]);
    expect((await read(goalie)).practice.priorities).not.toContain(1);
    const cleared = await write(alternate, pick(await read(alternate), null));
    expect(cleared.learning?.team).toBeUndefined();
    expect((await read()).learning?.personal?.id).toBe(personal.id);
    expect(await revision()).toBe(start + 2);
  });

  it("offers a goalie counter for the exact opponent and rejects the old token after a schedule correction", async () => {
    await db((sql) => {
      schedule(sql);
      review(sql, "first", 3, [
        ["scout3", true],
        ["scout3", false],
        ["press2", false],
      ]);
    });
    const before = await read(alternate);
    const counter = card(before, "opponent", "scout3", "goalie");
    expect(counter.lesson.ice).toEqual({
      i: 7,
      count: 3,
      net: true,
      detail: "3g",
    });
    expect(counter.samples[0]?.jump).toMatchObject({
      subject: "scout",
      goalie: true,
      opponent: before.next?.opponent,
      at: 3.125,
    });
    expect(counter.id).not.toBe(
      card(before, "opponent", "scout3", "skater").id,
    );
    const chosen = await write(alternate, pick(before, counter));
    expect((await read()).learning?.team?.id).toBe(counter.id);
    await db((sql) => {
      sql.exec("UPDATE games SET opponent='Bears' WHERE id='next'");
    });
    for (const viewer of [captain, player]) {
      const data = await read(viewer);
      expect(data.learning?.cards.map((c) => c.source)).toEqual(["team"]);
      expect(data.learning?.team).toBeUndefined();
    }
    await expect(write(alternate, pick(chosen, null))).rejects.toThrow(
      /changed/,
    );
  });

  it("keeps only the shared counter beyond the top three in the upcoming player and staff choices", async () => {
    await db((sql) => {
      schedule(sql);
      review(sql, "first", 4, [
        ["scout3", true],
        ["scout3", false],
      ]);
    });
    const before = await read(alternate);
    const counter = card(before, "opponent", "scout3", "skater");
    const chosen = await write(alternate, pick(before, counter));
    expect(chosen.learning?.team?.id).toBe(counter.id);
    await db((sql) => {
      review(sql, "newer", 1, [
        ["scout0", true],
        ["scout0", true],
        ["scout1", true],
        ["scout1", true],
        ["scout2", true],
        ["scout2", true],
        ["scout4", true],
        ["scout4", true],
      ]);
    });
    const top = ["scout0", "scout1", "scout2"];
    for (const viewer of [player, captain, alternate]) {
      const data = await read(viewer);
      expect(data.evidence?.scouts[0]?.findings.map((f) => f.key)).toEqual(
        viewer.staff ? [...top, "scout4", "scout3"] : top,
      );
      const focused = currentFocus(data, viewer.staff);
      expect(focused).toMatchObject({
        shared: true,
        card: { id: counter.id, key: "scout3", role: "skater" },
        focus: {
          id: counter.id,
          baseline: { game: "first", count: { hits: 1, seen: 2, unclear: 0 } },
        },
      });
      expect(gameFocus(data, viewer.staff, "next")).toMatchObject([
        { title: counter.title, detail: "team" },
      ]);
      const extra = data.learning?.cards.filter(
        (c) => c.source === "opponent" && !top.includes(c.key ?? ""),
      );
      expect(extra?.map((c) => c.id)).toEqual([counter.id]);
      expect(focused?.card.samples).toEqual([focused?.focus.baseline]);
      if (viewer.staff) {
        expect(focused?.focus.baseline).toEqual(counter.samples[0]);
      } else {
        expect(focused?.focus.baseline.jump).toBeUndefined();
        expect(focused?.focus.baseline.other).toBeUndefined();
      }
    }
    await write(captain, pick(await read(captain), null));
    for (const viewer of [captain, player]) {
      const data = await read(viewer);
      expect(data.learning?.team).toBeUndefined();
      expect(data.learning?.cards.some((c) => c.key === "scout3")).toBe(false);
    }
  });

  it.each([false, true])(
    "retires a merged game’s cue without replacing the survivor’s choice (survivor chosen %s)",
    async (keep) => {
      await db((sql) => {
        schedule(sql);
        review(sql, "first", 3, [["press2", false]]);
      });
      const view = await read(captain);
      const choice = await write(captain, pick(view, card(view, "team")));
      expect(choice.learning?.team).toBeDefined();
      await db((sql, storage) =>
        storage.transactionSync(() => {
          schedule(sql, "duplicate", 2);
          const from = keep ? "duplicate" : "next";
          const to = keep ? "next" : "duplicate";
          if (keep)
            sql.exec(
              "INSERT INTO hone_game_focus(team_id,game_id,revision,selection,at) VALUES('t','duplicate',2,NULL,?)",
              now,
            );
          runGameMerged(sql, from, to, now);
          sql.exec("DELETE FROM games WHERE id=?", from);
          expect(
            sql.exec("SELECT game_id,revision FROM hone_game_focus").toArray(),
          ).toEqual(keep ? [{ game_id: "next", revision: 1 }] : []);
        }),
      );
      const after = await read(captain);
      expect(after.learning?.team).toEqual(
        keep ? choice.learning?.team : undefined,
      );
      if (!keep)
        await expect(write(captain, pick(choice, null))).rejects.toThrow(
          /changed/,
        );
    },
  );

  it("binds even a team cue to the scheduled opponent and clock without relying on a change to the card list", async () => {
    await db((sql) => {
      schedule(sql);
      review(sql, "first", 3, [["press2", false]]);
    });
    const before = await read(captain);
    const chosen = await write(captain, pick(before, card(before, "team")));
    for (const change of [
      "UPDATE games SET opponent='Bears' WHERE id='next'",
      "UPDATE games SET opponent='Wolves', starts_at=starts_at+60, ends_at=ends_at+60 WHERE id='next'",
    ]) {
      await db((sql) => {
        sql.exec(change);
      });
      const current = await read(captain);
      expect(current.learning?.cards).toEqual(chosen.learning?.cards);
      expect(current.learning?.team).toBeUndefined();
      await expect(write(captain, pick(chosen, null))).rejects.toThrow(
        /changed/,
      );
    }
  });
});

describe("Focus lifetime and access", () => {
  it.each(["different", "absent"])(
    "shows the shared counter and counts without past scouting access when the next opponent is %s",
    async (next) => {
      await db((sql) => {
        schedule(sql);
        if (next === "different") {
          schedule(sql, "following", 5);
          sql.exec("UPDATE games SET opponent='Bears' WHERE id='following'");
        }
        review(sql, "older", 7, [["scout3", true]]);
        // A separate scouting recording, with real grants on both sides.
        sql.exec(
          `INSERT INTO hone_jobs(id,team_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
            home_ref,away_ref,home_name,away_name,request,quote,active,coverage)
          VALUES('scouted','t','meeting','medium','game','b','complete',?1,?1,?1,?1+3600,
            json_array('name','bears'),json_array('name','wolves'),'Bears','Wolves','{}','{}',1,
            '{"complete":false,"replay":{"parts":6,"mapped":true}}')`,
          now - 3 * day,
        );
        for (const [id, at, side, key, observed] of [
          ["near", 40, "away", "scout3", 1],
          ["wide", 60, "away", "scout3", 0],
          ["extra", 80, "away", "scout4", 1],
          ["bears", 100, "home", "scout1", 1],
        ] as const) {
          sql.exec(
            `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
            VALUES(?1,'scouted',?1,'rink',?2-4,?2+4,?2,90,?3)`,
            id,
            at,
            now + 27 * day,
          );
          sql.exec(
            "INSERT INTO hone_reads(clip,side,metric,observed,confidence,at) VALUES(?,?,?,?,0.96,?)",
            id,
            side,
            key,
            observed,
            at,
          );
        }
      });
      const checkAccess = (a: CoachingActor, allowed: boolean) =>
        db((sql) => {
          const { teamId, now, personId, staff } = a;
          const opponent = opponentFor(sql, teamId, now);
          for (const id of ["near", "wide"]) {
            const clip = clipLocation(
              sql,
              teamId,
              now,
              personId,
              staff,
              opponent,
              id,
            );
            const replay = replayLocation(sql, a, id, () => opponent);
            expect(!!clip, id).toBe(allowed);
            expect(!!replay, id).toBe(allowed);
          }
        });
      const before = await read(captain);
      const cue = card(before, "opponent", "scout3", "goalie");
      const chosen = await write(captain, pick(before, cue));
      expect(chosen.learning?.team?.baseline).toMatchObject({
        game: "scouted",
        jump: { watch: "near" },
        other: { watch: "wide" },
      });
      await checkAccess(player, true);
      await db((sql) =>
        review(sql, "next", -1, [
          ["scout3", true],
          ["scout3", null],
          ["scout5", true],
        ]),
      );
      await evictDurableObject(workshop());
      const later = { ...player, now: now + 2 * day };
      const data = await read(later);
      expect(data.last?.id).toBe("next");
      expect(data.next?.title).toBe(next === "different" ? "Bears" : undefined);
      const recap = data.learning?.recap;
      if (!recap) throw new Error("Missing shared opponent recap");
      expect(recap.card).toMatchObject({
        id: cue.id,
        role: "goalie",
        source: "opponent",
        key: "scout3",
        lesson: cue.lesson,
      });
      expect(recap.focus).toMatchObject({
        id: cue.id,
        since: now,
        baseline: { game: "scouted", count: { hits: 1, seen: 2, unclear: 0 } },
        latest: { game: "next", count: { hits: 1, seen: 1, unclear: 1 } },
      });
      expect(recap.card.samples).toEqual([
        recap.focus.latest,
        recap.focus.baseline,
      ]);
      for (const sample of recap.card.samples) {
        expect(sample.jump).toBeUndefined();
        expect(sample.other).toBeUndefined();
      }
      expect(data.learning?.team).toBeUndefined();
      expect(gameFocus(data, false, "next")).toMatchObject([
        { title: cue.title, detail: "recap" },
      ]);
      expect(data.evidence?.scouts.map((s) => s.name)).toEqual(
        next === "different" ? ["Bears"] : [],
      );
      const available =
        data.learning?.cards.filter((c) => c.source === "opponent") ?? [];
      expect(data.learning?.cards.some((c) => c.id === cue.id)).toBe(false);
      if (data.learning?.version)
        await expect(write(later, pick(data, cue))).rejects.toThrow(
          /current example/,
        );
      expect([...new Set(available.map((c) => c.key))]).toEqual(
        next === "different" ? ["scout1"] : [],
      );
      expect(data.replays ?? []).toEqual([]);
      await checkAccess(later, false);
      const coach = { ...captain, now: later.now };
      await checkAccess(coach, true);
      await db((sql) => {
        sql.exec(
          "UPDATE hone_jobs SET active=0,state='withdrawn' WHERE id='scouted'",
        );
      });
      for (const viewer of [later, coach]) {
        expect((await read(viewer)).learning?.recap).toBeUndefined();
        await checkAccess(viewer, false);
      }
    },
  );

  it("moves the last game's cue into a recap without pinning it to the next game against the same opponent", async () => {
    await db((sql) => {
      review(sql, "first", 3, [["press2", false]]);
      schedule(sql);
      schedule(sql, "again", 5);
    });
    const original = await read(captain);
    const cardA = card(original, "team", "press2");
    const chosen = await write(captain, pick(original, cardA));
    await db((sql) =>
      review(sql, "next", -1, [
        ["press2", true],
        ["press2", null],
        ["press2", false, 0],
      ]),
    );
    const later = { ...captain, now: now + 2 * day };
    const data = await read(later);
    expect(data.next?.id).toBe("again");
    expect(data.last?.id).toBe("next");
    expect(data.learning?.team).toBeUndefined();
    expect(data.learning?.recap?.focus).toEqual({
      id: cardA.id,
      since: now,
      baseline: cardA.samples[0],
      latest: expect.objectContaining({
        game: "next",
        count: { hits: 1, seen: 1, unclear: 1 },
      }),
    });
    expect((await read({ ...player, now: later.now })).learning?.recap).toEqual(
      data.learning?.recap,
    );
    await expect(write(later, pick(chosen, null))).rejects.toThrow(/changed/);
    const replacement = await write(later, pick(data, card(data, "team")));
    expect(replacement.learning?.team?.baseline.game).toBe("next");
    expect(replacement.learning?.recap).toEqual(data.learning?.recap);
    await db((sql) => {
      sql.exec(
        "UPDATE hone_jobs SET active=0, state='withdrawn' WHERE game_id='first'",
      );
    });
    const revised = await read(later);
    expect(revised.learning?.recap).toBeUndefined();
    expect(revised.learning?.team).toEqual(replacement.learning?.team);
  });

  it("requires a current coaching seat and a non-practice fixture, and scopes versions to the actor and surface", async () => {
    await db((sql) => review(sql, "first", 2, [["touch", false]]));
    const noTarget = await read(captain);
    expect(noTarget.learning?.cards).toHaveLength(1);
    expect(noTarget.learning?.version).toBeUndefined();
    await db((sql) => {
      schedule(sql);
      sql.exec("UPDATE games SET kind='practice' WHERE id='next'");
    });
    expect((await read(captain)).learning?.version).toBeUndefined();
    await db((sql) => {
      sql.exec("UPDATE games SET kind='game' WHERE id='next'");
    });
    const data = await read(captain);
    const request = pick(data, card(data, "team"));
    for (const a of [
      player,
      alternate,
      { ...captain, staff: false },
      { ...captain, personId: "t-a" },
      { ...captain, readOnly: true },
      { ...captain, review: true },
    ])
      await expect(write(a, request)).rejects.toThrow(/Focus changed/);
    await expect(write({ ...captain, admin: true }, request)).rejects.toThrow(
      /Choose SmartMatch inputs/,
    );
    expect((await read({ ...captain, review: true })).learning).toBeUndefined();
    expect(
      (await read({ ...captain, readOnly: true })).learning?.version,
    ).toBeUndefined();
    await db((sql) =>
      setOverride(
        sql,
        { administrator: true },
        "t",
        "t-b",
        "player",
        "test",
        undefined,
        { captainRoleId: "", alternateRoleId: "" },
      ),
    );
    await expect(write(captain, request)).rejects.toThrow(/changed/);
    expect(
      await db((sql) => sql.exec("SELECT * FROM hone_game_focus").toArray()),
    ).toEqual([]);
    const personal = await read({ ...captain, staff: false });
    const privateOnly = await write(
      { ...captain, staff: false },
      pick(personal, card(personal, "team")),
    );
    expect(privateOnly.learning?.personal?.id).toBe(request.id);
    expect((await read(alternate)).learning?.team).toBeUndefined();
  });

  it("rechecks the team grant, opt-in, and server and team controls on a new operation and a replay", async () => {
    await db((sql) => {
      schedule(sql);
      review(sql, "first", 3, [["press2", true]]);
    });
    const initial = await read(captain);
    const request = pick(initial, card(initial, "team"));
    const current = await write(captain, request);
    for (const field of ["enabled", "plus_granted", "plus_enabled"]) {
      await db((sql) => {
        sql.exec(`UPDATE team_hone SET ${field}=0 WHERE team_id='t'`);
      });
      expect((await read()).learning).toBeUndefined();
      expect((await write(captain, request)).learning).toBeUndefined();
      await expect(write(captain, pick(current, null))).rejects.toThrow(
        /changed/,
      );
      await db((sql) => {
        sql.exec(`UPDATE team_hone SET ${field}=1 WHERE team_id='t'`);
      });
    }
    await db((sql) => {
      sql.exec("INSERT INTO server_hone(id,enabled) VALUES(1,0)");
    });
    expect((await read()).learning).toBeUndefined();
    await expect(write(captain, pick(current, null))).rejects.toThrow(
      /changed/,
    );
    expect(
      await db((sql) => sql.exec("SELECT revision FROM hone_game_focus").one()),
    ).toEqual({ revision: 1 });
  });

  it("isolates the same member and decision on two teams and refuses to carry their choice to a new account link", async () => {
    const second = { ...player, teamId: "u" };
    await db((sql) => {
      seedTeam(sql, "u");
      sql.exec(
        "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES('u','t-a','test',0)",
      );
      review(sql, "first", 3, [["touch", false, 0]]);
      review(sql, "other", 3, [["touch", true, 0]], "game", "u");
    });
    expect((await read(second)).learning).toBeUndefined();
    await db((sql) => {
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('u',1,1)",
      );
    });
    const data = await read();
    const other = await read(second);
    const original = card(data, "personal", "touch");
    const fromSecond = card(other, "personal", "touch");
    expect(fromSecond.samples.map((s) => s.game)).toEqual(["other"]);
    const request = pick(data, original);
    await expect(write(second, request)).rejects.toThrow(/changed/);
    await write(player, request);
    expect((await read(second)).learning?.personal).toBeUndefined();
    await write(second, {
      ...pick(other, fromSecond),
      requestId: request.requestId,
    });
    expect((await read()).learning?.personal?.baseline.game).toBe("first");
    expect((await read(second)).learning?.personal?.baseline.game).toBe(
      "other",
    );
    const previous = await read();
    await db((sql) => {
      sql.exec(
        "INSERT INTO people(id,name) VALUES('replacement','New skater')",
      );
      sql.exec(
        "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES('t','replacement','test',0)",
      );
      sql.exec(
        "UPDATE profiles SET person_id='replacement' WHERE discord_id='a'",
      );
      sql.exec(
        "UPDATE hone_numbers SET person_id='replacement' WHERE job='job-first' AND number=0",
      );
    });
    const relinked = { ...player, personId: "replacement" };
    const rebound = await read(relinked);
    expect(card(rebound, "personal", "touch").id).toBe(original.id);
    expect(rebound.learning?.personal).toBeUndefined();
    await expect(write(relinked, pick(previous, null))).rejects.toThrow(
      /changed/,
    );
  });

  it.each(["dispute", "attendance", "withdraw"])(
    "withdraws the exact baseline on %s even when another game has the same lesson",
    async (reason) => {
      await db((sql) => {
        review(sql, "older", 4, [["touch", true, 0]]);
        review(sql, "first", 2, [["touch", false, 0]]);
      });
      const data = await read();
      const first = card(data, "personal", "touch");
      const request = pick(data, first);
      const chosen = await write(player, request);
      expect(chosen.learning?.personal?.baseline.game).toBe("first");
      if (reason === "dispute") {
        await write(player, {
          action: "dispute",
          game: "first",
          version: chosen.reviewVersions?.first,
          requestId: crypto.randomUUID(),
        });
      } else
        await db((sql) => {
          if (reason === "attendance")
            sql.exec(
              "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES('first','t-a','no_show','confirm','test',0)",
            );
          else
            sql.exec(
              "UPDATE hone_jobs SET active=0,state='withdrawn' WHERE game_id='first'",
            );
        });
      const fresh = await write(player, request);
      expect(fresh.learning?.personal).toBeUndefined();
      expect(
        card(fresh, "personal", "touch").samples.map((s) => s.game),
      ).toEqual(["older"]);
      await expect(write(player, pick(chosen, first))).rejects.toThrow(
        /changed/,
      );
    },
  );
});

function shotStudy(sql: SqlStorage, daysAgo: number, count = 1) {
  const game = `study-${daysAgo}`;
  review(sql, game, daysAgo, []);
  const lessons: StudyLessons = {
    plays: [],
    highlights: Array.from({ length: count }, (_, i) => ({
      kind: "shot",
      before: 10 * i + 3,
      at: 10 * i + 4,
      after: 10 * i + 5,
    })),
  };
  sql.exec(
    `UPDATE hone_jobs SET coverage='{"complete":false,"replay":{"parts":180,"mapped":true}}' WHERE game_id=?`,
    game,
  );
  sql.exec(
    "UPDATE hone_studies SET status='ready',lessons=? WHERE source=?",
    JSON.stringify(lessons),
    `game-job-${game}`,
  );
}

// Each shot offers both a skater and a goalie lesson. The fortieth shot
// falls outside an even split of 104 cards between the two dates.
function fortiethShot(data: HoneData, role: Opportunity["role"]) {
  const shot = data.learning?.cards.find((c) => {
    const jump = c.samples[0]?.jump;
    return c.role === role && jump?.kind === "replay" && jump.at === 394;
  });
  expect.assert(shot);
  return shot;
}

describe("Recordings in the learning view", () => {
  it.each([
    ["personal", player, "skater"],
    ["team", captain, "goalie"],
  ] as const)(
    "retains the pinned %s shot when two 40-shot studies exceed the card limit",
    async (scope, owner, role) => {
      await db((sql) => {
        schedule(sql);
        shotStudy(sql, 2, 40);
      });
      const before = await read(owner);
      const shot = fortiethShot(before, role);
      const request = pick(before, shot);
      const chosen = await write(owner, request);
      const focus = chosen.learning?.[scope];
      expect(focus).toMatchObject({
        id: shot.id,
        baseline: {
          game: "study-2",
          jump: { id: "game-job-study-2", at: 394 },
        },
      });
      await db((sql) => shotStudy(sql, 1, 40));
      await evictDurableObject(workshop());
      const fresh = await write(owner, request);
      expect(fresh.replays?.map((r) => r.game)).toEqual(["study-1", "study-2"]);
      expect(fresh.learning?.[scope]).toEqual(focus);
      expect(fresh.learning?.cards).toHaveLength(104);
      expect(new Set(fresh.learning?.cards.map((c) => c.id)).size).toBe(104);
      expect(fresh.learning?.cards.filter((c) => c.id === shot.id)).toEqual([
        shot,
      ]);
      const peer = await read(scope === "team" ? player : goalie);
      expect(peer.learning?.personal).toBeUndefined();
      expect(peer.learning?.team).toEqual(scope === "team" ? focus : undefined);
      expect(peer.learning?.cards.some((c) => c.id === shot.id)).toBe(
        scope === "team",
      );
    },
  );

  it("retains both pinned shots when the original replay becomes the seventeenth game", async () => {
    await db((sql) => {
      schedule(sql);
      for (let days = 17; days >= 2; days--) shotStudy(sql, days);
    });
    const before = await read();
    expect(before.replays).toHaveLength(16);
    const oldest = before.learning?.cards.filter(
      (c) => c.samples[0]?.game === "study-17",
    );
    const mine = oldest?.find((c) => c.role === "skater");
    const shared = oldest?.find((c) => c.role === "goalie");
    expect.assert(mine && shared);
    const chosen = await write(player, pick(before, mine));
    const team = await write(captain, pick(await read(captain), shared));
    expect(chosen.learning?.personal?.id).toBe(mine.id);
    expect(team.learning?.team?.id).toBe(shared.id);
    await db((sql) => shotStudy(sql, 1));
    const fresh = await read();
    expect(fresh.replays?.[16]?.game).toBe("study-17");
    expect(fresh.learning?.personal).toEqual(chosen.learning?.personal);
    expect(fresh.learning?.team).toEqual(team.learning?.team);
    for (const shot of [mine, shared])
      expect(fresh.learning?.cards.filter((c) => c.id === shot.id)).toEqual([
        shot,
      ]);
    const peer = await read(alternate);
    expect(peer.learning?.personal).toBeUndefined();
    expect(peer.learning?.team).toEqual(team.learning?.team);
  });

  it("rechecks the publication clock for a pinned study outside the latest sixteen on duplicate delivery", async () => {
    const end = now - 17 * day + 3600;
    await db((sql) => {
      shotStudy(sql, 18);
      shotStudy(sql, 17);
    });
    const atEnd = { ...player, now: end };
    const before = await read(atEnd);
    const shot = card(before, "highlight", undefined, "skater");
    expect(shot.samples[0]?.game).toBe("study-17");
    const request = pick(before, shot);
    const chosen = await write(atEnd, request);
    expect(chosen.learning?.personal?.id).toBe(shot.id);
    await db((sql) => {
      for (let days = 16; days > 0; days--) shotStudy(sql, days);
    });
    const fresh = await read();
    expect(fresh.replays?.[16]?.game).toBe("study-17");
    expect(fresh.learning?.personal).toEqual(chosen.learning?.personal);
    // The study still exists in storage. Only the viewer clock changes.
    // An identical shot on the remaining recording cannot inherit the pin.
    const early = { ...player, now: end - 1 };
    const hidden = await write(early, request);
    expect(hidden.replays?.map((r) => r.game)).toEqual(["study-18"]);
    expect(hidden.learning?.personal).toBeUndefined();
    expect(hidden.learning?.cards.map((c) => c.samples[0]?.game)).toEqual([
      "study-18",
      "study-18",
    ]);
    await expect(write(early, pick(chosen, shot))).rejects.toThrow(/changed/);
    expect((await write(atEnd, request)).learning?.personal).toEqual(
      chosen.learning?.personal,
    );
  });

  it("moves the pinned team shot into the recap only while its fixture is the last game", async () => {
    await db((sql) => {
      schedule(sql);
      schedule(sql, "again", 5);
      shotStudy(sql, 2, 40);
    });
    const before = await read(captain);
    const shot = fortiethShot(before, "goalie");
    const chosen = await write(captain, pick(before, shot));
    expect(chosen.learning?.team?.id).toBe(shot.id);
    await db((sql) => shotStudy(sql, 1, 40));
    const end = now + day + 3600;
    const after = await read({ ...player, now: end });
    expect(after.next?.id).toBe("again");
    expect(after.last?.id).toBe("next");
    expect(after.learning?.team).toBeUndefined();
    expect(after.learning?.recap).toEqual({
      card: shot,
      focus: chosen.learning?.team,
    });
    const later = await read({ ...player, now: end + 4 * day });
    expect(later.last?.id).toBe("again");
    expect(later.learning?.recap).toBeUndefined();
    expect(later.learning?.team).toBeUndefined();
  });

  it("keeps evidence after media expiry without reusing an expired clip or accepting its old token", async () => {
    await db((sql) =>
      review(sql, "first", 2, [
        ["touch", false, 0],
        ["touch", true, 0],
      ]),
    );
    const data = await read();
    const request = pick(data, card(data, "personal"));
    const chosen = await write(player, request);
    const sample = chosen.learning?.personal?.baseline;
    expect(sample?.jump?.kind).toBe("clip");
    expect(sample?.other?.kind).toBe("clip");
    const expired = { ...player, now: now + 28 * day + 3600 };
    const fresh = await write(expired, request);
    const baseline = fresh.learning?.personal?.baseline;
    expect(baseline?.count).toEqual({ hits: 1, seen: 2, unclear: 0 });
    expect(baseline?.jump).toBeUndefined();
    expect(baseline?.other).toBeUndefined();
    await expect(write(expired, pick(chosen, null))).rejects.toThrow(/changed/);
  });

  it("prioritizes the viewer’s only reported-shift highlight before the 104-moment limit", async () => {
    const date = "2030-01-07";
    const id = `scrimmage-${date}`;
    // Thirteen moments between shifts, then one at the start of shift two.
    // A simple round robin fills all 104 slots before reaching that last one.
    const lessons: StudyLessons = {
      plays: [],
      highlights: Array.from({ length: 14 }, (_, i) => {
        const at = 132 + 6 * i;
        return { kind: "shot", before: at - 1, at, after: at + 1 };
      }),
    };
    const manifest = {
      version: 1 as const,
      seconds: 430,
      parts: Array.from({ length: 22 }, (_, i) => ({
        start: 20 * i,
        seconds: i === 21 ? 10 : 20,
      })),
    };
    expect(validReplayManifest(manifest)).toBe(true);
    expect(validHighlights(lessons.highlights, manifest, 14)).toBe(true);
    await db((sql) => {
      for (let d = 7; d <= 14; d++) {
        const key = `2030-01-${String(d).padStart(2, "0")}`;
        const report = scrimmageFixture(key);
        sql.exec(
          "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
          key,
          JSON.stringify(report),
        );
        sql.exec(
          "UPDATE hone_studies SET status='ready',lessons=? WHERE source=?",
          JSON.stringify(lessons),
          `scrimmage-${key}`,
        );
      }
    });
    const highlights = (data: HoneData) =>
      data.learning?.cards.filter((c) => c.source === "highlight") ?? [];
    const before = await read();
    expect(before.scrimmages?.sessions).toHaveLength(8);
    for (const s of before.scrimmages?.sessions ?? [])
      expect(s.study).toEqual({ plays: 0, highlights: 14 });
    expect(highlights(before)).toHaveLength(104);
    expect(highlights(before).some((c) => c.samples[0]?.shift)).toBe(false);
    await write(captain, {
      action: "scrimmage-link",
      requestId: crypto.randomUUID(),
      person: player.personId,
      number: 0,
      dates: [date],
      version: (await read(captain)).scrimmages?.version,
    });
    const linked = await read();
    const moments = highlights(linked);
    expect(linked.scrimmages?.sessions.map((s) => s.study)).toEqual(
      before.scrimmages?.sessions.map((s) => s.study),
    );
    expect(moments).toHaveLength(104);
    expect(new Set(moments.map((c) => c.id)).size).toBe(104);
    expect(moments[0]?.samples).toMatchObject([
      {
        game: id,
        shift: 2,
        jump: { kind: "replay", id, at: 210, highlight: "shot" },
      },
    ]);
    expect(moments.slice(1).some((c) => c.samples[0]?.shift)).toBe(false);
    expect(moments[0]?.samples[0]?.count).toBeUndefined();
    expect(linked.evidence?.personal).toEqual([]);
    for (const other of [captain, goalie]) {
      const rows = highlights(await read(other));
      expect(rows).toHaveLength(104);
      expect(rows.some((c) => c.samples[0]?.shift)).toBe(false);
    }
  });

  it("uses an exact play step and the start and end of a confirmed shift for private context", async () => {
    const date = "2030-01-13";
    const id = `scrimmage-${date}`;
    const lessons: StudyLessons = {
      plays: [
        {
          index: 0,
          step: 1,
          at: 31.625,
          start: 25,
          end: 36,
          drill: 1,
          count: 3,
          title: "Outlet",
          cue: "Look low.",
          rep: "Pass to the open side.",
        },
      ],
      highlights: [119, 210].map((at) => ({
        kind: "goal",
        before: at - 1,
        at,
        after: at + 1,
      })),
    };
    await db((sql) => {
      schedule(sql);
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
        date,
        JSON.stringify(scrimmageFixture(date)),
      );
      sql.exec(
        "UPDATE hone_studies SET status='ready',lessons=? WHERE source=?",
        JSON.stringify(lessons),
        id,
      );
    });
    const raw = await read();
    expect(raw.learning?.cards.map((c) => c.source)).toEqual([
      "play",
      "highlight",
      "highlight",
    ]);
    expect(
      raw.learning?.cards.every(
        (c) =>
          c.role === "skater" && !c.samples[0]?.shift && !c.samples[0]?.count,
      ),
    ).toBe(true);
    await write(captain, {
      action: "scrimmage-link",
      requestId: crypto.randomUUID(),
      person: "t-a",
      number: 0,
      dates: [date],
      version: (await read(captain)).scrimmages?.version,
    });
    const linked = await read();
    const play = card(linked, "play");
    expect(play.samples[0]).toMatchObject({
      shift: 1,
      session: "scrimmage",
      jump: { kind: "replay", id, at: 31.625, start: 25, play: 0, step: 1 },
    });
    expect(play.lesson.ice).toEqual({
      i: 1,
      count: 3,
      net: false,
      detail: "3s",
    });
    const marks = linked.learning?.cards
      .filter((c) => c.source === "highlight")
      .map((c) => c.samples[0]);
    expect(
      marks?.map((s) => [s?.jump?.kind === "replay" && s.jump.at, s?.shift]),
    ).toEqual([
      [210, 2],
      [119, undefined],
    ]);
    expect(linked.evidence?.personal).toEqual([]);
    const chart = card(linked, "report");
    expect(chart.samples[0]).toMatchObject({
      fact: linked.reviews?.[0]?.plan.strength,
      jump: { kind: "report", game: id },
    });
    const staff = await read(captain);
    for (const viewer of [staff, await read(goalie)]) {
      expect(viewer.learning?.cards.map((c) => c.source)).toEqual([
        "play",
        "highlight",
        "highlight",
      ]);
      expect(
        viewer.learning?.cards.every(
          (c) => c.samples[0]?.shift === undefined && !c.samples[0]?.fact,
        ),
      ).toBe(true);
    }
    await expect(write(captain, pick(staff, chart))).rejects.toThrow(
      /current example/,
    );
    await write(player, pick(linked, chart));
    const result = await write(player, {
      action: "dispute",
      game: id,
      version: linked.reviewVersions?.[id],
      requestId: crypto.randomUUID(),
    });
    expect(result.learning?.personal).toBeUndefined();
    expect(card(result, "play").samples[0]?.shift).toBeUndefined();
    expect(result.learning?.cards.some((c) => c.source === "report")).toBe(
      false,
    );
  });

  it("treats a highlight as a study choice only and refuses a replaced recording even at the identical timestamp", async () => {
    const lessons: StudyLessons = {
      plays: [],
      highlights: [{ kind: "save", before: 8, at: 9.25, after: 10 }],
    };
    await db((sql) => {
      schedule(sql);
      review(sql, "first", 4, []);
      sql.exec(
        `UPDATE hone_jobs SET coverage='{"complete":false,"replay":{"parts":1,"mapped":true}}'`,
      );
    });
    const snapshot = await ranking();
    const publish = () =>
      db((sql) => {
        sql.exec(
          "UPDATE hone_studies SET status='ready',lessons=? WHERE source='game-job-first'",
          JSON.stringify(lessons),
        );
      });
    await publish();
    const current = await read();
    const skater = card(current, "highlight", undefined, "skater");
    const net = card(current, "highlight", undefined, "goalie");
    expect(skater.id).not.toBe(net.id);
    expect(skater.samples[0]?.jump).toMatchObject({
      kind: "replay",
      at: 9.25,
      id: "game-job-first",
    });
    expect(net.samples[0]?.count).toBeUndefined();
    expect(current.evidence).toMatchObject({
      team: [],
      personal: [],
      players: [],
    });
    const chosen = await write(player, pick(current, skater));
    expect(chosen.learning?.personal?.baseline.game).toBe("first");
    expect(await ranking()).toEqual(snapshot);
    await db((sql) => {
      sql.exec("UPDATE hone_jobs SET active=0");
    });
    expect((await read()).learning).toBeUndefined();
    await db((sql) => {
      sql.exec("UPDATE hone_jobs SET active=1");
    });
    await publish();
    const replacement = await read();
    expect(card(replacement, "highlight", undefined, "skater").id).not.toBe(
      skater.id,
    );
    expect(replacement.learning?.personal).toBeUndefined();
    await expect(write(player, pick(chosen, skater))).rejects.toThrow(
      /changed/,
    );
  });
});
