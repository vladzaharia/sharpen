import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { applyFocus, learningState } from "../src/team/coaching/learning";
import {
  lessonSession,
  lessonWorkout,
} from "../src/team/coaching/lesson-session";
import {
  highlightLesson,
  type Lesson,
  playLesson,
  topicLesson,
} from "../src/team/coaching/lessons";
import { applyPractice } from "../src/team/coaching/practice";
import type { PracticeChange } from "../src/team/coaching/practice-api";
import { goalieCounters } from "../src/team/coaching/reads";
import {
  type HighlightKind,
  highlightNames,
} from "../src/team/coaching/replay-highlights";
import { type Metric, topics } from "../src/team/coaching/topics";
import { honeView } from "../src/team/coaching/view";
import { teamModule } from "../src/team/module";
import { exerciseIds } from "../src/training/away/catalog";
import { workouts } from "../src/training/away/presets";
import { routine } from "../src/training/away/session";
import { peakRating } from "../src/training/platform";
import { activity, ratingFor } from "../src/training/practice";
import { quickSessions } from "../src/training/sessions";
import {
  fitsSession,
  goaliePace,
  goalieSessionPace,
  smallArea,
  summaries,
  validSetup,
} from "../src/training/summary";
import { guildId, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

afterEach(() => expect(outbound).not.toHaveBeenCalled());

function verify(lesson: Lesson | undefined) {
  expect.assert(lesson);
  const { i, count, net, detail } = lesson.ice;
  const plan = lessonSession(lesson);
  expect.assert(plan);
  const { drills, setup, work, rating, title } = plan;
  const name = `${i}.${detail} · ${title}`;
  expect(title.trim()).toBeTruthy();
  expect(drills, name).toContain(i);
  expect([2, 3], name).toContain(drills.length);
  expect(new Set(drills).size, name).toBe(drills.length);
  expect(setup, name).toMatchObject({
    people: count,
    goalie: net,
    small: drills.every(smallArea),
    minutes: work + 4,
  });
  expect(
    drills.every((d) => fitsSession(d, setup)),
    name,
  ).toBe(true);
  const steps = drills.map((d) => activity(d, setup.people, setup.goalie));
  expect(work, name).toBe(steps.reduce((sum, step) => sum + step.minutes, 0));
  const ratings = steps.map(ratingFor);
  expect(ratings[0]?.difficulty, name).toBe(1);
  expect(rating, name).toEqual(peakRating(ratings));
  expect(rating.difficulty, name).toBeLessThanOrEqual(
    Math.max(2, ratingFor(activity(i, count, net)).difficulty),
  );
  if (net) {
    expect(goalieSessionPace(drills), name).toBe(goaliePace(i));
    expect(
      steps.every((x) => x.gear.includes("full goalie gear")),
      name,
    ).toBe(true);
  }

  const target = exerciseIds[lesson.away];
  expect.assert(target);
  const role = net ? "goalie" : "skater";
  const options = workouts.filter(
    (w) => w.role === role && w.exercises.includes(target),
  );
  const key = lessonWorkout(lesson);
  expect.assert(key);
  expect(
    options.map((w) => w.id),
    name,
  ).toContain(key);
  const workout = routine(key);
  expect.assert(workout);
  expect(
    workout.moves.every((x) => x.role === role && x.place !== "Gym"),
    name,
  ).toBe(true);
  expect(
    workout.moves.some((x) => x.id === target),
    name,
  ).toBe(true);
  for (const option of options) {
    const other = routine(option.id);
    expect.assert(other);
    if (other.moves.every((x) => x.equipment === "None"))
      expect(
        workout.moves.every((x) => x.equipment === "None"),
        name,
      ).toBe(true);
    expect(workout.rating.difficulty, name).toBeLessThanOrEqual(
      other.rating.difficulty,
    );
  }
  return plan;
}

const play = (drill: number, count: number) =>
  playLesson({ drill, count, cue: "Private cue", rep: "Private check" });

describe("Focused practice", () => {
  it("covers every reviewed decision and its distinct goalie counters", () => {
    for (const key of Object.keys(topics) as Metric[]) {
      verify(topicLesson(key));
      if (goalieCounters[key]) verify(topicLesson(key, true));
    }
  });

  it("covers the skater and supported goalie readings of video moments", () => {
    for (const kind of Object.keys(highlightNames) as HighlightKind[]) {
      verify(highlightLesson(kind));
      const keeper = highlightLesson(kind, true);
      if (keeper) verify(keeper);
    }
  });

  it("uses the authored group for every eligible archive setup, including drill zero", () => {
    for (const i of summaries.keys())
      for (const count of [1, 2, 3]) {
        if (!validSetup(i, count, false)) continue;
        const plan = verify(play(i, count));
        expect(JSON.stringify(plan)).not.toContain("Private");
      }
  });

  it("builds from a stationary return to a moving bank, or uses a real partner", () => {
    const solo = verify(play(2, 1));
    expect(solo.drills).toEqual([14, 15, 2]);
    expect(activity(2, 1, false).title).toBe("Catch a bank in stride");
    const pair = verify(topicLesson("touch"));
    expect(pair).toEqual(quickSessions[4]);
    expect(pair.drills).toEqual([2, 24, 0]);
    expect(activity(2, 2, false).roles).toEqual(["Receive", "Feed"]);
  });

  it("separates a solo shot from finishing a pass and a solo carry from timing blue", () => {
    expect(verify(highlightLesson("shot")).drills).toEqual([12, 6]);
    expect(verify(topicLesson("finish")).drills).toEqual([2, 6]);
    expect(verify(play(0, 1)).drills).toEqual([4, 0]);
    expect(verify(topicLesson("offside")).drills).toEqual([2, 36, 0]);
    expect(verify(highlightLesson("rush")).drills).toEqual([2, 0, 27]);
  });

  it("keeps both outlets and the distinction between one and two callers", () => {
    const exit = verify(topicLesson("press2"));
    expect(exit.drills).toEqual([8, 3, 1]);
    expect(activity(1, exit.setup.people, false).roles).toEqual([
      "Retrieve",
      "Low option",
      "Wall option",
    ]);
    expect(verify(topicLesson("change")).drills).toEqual([5, 38]);
    expect(activity(38, 2, false).roles).toEqual(["Change", "Call both"]);
    expect(verify(play(38, 3)).setup.people).toBe(3);
    expect(activity(38, 3, false).roles).toHaveLength(3);
  });

  it("uses the same catalog slot for low passing and post movement without mixing roles", () => {
    expect(verify(play(7, 3)).drills).toEqual([12, 7]);
    expect(activity(7, 3, false).title).toBe("Pass from below the net");
    expect(verify(topicLesson("scout3", true)).drills).toEqual([40, 46, 7]);
    expect(activity(7, 3, true).title).toBe("Post to angle");
  });

  it("adds traffic without a shot and builds up to the second save separately", () => {
    expect(verify(topicLesson("scout2", true)).drills).toEqual([45, 48]);
    expect(verify(highlightLesson("rush", true)).drills).toEqual([28, 45, 47]);
    expect(verify(topicLesson("hold"))).toEqual(quickSessions[18]);
    expect(verify(topicLesson("scout6", true)).drills).toEqual([44, 30]);
    expect(verify(topicLesson("goalieSet")).drills).toEqual([45, 7, 31]);
    expect(verify(topicLesson("reset")).drills).toEqual([45, 30, 51]);
  });

  it("does not leak an edit into another suggestion or a shared preset", () => {
    for (const lesson of [topicLesson("touch"), topicLesson("support")]) {
      expect.assert(lesson);
      const original = verify(lesson);
      const edit = lessonSession(lesson);
      expect.assert(edit);
      expect(edit.drills).not.toBe(original.drills);
      expect(edit.setup).not.toBe(original.setup);
      expect(edit.rating).not.toBe(original.rating);
      edit.drills.reverse();
      edit.setup.minutes = 100;
      expect(lessonSession(lesson)).toEqual(original);
    }
    expect(quickSessions[4]?.drills).toEqual([2, 24, 0]);
  });

  it("does not fill an unassigned but valid goalie setup with a generic session", () => {
    expect(validSetup(7, 2, true)).toBe(true);
    expect(
      lessonSession({ ice: { i: 7, count: 2, net: true, detail: "2g" } }),
    ).toBeUndefined();
  });

  it("refuses stale group codes, impossible setups, unknown drills and mismatched exercises", () => {
    const lesson = topicLesson("touch");
    expect.assert(lesson);
    for (const change of [
      { i: -1 },
      { i: 999 },
      { i: 1.5 },
      { i: 31 },
      { count: 0 },
      { count: 3 },
      { detail: "2g" },
      { detail: "02s" },
      { net: true, detail: "2g" },
    ]) {
      const stale = { ...lesson, ice: { ...lesson.ice, ...change } };
      expect(lessonSession(stale)).toBeUndefined();
      expect(lessonWorkout(stale)).toBeUndefined();
    }
    for (const away of [
      -1,
      1.5,
      exerciseIds.length,
      exerciseIds.indexOf("wide-squat"),
    ])
      expect(lessonWorkout({ ...lesson, away })).toBeUndefined();
  });
});

describe("Focus completion in the Workshop", () => {
  let restore = () => {};
  beforeAll(() => {
    restore = useTeamModule(teamModule);
  });
  afterAll(() => restore());

  it.each(["touch", "reset"] as const)(
    "credits the exact %s setup and a finished preset only",
    (key) =>
      runInDurableObject(workshop(), (_, { storage }) => {
        const { sql } = storage;
        seedTeam(sql, "t");
        sql.exec(
          "INSERT INTO profiles(discord_id,person_id,roles) VALUES('a','t-a','[]')",
        );
        sql.exec(
          "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
        );
        const actor = {
          guildId,
          teamId: "t",
          userId: "a",
          personId: "t-a",
          staff: false,
          admin: false,
          review: false,
          now: 1800000000,
          priorities: [],
        };
        const data = honeView(sql, actor);
        const sample = { hits: 1, seen: 2, unclear: 0 };
        data.evidence = {
          personal: [
            {
              key,
              ...sample,
              games: [
                {
                  id: "a-game",
                  title: "Practice",
                  at: actor.now - 60,
                  ...sample,
                  clips: [],
                },
              ],
            },
          ],
          team: [],
          scouts: [],
          matchups: [],
          players: [],
        };
        data.learning = learningState(sql, actor, data);
        const card = data.learning?.cards[0];
        expect.assert(card);
        const plan = lessonSession(card.lesson);
        const id = lessonWorkout(card.lesson);
        expect.assert(plan && id);
        const workout = routine(id);
        expect.assert(workout);
        storage.transactionSync(() =>
          applyFocus(sql, actor, data, {
            id: card.id,
            version: data.learning?.version,
          }),
        );
        function record(change: PracticeChange) {
          actor.now++;
          data.practice = storage.transactionSync(() =>
            applyPractice(sql, actor, data.practice.revision, change),
          );
        }
        const progress = () =>
          learningState(sql, actor, data)?.personal?.practice;
        const { drills, setup, work } = plan;
        record({ op: "edit", drills, setup, participants: [] });
        expect(data.practice.plan).toEqual({
          ...setup,
          drills,
          participants: [],
        });
        // A bank with no passer or a solo reset does not finish a group task.
        const { start, ice } = card.lesson;
        record({
          op: "complete",
          drills: [start?.i ?? ice.i],
          people: 1,
          goalie: ice.net,
        });
        expect(progress()).toEqual({
          ice: 0,
          away: 0,
          ...(start && { solo: 1 }),
        });
        record({
          op: "complete",
          drills,
          people: setup.people,
          goalie: setup.goalie,
        });
        expect(data.practice.log[0]?.minutes).toBe(work);
        record({ op: "strength", move: "start", key: id });
        for (const step of workout.sets) {
          if (step === workout.sets.at(-1))
            expect(progress()).toMatchObject({ ice: 1, away: 0 });
          record({ op: "strength", move: "set", key: id });
        }
        expect(progress()).toEqual({
          ice: 1,
          away: 1,
          ...(start && { solo: 1 }),
        });
        expect(data.practice.shared).toEqual([]);
      }),
  );
});
