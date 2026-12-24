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
import type { PracticeChange } from "../src/team/coaching/practice-api";
import { coachingPanel } from "../src/team/coaching/service";
import { honeView } from "../src/team/coaching/view";
import { teamModule } from "../src/team/module";
import { type ExerciseId, exerciseIds } from "../src/training/away/catalog";
import { planKey } from "../src/training/away/session";
import type { WorkoutLog } from "../src/training/away/workout";
import { guildId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const since = Date.UTC(2030, 0, 15, 20) / 1000;
const player = {
  guildId,
  teamId: "t",
  userId: "a",
  personId: "t-a",
  staff: false,
  admin: false,
  review: false,
  now: since,
};
const db = <T>(fn: (storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage));
const exercise = "split-squat";
const preset = "lateral-drive";

beforeEach(async () => {
  await db((storage) => {
    const { sql } = storage;
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES('a','t-a','[]')",
    );
    const date = "2030-01-13";
    sql.exec(
      "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
      date,
      JSON.stringify(scrimmageFixture(date)),
    );
    sql.exec(
      "UPDATE hone_studies SET status='ready',lessons=? WHERE source=?",
      JSON.stringify({
        plays: [],
        highlights: [{ kind: "goal", before: 29, at: 30, after: 31 }],
      }),
      `scrimmage-${date}`,
    );
    const guide = honeView(sql, player).learning;
    const goal = guide?.cards.find((c) => c.kind === "goal");
    expect.assert(goal);
    expect(exerciseIds[goal.lesson.away]).toBe(exercise);
    coachingPanel(storage, player, {
      action: "focus",
      version: guide?.version,
      id: goal.id,
      requestId: crypto.randomUUID(),
    });
  });
});

function train(
  change: PracticeChange,
  seconds = 1,
  requestId = crypto.randomUUID(),
) {
  return db((storage) => {
    const actor = { ...player, now: since + seconds };
    const data = coachingPanel(storage, actor, {
      action: "practice",
      change,
      revision: honeView(storage.sql, actor).practice.revision,
      requestId,
    });
    if (!("practice" in data)) throw new Error("Expected the player view");
    return data;
  });
}
const check = (key: string, id: ExerciseId, set = 0) =>
  train({
    op: "workout",
    move: "check",
    key,
    exercise: id,
    set,
    dose: { value: 5 },
  });
const finish = (key: string) =>
  ({ op: "workout", move: "finish", key }) as const;

// Replay stored sessions independently of the current workout catalog.
function restoredCredit(log: WorkoutLog[]) {
  return db(({ sql }) => {
    sql.exec(
      "INSERT INTO hone_practice(team_id,owner,staff,revision,data) VALUES('t','a',0,1,?)",
      JSON.stringify({
        favorites: [],
        plan: null,
        log: [],
        strength: { saved: [], log },
      }),
    );
    return honeView(sql, { ...player, now: since + 60 }).learning?.personal
      ?.practice?.away;
  });
}

describe("TrainAway credit for a private scrimmage focus", () => {
  it("excludes a skipped movement when the player finishes a preset early", async () => {
    await train({ op: "strength", move: "start", key: preset });
    await check(preset, "hip-hinge");
    const data = await train(finish(preset));
    const entry = data.practice.strength?.log[0];
    expect(entry?.key).toBe(preset);
    expect(entry?.sheet?.lines.map((l) => l.id)).toEqual(["hip-hinge"]);
    expect(data.learning?.personal?.practice).toEqual({ ice: 0, away: 0 });
  });

  it("counts one completed set in a reordered custom workout and forgets the credit with its log", async () => {
    const key = planKey(["squat", exercise]);
    expect.assert(key);
    await train({ op: "strength", move: "start", key });
    const reordered = await train({
      op: "workout",
      move: "earlier",
      key,
      exercise,
    });
    const current = reordered.practice.strength?.active?.key;
    expect.assert(current);
    const active = await check(current, exercise, 1);
    expect(active.learning?.personal?.practice?.away).toBe(0);
    const done = await train(finish(current));
    const entry = done.practice.strength?.log[0];
    expect.assert(entry);
    expect(entry.sheet?.lines).toMatchObject([
      { id: exercise, sets: [{ order: 1 }] },
    ]);
    expect(done.learning?.personal?.practice?.away).toBe(1);
    const forgotten = await train(
      { op: "strength", move: "forget", key: entry.id },
      2,
    );
    expect(forgotten.learning?.personal?.practice?.away).toBe(0);
  });

  it("does not credit a checked movement removed before finishing", async () => {
    await train({ op: "strength", move: "start", key: preset });
    await check(preset, exercise);
    await check(preset, "hip-hinge");
    const removed = await train({
      op: "workout",
      move: "remove",
      key: preset,
      exercise,
    });
    const key = removed.practice.strength?.active?.key;
    expect.assert(key);
    const data = await train(finish(key));
    expect(data.learning?.personal?.practice?.away).toBe(0);
  });

  it("counts a complete workout once across multiple sets, duplicate delivery and eviction", async () => {
    await train({ op: "strength", move: "start", key: exercise });
    await check(exercise, exercise);
    await check(exercise, exercise, 1);
    const request = crypto.randomUUID();
    await train(finish(exercise), 2, request);
    await evictDurableObject(workshop());
    const data = await train(finish(exercise), 3, request);
    expect(data.practice.strength?.log).toHaveLength(1);
    expect(data.learning?.personal?.practice).toEqual({ ice: 0, away: 1 });
  });

  it("credits a custom snapshot even when its key no longer resolves", async () => {
    const entry: WorkoutLog = {
      id: "custom",
      key: "retired-routine",
      at: since + 1,
      started: since - 60,
      sheet: {
        name: "Custom",
        lines: [
          { id: "squat", rest: 30, sets: [{ value: 8, order: 2 }] },
          { id: exercise, rest: 45, sets: [{ value: 5, order: 1 }] },
        ],
      },
    };
    expect(await restoredCredit([entry])).toBe(1);
  });

  it("ignores an unchecked target even if the preset includes it", async () => {
    expect(
      await restoredCredit([
        {
          id: "unchecked",
          key: preset,
          at: since + 1,
          sheet: {
            name: "Custom",
            lines: [
              { id: exercise, rest: 30, sets: [{ value: 5 }] },
              { id: "squat", rest: 30, sets: [{ value: 8, order: 1 }] },
            ],
          },
        },
      ]),
    ).toBe(0);
  });

  it("keeps known sheetless completions strictly after the focus, even in the same second as each other", async () => {
    const key = planKey(["squat", exercise]);
    expect.assert(key);
    const at = since + 1;
    expect(
      await restoredCredit([
        { id: "single", at, key: exercise },
        { id: "preset", at, key: preset },
        { id: "custom", at, key },
        { id: "earlier", at: since - 1, key: exercise },
        { id: "equal", at: since, key },
        { id: "other", at, key: "squat" },
        { id: "unknown", at, key: "retired-routine" },
      ]),
    ).toBe(3);
  });
});

describe("The team's timezone", () => {
  it("goes with the page's data", async () => {
    await db((storage) => {
      storage.kv.put("settings", { timeZone: "America/New_York" });
      const data = coachingPanel(storage, player);
      expect(data).toMatchObject({ timeZone: "America/New_York" });
    });
  });
});
