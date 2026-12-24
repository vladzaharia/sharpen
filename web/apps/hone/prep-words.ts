import { decisionExample } from "../../../src/team/coaching/practice-reads";
import {
  benchCall,
  callsFor,
  competitive,
  forGame,
  goalieCounters,
  groupFindings,
  places,
  sharedCounters,
} from "../../../src/team/coaching/reads";
import {
  type ClipMarker,
  type Finding,
  isRisk,
  type Metric,
  type ScoutProfile,
  topics,
} from "../../../src/team/coaching/topics";
import type { HoneData, HoneGame } from "../../../src/team/coaching/view";
import { slotKind, slotLine, slotTitle } from "../../../src/team/lineup-slots";
import { hubNames } from "../../../src/team/smartmatch/reasons";
import { motion } from "../../../src/training/motion";
import { dayLabel } from "../../team/format";
import { answerWords } from "./replay/answer-words";
import type { Moment } from "./replay/moments";
import { matchup, type Subject, type Surface, unitName } from "./review/model";

export type Read = { finding: Finding; subject: Subject; game?: string };

/** A film can stand on the page only when its stretch is known. */
export type Shown = { film: string; moment: Moment; at: number; vs: string };

export function role(key: Metric) {
  return motion[topics[key].scheme]?.show.role.replace(/^[A-Z0-9]+ · /, "");
}

/** For whom a call is, in a word that is read at a glance. */
export function place(key: Metric) {
  const focus = motion[topics[key].scheme]?.show.focus ?? "";
  const word = {
    W: "Wing",
    D: "Defense",
    F: "Forecheck",
    G: "Goalie",
    C: "Center",
  }[focus.charAt(0)];
  return word ?? role(key) ?? topics[key].name;
}

/** The words of the choices. Only two calls for one place are numbered. */
export function picks(items: readonly Read[]) {
  const words = items.map((item) => place(item.finding.key));
  return words.map((word, i) =>
    words.indexOf(word) === words.lastIndexOf(word)
      ? word
      : `${word} ${words.slice(0, i + 1).filter((w) => w === word).length}`,
  );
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

/** Where "What to do" leads: the play drawn on the film, else the drill. A
 * well played clip has nothing drawn, and so no switch back either. */
export function whatToDo(shown: Shown | undefined, drilled: boolean) {
  if (shown && answerWords(shown.moment, shown.moment.goalie).play)
    return "do" as const;
  return drilled ? ("drill" as const) : undefined;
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

type Player = HoneData["practice"]["roster"][number];
/** Where a skater stands for a faceoff: the center at the dot, a wing on each
 * side, the pair behind them, and whoever is left at the back. */
export const spots = ["C", "LW", "RW", "LD", "RD", "back"] as const;
export type Spot = (typeof spots)[number];
export type Out = {
  /** What the lineup calls these skaters, else their names. */
  name: string;
  /** Said in full, for whoever does not see the sweaters. */
  full: string;
  at: { player: Player; short: string; spot: Spot }[];
};

const first = (name: string) => name.trim().split(/\s+/)[0] ?? "";
const spotOf = (slot: string): Spot | undefined =>
  slotKind(slot) === "pair"
    ? slot.endsWith("L")
      ? "LD"
      : "RD"
    : slot.endsWith("C")
      ? "C"
      : slot.endsWith("W1")
        ? "LW"
        : slot.endsWith("W2")
          ? "RW"
          : undefined;

/** Skaters who were out together, each in the place of a faceoff. The lineup
 * says who plays where; without it they fill the places in turn. */
export function out(data: HoneData, ids: readonly string[]): Out {
  const { roster } = data.practice;
  const players = sweaters(data, ids);
  const labels =
    data.draft &&
    hubNames(data.draft, data.team, data.next?.id, data.draftRoster);
  const slots = new Map(
    players.flatMap((p) => {
      const found = [...(labels ?? [])].find(
        ([, name]) => name === p.name || name === `#${p.number} ${p.name}`,
      );
      return found ? [[p.id, found[0]] as const] : [];
    }),
  );
  const [slot] = slots.values();
  const together =
    slot &&
    slots.size === players.length &&
    [...slots.values()].every(
      (s) => slotKind(s) === slotKind(slot) && slotLine(s) === slotLine(slot),
    ) &&
    [...(labels ?? [])].filter(
      ([s]) => slotKind(s) === slotKind(slot) && slotLine(s) === slotLine(slot),
    ).length === players.length;
  const free = new Set<Spot>(
    players.length === 2 ? ["LD", "RD", ...spots] : spots,
  );
  const known = new Map(
    players.flatMap((p) => {
      const spot = spotOf(slots.get(p.id) ?? "");
      return spot && free.delete(spot) ? [[p.id, spot] as const] : [];
    }),
  );
  const at = players.map((player) => {
    const spot = known.get(player.id) ?? [...free][0] ?? "back";
    free.delete(spot);
    const short = first(player.name);
    const alone =
      roster.filter((other) => first(other.name) === short).length === 1;
    return { player, short: alone ? short : player.name, spot };
  });
  return {
    name: together ? slotTitle(slot) : at.map((p) => p.short).join(" · "),
    full: players.map((p) => p.name).join(", "),
    at,
  };
}

/** Our lines with a name, each with what it did in the habit that is open. */
export function linesOf(data: HoneData, { finding, subject, game }: Read) {
  if (subject.kind !== "matchup" || subject.unit) return [];
  return (matchup(data, subject.id)?.units ?? []).flatMap((unit) => {
    const { players } = unit;
    if (!unitName(data, players)) return [];
    const found = forGame(unit.findings, game).find(
      (f) => f.key === finding.key && f.seen,
    );
    return [
      {
        ...out(data, players),
        players,
        found,
        subject: { ...subject, unit: players },
      },
    ];
  });
}

/** What the final score says, ours first. */
export function result([us, them]: readonly [number, number]) {
  const word = us > them ? "Won" : us < them ? "Lost" : "Tied";
  return `${word} ${us}–${them}`;
}

/** The day a game is on: past six days a weekday alone reads as this week. */
export function gameDay(startsAt: number, now: number, timeZone?: string) {
  const day = dayLabel(startsAt, Date.now() / 1000, timeZone);
  return startsAt - now > 6 * 86400 ? day : day.split(" ")[0];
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

export type Plate = {
  name: string;
  rows: { slot: string; number: string; who: string; on: boolean }[][];
};
/** What a lit number is said to be. */
export const calledOn = "called";

/** The next game's lines as the lineup has them, the ones a call is for lit. */
export function plates(
  data: HoneData,
  key: Metric,
  word = place(key),
): Plate[] {
  const labels =
    data.draft &&
    hubNames(data.draft, data.team, data.next?.id, data.draftRoster);
  if (!labels) return [];
  const lit = (slot: string) => {
    const kind = slotKind(slot);
    const center = slot.endsWith("C");
    return word === "Wing"
      ? kind === "line" && /W\d$/.test(slot)
      : word === "Center"
        ? kind === "line" && center
        : word === "Forecheck" || word === "Forward"
          ? kind === "line"
          : word === "Defense"
            ? kind === "pair"
            : word === "Goalie" && kind === "goal";
  };
  // The center stands between his wings.
  const order = (slot: string) =>
    slot.endsWith("W1") ? 0 : slot.endsWith("C") ? 1 : 2;
  const seats = [...labels]
    .filter(([slot]) => ["line", "pair", "goal"].includes(slotKind(slot)))
    .map(([slot, label]) => {
      const who = label.replace(/^#\S+ /, "");
      const worn =
        /^#(\S+) /.exec(label)?.[1] ??
        data.practice.roster.find((p) => p.name === who)?.number;
      return { slot, number: worn || first(who), who, on: lit(slot) };
    });
  const row = (kind: "line" | "pair" | "goal", n?: number) =>
    seats
      .filter(
        ({ slot }) =>
          slotKind(slot) === kind && (n === undefined || slotLine(slot) === n),
      )
      .sort(
        (a, b) => order(a.slot) - order(b.slot) || a.slot.localeCompare(b.slot),
      );
  const numbers = [
    ...new Set(
      seats
        .filter(({ slot }) => slotKind(slot) !== "goal")
        .map(({ slot }) => slotLine(slot)),
    ),
  ].sort((a, b) => a - b);
  const goal = row("goal");
  return [
    ...numbers.map((n) => ({
      name: row("line", n).length ? `Line ${n}` : `Pair ${n}`,
      rows: [row("line", n), row("pair", n)].filter((r) => r.length),
    })),
    ...(goal.length ? [{ name: "Goalie", rows: [goal] }] : []),
  ];
}

export type Job = {
  place: string;
  say: string;
  who: { number: string; name: string }[];
};
const stands: Record<string, RegExp> = {
  Wing: /wing$/,
  Center: /^Center$/,
  Defense: / D$/,
  Forecheck: /wing$|^Center$/,
  Forward: /wing$|^Center$/,
  Goalie: /goal/i,
};

const placeNames = {
  forward: "Forward",
  defense: "Defense",
  goalie: "Goalie",
} as const;

type Call = { key: Metric; say: string; to?: string };

/** What every place does about one habit of the other club. */
function answers(key: Metric): Map<string, Call> | undefined {
  const own = callsFor(key);
  return (
    own &&
    new Map(
      places.map((at) => {
        const to = placeNames[at];
        const word = at === own.lead ? place(key) : to;
        // A place that is no position, as the passer, is any forward.
        return [word, { key, say: own[at], to: stands[word] ? word : to }];
      }),
    )
  );
}

/** One call for each place the cues of a game have one for. */
function firstCalls(items: readonly Read[]) {
  const found = new Map<string, Call>();
  for (const { finding } of items) {
    const word = place(finding.key);
    if (!found.has(word))
      found.set(word, { key: finding.key, say: benchCall(finding.key) });
  }
  for (const read of items) {
    const keeper = keeperOf(read);
    if (keeper && !found.has("Goalie"))
      found.set("Goalie", { key: read.finding.key, say: keeper.action });
  }
  return found;
}

/** Who does what: one line for each place about the open habit of the other
 * club, else for each place the game has a call for. With the skaters of the
 * reader's published line, else of the first line the reader may see in the
 * lineup. */
export function jobs(
  data: HoneData,
  unit: HoneGame["unit"],
  items: readonly Read[],
  open?: Read,
): Job[] {
  const calls = (open && answers(open.finding.key)) ?? firstCalls(items);
  return [...calls].map(([word, { key, say, to = word }]) => {
    const own = unit.filter((p) => stands[to]?.test(p.position));
    const all = own.length ? [] : plates(data, key, to);
    const line = to === "Goalie" ? all.at(-1) : all[0];
    const who = own.length
      ? own
      : (line?.rows.flat() ?? [])
          .filter((p) => (to === "Goalie" ? line?.name === "Goalie" : p.on))
          .map((p) => ({ name: p.who, number: p.number }));
    return { place: word, say, who };
  });
}

export type Verdict = {
  finding: Finding;
  /** Whether the habit is the other club's. */
  scout: boolean;
  before?: { hits: number; seen: number; at: number };
  /** Whether it moved our way, when there is a game before. */
  better?: boolean;
};

/** Each cue of a played game beside the last game before it that shows it. */
export function verdicts(
  data: HoneData,
  opponent: ScoutProfile | undefined,
  game: HoneGame,
  items: readonly Read[],
): Verdict[] {
  const group = groupFindings(data.evidence);
  // Not the recounted reads: they drop a game of "0 of 3" that was counted.
  const theirs = sharedCounters(opponent);
  return items.map(({ finding, subject }) => {
    const scout = subject.kind === "scout";
    const own = subject.kind === "personal" && data.evidence?.personal;
    const before = (scout ? theirs : own || group)
      .find((f) => f.key === finding.key)
      ?.games.filter(
        (g) =>
          competitive(g) && g.seen && g.at < game.startsAt && g.id !== game.id,
      )
      .toSorted((a, b) => b.at - a.at)[0];
    if (!before) return { finding, scout };
    // Fewer is better for their habits, and for our own slips.
    const down = scout || isRisk(finding.key);
    const rate = (f: { hits: number; seen: number }) =>
      down ? 1 - f.hits / f.seen : f.hits / f.seen;
    return {
      finding,
      scout,
      before,
      // The same share as before is neither better nor a miss.
      ...((rate(finding) !== rate(before) || rate(finding) === 1) && {
        better: rate(finding) > rate(before) || rate(finding) === 1,
      }),
    };
  });
}
