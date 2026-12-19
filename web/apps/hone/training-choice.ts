import { trainingPosition } from "../../../src/team/coaching/practice-reads";
import {
  briefing,
  firstShift,
  forGame,
  roleOf,
  teachingSetup,
} from "../../../src/team/coaching/reads";
import {
  type Finding,
  type Metric,
  topics,
} from "../../../src/team/coaching/topics";
import type { HoneData } from "../../../src/team/coaching/view";
import { type Activity, previewDrill } from "../../../src/training/practice";
import { quickSessions } from "../../../src/training/sessions";
import { fitsSession, summaries } from "../../../src/training/summary";
import type { FilmExample } from "./review/model";

export function setupCode(x: Activity) {
  return `${x.selectedCount}${x.selectedGoalie ? "g" : "s"}`;
}

// A finding names a specific exercise. A saved setup must not change a
// catch into a shot or replace a goaltender's route with a passing drill.
export function coachingSetup(i: number) {
  const demo = previewDrill(i);
  return demo ? setupCode(demo) : undefined;
}

export function drillFor(key: Metric, goalieCounter = false) {
  const setup = teachingSetup(key, goalieCounter);
  if (!setup) return;
  const { i, detail } = setup;
  const x = previewDrill(i, setup);
  if (x) return { i, x, detail };
}

export type Assignment = {
  drill: number;
  detail: string;
  cue: string;
  focus?: Finding;
  example?: FilmExample;
  page: "prep" | "review";
};

export function assignment(
  data: HoneData,
  staff: boolean,
): Assignment | undefined {
  if (!data.hone || !data.plus) return;
  const { next, last, evidence, reviews } = data;
  const prep = briefing(data, staff);
  if (next && prep?.cue) {
    const focus = prep.focus;
    const counter =
      prep.role === "goalie" && focus && topics[focus.key].kind === "scout";
    if (focus) {
      const setup = teachingSetup(focus.key, counter);
      if (setup)
        return {
          drill: setup.i,
          detail: setup.detail,
          cue: prep.cue,
          focus,
          example: {
            name: "film",
            key: focus.key,
            subject:
              topics[focus.key].kind === "scout"
                ? { kind: "scout", id: next.opponent, goalie: !!counter }
                : staff || focus === evidence?.team[0]
                  ? { kind: "team" }
                  : { kind: "personal" },
          },
          page: "prep",
        };
    } else if (!staff) {
      const recap = firstShift(
        next,
        evidence?.personal ?? [],
        reviews ?? [],
      ).recap;
      const detail = recap && coachingSetup(recap.drill);
      if (recap && detail)
        return { drill: recap.drill, detail, cue: prep.cue, page: "prep" };
    }
  }
  if (!last) return;
  const pastRole =
    !staff &&
    (prep?.role ?? (last.kind === "scrimmage" ? "skater" : last.role));
  const observations = staff ? evidence?.team : evidence?.personal;
  const focus = forGame(observations ?? [], last.id).find(
    (f) => !pastRole || roleOf(f) === pastRole,
  );
  if (focus) {
    const setup = teachingSetup(focus.key);
    if (setup)
      return {
        drill: setup.i,
        detail: setup.detail,
        cue: topics[focus.key].action,
        focus,
        example: {
          name: "film",
          key: focus.key,
          game: last.id,
          subject: { kind: staff ? "team" : "personal" },
        },
        page: "review",
      };
  }
  const recap =
    !staff &&
    reviews?.find(
      (r) => r.gameId === last.id && (!pastRole || r.role === pastRole),
    );
  if (recap) {
    const detail = coachingSetup(recap.drill);
    if (detail)
      return {
        drill: recap.drill,
        detail,
        cue: recap.plan.after,
        page: "review",
      };
  }
}

export function choices(data: HoneData, staff: boolean) {
  const { plan, priorities, favorites } = data.practice;
  const coach = assignment(data, staff);
  const suggestions: { i: number; x: Activity }[] = [];
  const setup = plan ? { count: plan.people, net: plan.goalie } : undefined;
  const goalie = trainingPosition(data, staff) === "goalie";
  const fallback = goalie
    ? [29, 28, 7, 30, 31]
    : staff
      ? [24, 1, 5, 2, 0]
      : [8, 16, 14, 12, 9];
  const ordered = new Set([
    ...(plan?.drills ?? []),
    ...(coach ? [coach.drill] : []),
    ...(data.hone && data.plus ? priorities : []),
    ...favorites,
    ...fallback,
    ...summaries.keys(),
  ]);
  for (const i of ordered) {
    const lesson = summaries[i];
    if (!lesson || (plan && !fitsSession(i, plan))) continue;
    if (!plan && !staff && !!goalie !== lesson.goalie && i !== 7) continue;
    const assigned =
      coach?.drill === i
        ? { count: Number(coach.detail[0]), net: coach.detail.endsWith("g") }
        : undefined;
    const x = previewDrill(
      i,
      setup ?? assigned ?? (i === 7 && !staff ? { net: goalie } : undefined),
    );
    if (!x) continue;
    suggestions.push({ i, x });
    if (suggestions.length === 4) break;
  }
  const [lead, ...more] = suggestions;
  // A solo carry does not teach a wing to wait for a teammate. Only pair a
  // read with a matching exercise. Preserve the player's chosen session.
  const paired =
    coach && lead?.i === coach.drill && coach.detail === setupCode(lead.x);
  return { lead, more, coach, paired };
}

export function suggestedSessions(
  data: HoneData,
  staff: boolean,
  { lead }: ReturnType<typeof choices>,
) {
  const { plan, favorites, priorities } = data.practice;
  const number = plan?.people ?? (staff ? 2 : 1);
  const goalie = plan?.goalie ?? lead?.x.selectedGoalie ?? false;
  // Show the groups that fit the ice first. Retain the named order for ties.
  return quickSessions
    .flatMap((item, i) => {
      const { setup, drills } = item;
      if (
        setup.goalie !== goalie ||
        (plan &&
          (setup.people !== plan.people ||
            setup.minutes > plan.minutes ||
            drills.some((d) => !fitsSession(d, plan))))
      )
        return [];
      const weight =
        Number(setup.people === number) * 4 +
        Number(!!lead && drills.includes(lead.i)) * 3 +
        Number(setup.basics) +
        Number(
          data.hone &&
            data.plus &&
            drills.some((id) => priorities.includes(id)),
        ) *
          2 +
        Number(drills.some((id) => favorites.includes(id)));
      return [{ i, item, weight }];
    })
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 2);
}
