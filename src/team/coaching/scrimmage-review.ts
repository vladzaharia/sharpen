import { filmClock } from "../film-facts";
import type { Learning } from "./learning-types";
import {
  type ScrimmageResource,
  scrimmageResources,
} from "./scrimmage-resources";
import { onIceJerseys, reportedShift, type Scrimmage } from "./scrimmage-types";

export function scoring(session: Scrimmage) {
  let us = 0,
    them = 0;
  const goals = [...session.goals]
    .sort((a, b) => a.at - b.at)
    .map(({ forTeam, ...goal }) => {
      if (forTeam) us++;
      else them++;
      return {
        ...goal,
        onIce: onIceJerseys(session, goal.onIce),
        forTeam,
        title: `${us}–${them}`,
        detail: forTeam ? "For" : "Against",
      };
    });
  return { goals, score: `${us}–${them}` };
}

// Only the time and score come from the goal chart. Never award a goal or
// assign a mistake to the skater in a nearby teaching example.
export function teamStory(session: Scrimmage) {
  const { goals, score } = scoring(session);
  const first = goals[0];
  if (!first) return { score, text: "No goals were recorded." };
  const name = (ours: boolean) => (ours ? "Your team" : session.opponent);
  const time = (at: number) => filmClock(Math.floor(at));
  let margin = 0;
  let tie = -1;
  for (const [i, goal] of goals.entries()) {
    margin += goal.forTeam ? 1 : -1;
    if (margin === 0) tie = i;
  }
  const equalizer = goals[tie];
  const lead = goals[tie + 1];
  if (equalizer && !lead) {
    return {
      score,
      at: equalizer.at,
      text: `${name(equalizer.forTeam)} tied it ${score} at ${time(equalizer.at)} with ${filmClock(session.endsAt - session.startsAt - equalizer.at)} left.`,
    };
  }
  if (equalizer && lead) {
    const opener = `${name(equalizer.forTeam)} tied it ${equalizer.title} at ${time(equalizer.at)}.`;
    const after = goals.slice(tie + 1);
    const rest =
      after.length > 1 && after.every((g) => g.forTeam === lead.forTeam)
        ? ` and scored the last ${after.length} goals`
        : "";
    return {
      score,
      at: lead.at,
      text: `${opener} ${name(lead.forTeam)} took the lead at ${time(lead.at)}${rest}.`,
    };
  }
  const reply = goals.find((g) => g.forTeam !== first.forTeam);
  const opener = `${name(first.forTeam)} opened the scoring at ${time(first.at)}.`;
  if (reply) {
    return {
      score,
      at: reply.at,
      text: `${opener} ${name(reply.forTeam)} answered at ${time(reply.at)} to make it ${reply.title}.`,
    };
  }
  const next = goals[1];
  return {
    score,
    at: first.at,
    text: next
      ? `${opener} The next goal came ${filmClock(next.at - first.at)} later at ${time(next.at)}.`
      : `${name(first.forTeam)} scored the only goal at ${time(first.at)}.`,
  };
}

export function teamExamples(
  session: Scrimmage,
  guide?: Learning,
  // Only supplied for a dated player review with a confirmed link.
  linkedNumber?: number,
) {
  const items = scrimmageResources(session, guide);
  if (linkedNumber !== undefined) {
    for (const item of items)
      item.shift = reportedShift(session, linkedNumber, item.jump.at);
  }
  const story = teamStory(session);
  const plays = items
    .filter((i) => i.card.source === "play" && i.card.scene)
    .sort((a, b) => a.jump.at - b.jump.at);
  const pivot = story.at;
  const nearby =
    pivot === undefined
      ? undefined
      : plays
          .filter(
            ({ jump }) =>
              jump.start !== undefined &&
              jump.start <= pivot &&
              Math.abs(jump.at - pivot) <= 6,
          )
          .sort(
            (a, b) => Math.abs(a.jump.at - pivot) - Math.abs(b.jump.at - pivot),
          )[0];
  const during =
    linkedNumber !== undefined
      ? items.filter((i) => i.shift !== undefined)
      : [];
  const lead =
    during.find((i) => i.card.scene) ??
    during[0] ??
    nearby ??
    plays[0] ??
    items[0];
  return { story, items, during, lead };
}

// Present one authored teaching point on different dates. Counting clips
// alone would let a long replay outweigh a theme across several sessions.
export function comparePlays(sessions: Scrimmage[], guide?: Learning) {
  const themes = new Map<
    string,
    { session: Scrimmage; item: ScrimmageResource }[]
  >();
  for (const session of [...sessions].sort((a, b) => b.startsAt - a.startsAt)) {
    const items = scrimmageResources(session, guide).sort(
      (a, b) => a.jump.at - b.jump.at,
    );
    for (const item of items) {
      const { scene, source, lesson } = item.card;
      if (source !== "play" || !scene?.focus.trim()) continue;
      const topic = `${lesson.ice.i}/${scene.focus}`;
      const rows = themes.get(topic) ?? [];
      if (rows.some((r) => r.session.date === session.date)) continue;
      rows.push({ session, item });
      themes.set(topic, rows);
    }
  }
  const matches = [...themes.values()].sort((a, b) => b.length - a.length)[0];
  const focus = matches?.[0]?.item.card.scene?.focus;
  if (matches && matches.length > 1 && focus) return { focus, matches };
}
