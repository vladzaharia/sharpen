/**
 * What one clip says to the player it shows: what happened, in their own words, and how to
 * play it, drawn from the topic's own play. A finding knows its topic, its outcome and its
 * time. It knows no place on the ice, so the picture is never called their shift.
 */
import { counted } from "../../copy";
import type { Core } from "../../core/module";
import { clubLetters, teamClub } from "../../pictures/club";
import type { PictureSpec } from "../../pictures/spec";
import { cuesOf } from "../../training/cues";
import { drillAt } from "../../training/drills";
import { motion, type Pair, type Scene } from "../../training/motion";
import { type Metric, topics } from "./topics";

/** Whether what the film was read for happened, and what that means for the reader. */
const SAID: Partial<Record<Metric, { yes: string; no: string }>> = {
  onTime: {
    yes: "you waited for the puck at the blue line",
    no: "you went over the blue line early",
  },
  touch: {
    yes: "your first touch kept the puck close",
    no: "your first touch got away from you",
  },
  returning: {
    yes: "you got back between your player and the net",
    no: "a late attacker got inside you",
  },
  change: {
    yes: "your change had cover behind it",
    no: "your change had no cover behind it",
  },
  postSeal: {
    yes: "you sealed the near post in time",
    no: "the near post was open",
  },
  steer: {
    yes: "you turned the rebound wide",
    no: "the rebound stayed in the slot",
  },
  goaliePass: {
    yes: "your pass found a teammate",
    no: "the other team got to your pass",
  },
  goalieSet: {
    yes: "you were set before the shot",
    no: "you were still moving at the shot",
  },
  hold: {
    yes: "you held on to the shot",
    no: "the shot left a rebound",
  },
  reset: {
    yes: "you were set again for the second shot",
    no: "the second shot came before you were set",
  },
  press1: {
    yes: "the puck came out past one forechecker",
    no: "the puck did not come out past one forechecker",
  },
  press2: {
    yes: "the puck came out past two forecheckers",
    no: "the puck did not come out past two forecheckers",
  },
  // The two risks: what was read for is the mistake.
  ownClear: {
    yes: "your clear went all the way down the ice",
    no: "your clear stayed short of icing",
  },
  offside: {
    yes: "you look to be over the blue line before the puck",
    no: "you stayed onside until the puck was in",
  },
  retrieval: {
    yes: "your first pass reached a teammate",
    no: "your first pass did not reach a teammate",
  },
  finish: {
    yes: "your shot was on target",
    no: "your shot was not on target",
  },
  support: {
    yes: "you got open for the first pass",
    no: "you were covered for the first pass",
  },
};

const firstUp = (words: string) =>
  words.charAt(0).toUpperCase() + words.slice(1);

/** "you went over the blue line early", to follow a team's name; the topic's name without one. */
export const happened = (key: Metric, matched: boolean) =>
  SAID[key]?.[matched ? "yes" : "no"] ?? topics[key].name.toLowerCase();

/** The same as a sentence of its own. */
export const happenedAlone = (key: Metric, matched: boolean) =>
  firstUp(happened(key, matched));

/** The first sentence, as a line of its own under a heading: without its full stop. */
export const firstSentence = (words: string) =>
  (words.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? words).replace(/\.$/, "");

const small = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);
/** The mistake a drill is there for and what to do instead, from its two scenes. */
export const mistake = ({ pair }: { pair: Pair }) =>
  `**The mistake:** ${small(pair.avoid.title)}\n**Better:** ${small(pair.show.title)}`;

const clubOf = (core: Core, teamId: string) => {
  const club = teamClub(core, teamId);
  if (club) return club;
  const name = core.storage.sql
    .exec<{ name: string }>("SELECT name FROM teams WHERE id=?", teamId)
    .one().name;
  return { name, short: clubLetters(name) };
};

const pathOf = ({ view, tracks, focus, cones, decision }: Scene) => ({
  view,
  tracks,
  focus,
  cones,
  decision,
});

/** The topic's play the right way, the reader's number on the sweater it teaches. */
export function playPicture(
  core: Core,
  teamId: string,
  key: Metric,
  number?: string,
): PictureSpec | undefined {
  const topic = topics[key];
  const scene = motion[topic.scheme]?.show;
  if (!scene) return;
  return {
    face: "play",
    alt: `How to play it: ${topic.right.toLowerCase()}`,
    data: {
      ...pathOf(scene),
      // One thing to do: the step the play ends in.
      cues: topic.steps.slice(-1),
      number: number ?? "",
      us: clubOf(core, teamId),
    },
  };
}

/** The drill that teaches the topic: its path, its name, and its one mistake. */
export function drillPicture(
  core: Core,
  teamId: string,
  key: Metric,
  number?: string,
): { picture: PictureSpec; words: string } | undefined {
  const i = topics[key].drill;
  const drill = drillAt(i);
  const pair = motion[`d${i}`];
  if (!pair) return;
  return {
    picture: {
      face: "drill",
      alt: `${drill.title}: the path on the ice`,
      data: {
        ...pathOf(pair.show),
        cues: cuesOf(i),
        number: number ?? "",
        stub: { day: "Drill", date: String(drill.minutes), rink: "minutes" },
        us: clubOf(core, teamId),
      },
    },
    words: `### ${drill.title}\n${counted(drill.minutes, "minute")}\n${mistake({ pair })}`,
  };
}
