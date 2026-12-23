import { decisionExample } from "../../../src/team/coaching/practice-reads";
import { goalieCounters } from "../../../src/team/coaching/reads";
import {
  type ClipMarker,
  type Finding,
  isRisk,
  type Metric,
  topics,
} from "../../../src/team/coaching/topics";
import type { HoneData } from "../../../src/team/coaching/view";
import { motion } from "../../../src/training/motion";
import type { Moment } from "./replay/moments";
import type { Subject, Surface } from "./review/model";

export type Read = { finding: Finding; subject: Subject; game?: string };

/** A film can stand on the page only when its stretch is known. */
export type Shown = { film: string; moment: Moment; at: number; vs: string };

export function role(key: Metric) {
  return motion[topics[key].scheme]?.show.role.replace(/^[A-Z0-9]+ · /, "");
}

function moment(
  finding: Finding,
  clip: ClipMarker,
  goalie: boolean,
): Moment | undefined {
  if (!clip.replay) return;
  const { hits, seen, unclear, key } = finding;
  return {
    id: `${clip.id}/${key}`,
    key,
    start: clip.replay.start,
    end: clip.replay.end,
    scope: "",
    matched: clip.matched,
    goalie,
    hits,
    seen,
    unclear,
    clip: clip.id,
    ...(clip.stills && { stills: clip.stills }),
    decision: clip.at,
    ...(clip.print && { print: clip.print }),
    ...(clip.sequence && { sequence: clip.sequence }),
  };
}

/** The clip that shows the habit best, and the film it is on. */
export function shownOf({ finding, game }: Read): Shown | undefined {
  const example = decisionExample(finding, game);
  if (!example) return;
  const { clip, row } = example;
  const own = moment(finding, clip, topics[finding.key].kind === "goalie");
  return (
    own && {
      film: clip.reel ?? clip.id,
      moment: own,
      at: row.at,
      vs: row.title,
    }
  );
}

/** The other clips of a habit, the newest game first. */
export function seenOf({ finding, game }: Read, most = 4): Shown[] {
  return finding.games
    .filter((row) => !game || row.id === game)
    .flatMap((row) =>
      row.clips.flatMap((clip) => {
        const own = moment(finding, clip, false);
        return own && clip.matched
          ? [
              {
                film: clip.reel ?? clip.id,
                moment: own,
                at: row.at,
                vs: row.title,
              },
            ]
          : [];
      }),
    )
    .slice(0, most);
}

export type Weigh = {
  key: Metric;
  name: string;
  ours: Finding;
  team: Finding;
  /** Who does it better, when one of them does. */
  lead?: "ours" | "team";
};

/** One line's plays against this club beside those of the whole team. */
export function weigh(ours: Finding[], team: Finding[]): Weigh[] {
  return ours.flatMap((own) => {
    const all = team.find((f) => f.key === own.key);
    if (!all?.seen || !own.seen) return [];
    const by =
      (own.hits / own.seen - all.hits / all.seen) * (isRisk(own.key) ? -1 : 1);
    return [
      {
        key: own.key,
        name: topics[own.key].name,
        ours: own,
        team: all,
        ...(by !== 0 && {
          lead: by > 0 ? ("ours" as const) : ("team" as const),
        }),
      },
    ];
  });
}

/** The skaters of one line by their sweaters, or nothing when one is unknown. */
export function sweaters(data: HoneData, ids: readonly string[]) {
  return ids.flatMap((id) => {
    const player = data.practice.roster.find((p) => p.id === id);
    return player ? [player] : [];
  });
}

/** What the final score says, ours first. */
export function result([us, them]: readonly [number, number]) {
  const word = us > them ? "Won" : us < them ? "Lost" : "Tied";
  return `${word} ${us}–${them}`;
}

/** The part a goalie has in a habit of the other club. */
export const keeperOf = ({ finding, subject }: Read) =>
  subject.kind === "scout" && finding.hits
    ? goalieCounters[finding.key]
    : undefined;

/** The one the reader is on: a stale choice falls back to the first. */
export const chosen = (items: readonly Read[], key?: Metric | null) =>
  items.find((read) => read.finding.key === key) ?? items[0];

/** The next opponent first, or else the one that was met last. */
export function firstOpponent(data: Surface["data"], ids: readonly string[]) {
  return ids.find((id) => id === data.next?.opponent) ?? ids[0];
}
