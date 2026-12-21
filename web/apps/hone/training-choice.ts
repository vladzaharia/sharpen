import { suggestedMoment } from "../../../src/team/coaching/focus-cues";
import type { Opportunity } from "../../../src/team/coaching/learning-types";
import { trainingPosition } from "../../../src/team/coaching/practice-reads";
import {
  briefing,
  forGame,
  groupFindings,
  roleOf,
  teachingSetup,
  teamReads,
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
import { currentFocus } from "./learning";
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
  page: "prep" | "review" | "focus";
  study?: Opportunity;
  suggested?: true;
};

export function assignment(
  data: HoneData,
  staff: boolean,
): Assignment | undefined {
  if (!data.hone || !data.plus) return;
  const { next, last, evidence, reviews } = data;
  const pinned = currentFocus(data, staff);
  if (pinned) {
    const { card: study } = pinned;
    const {
      ice: { i: drill, detail },
      cue,
    } = study.lesson;
    return { page: "focus", study, drill, detail, cue };
  }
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
              prep.source === "scout"
                ? {
                    kind: "scout",
                    id: next.opponent,
                    goalie: !!counter,
                    group: true,
                  }
                : prep.source === "team"
                  ? { kind: "team", group: true }
                  : { kind: "personal" },
          },
          page: "prep",
        };
    } else if (!staff) {
      const recap = prep.recap;
      const detail = recap && coachingSetup(recap.drill);
      if (recap && detail)
        return { drill: recap.drill, detail, cue: prep.cue, page: "prep" };
    }
  }
  const example = suggestedMoment(data, staff);
  const fallback = example && {
    page: "focus" as const,
    study: example,
    drill: example.lesson.ice.i,
    detail: example.lesson.ice.detail,
    cue: example.lesson.cue,
    suggested: true as const,
  };
  if (!last) return fallback;
  const pastRole =
    !staff &&
    (prep?.role ?? (last.kind === "scrimmage" ? "skater" : last.role));
  const observations = staff
    ? teamReads(groupFindings(evidence))
    : evidence?.personal;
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
          subject: staff ? { kind: "team", group: true } : { kind: "personal" },
        },
        page: "review",
      };
  }
  const recap =
    !staff &&
    reviews?.find(
      (r) =>
        r.personId === data.practice.self?.id &&
        r.gameId === last.id &&
        (!pastRole || r.role === pastRole),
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
  return fallback;
}

export function choices(
  data: HoneData,
  staff: boolean,
  position = trainingPosition(data, staff),
) {
  const { plan, priorities, favorites } = data.practice;
  const coach = assignment(data, staff);
  const suggestions: { i: number; x: Activity }[] = [];
  const setup = plan ? { count: plan.people, net: plan.goalie } : undefined;
  const goalie = position === "goalie";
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
