import {
  briefing,
  count,
  forGame,
  goalieCounters,
} from "../../../src/team/coaching/reads";
import { type Finding, topics } from "../../../src/team/coaching/topics";
import type {
  HoneData,
  HoneGame,
  Recap,
} from "../../../src/team/coaching/view";
import {
  type Read,
  type Shown,
  type Spot,
  shownOf,
  type Verdict,
  verdicts,
} from "./prep-words";
import type { Subject } from "./review/model";

export type Mine = {
  /** Mine first, then what they do, then what the team works on. */
  items: Read[];
  goalie: boolean;
  /** The film report of the last game. */
  recap?: Recap;
};

/** One habit has one place on the page: the first side that has it keeps it. */
const once = (items: Read[]) =>
  items.filter(
    (item, i) =>
      items.findIndex((other) => other.finding.key === item.finding.key) === i,
  );

/** What one player reads before the game. */
export function mineOf(data: HoneData): Mine {
  const brief = briefing(data, false);
  if (!brief) return { items: [], goalie: false };
  const { focus, source, against, recap } = brief;
  const goalie = brief.role === "goalie";
  const personal: Subject = { kind: "personal" };
  const team: Subject = { kind: "team", group: true };
  const read = (subject: Subject) => (finding: Finding) => ({
    finding,
    subject,
  });
  const theirs = read({
    kind: "scout",
    id: data.next?.opponent ?? "",
    goalie,
    group: true,
  });
  const lead =
    focus && source !== "scout"
      ? [read(source === "personal" ? personal : team)(focus)]
      : [];
  const cues = brief.team
    .filter((f) => f !== focus)
    .slice(0, 3)
    .map(read(team));
  return {
    items: once([...lead, ...against.map(theirs), ...cues]),
    goalie,
    ...(recap && { recap }),
  };
}

/** What one player did in a played game, first what can be set beside the game
 * before it. */
export function playedOf(
  data: HoneData,
  game: HoneGame,
): { items: Read[]; verdicts: Verdict[]; recap?: Recap } {
  const me = data.practice.self?.id;
  const items = forGame(data.evidence?.personal ?? [], game.id).map(
    (finding): Read => ({
      finding,
      subject: { kind: "personal" },
      game: game.id,
    }),
  );
  const known = verdicts(data, undefined, game, items);
  const before = (read: Read) =>
    known.some((v) => v.before && v.finding.key === read.finding.key) ? 0 : 1;
  const recap = data.reviews?.find(
    (r) => r.gameId === game.id && r.personId === me,
  );
  return {
    items: items.toSorted((a, b) => before(a) - before(b)),
    verdicts: known,
    ...(recap && { recap }),
  };
}

/** The clip of a habit, with the answer of whoever reads it. */
export function mineShown(read: Read, goalie: boolean): Shown | undefined {
  const shown = shownOf(read);
  return shown && goalie
    ? { ...shown, moment: { ...shown.moment, goalie } }
    : shown;
}

/** Every clip of a habit that can stand on the page, the newest first. */
export function clipsOf({ finding, subject, game }: Read, most = 8) {
  return finding.games
    .filter((row) => !game || row.id === game)
    .toSorted((a, b) => b.at - a.at)
    .flatMap((row) =>
      row.clips.flatMap((clip) => {
        const shown = shownOf({
          finding: { ...finding, games: [{ ...row, clips: [clip] }] },
          subject,
        });
        return shown ? [{ ...shown, game: row.id }] : [];
      }),
    )
    .slice(0, most);
}

/** What to do about a habit, in its short words and in its sentence. */
export function answerTo({ finding, subject }: Read) {
  const topic = topics[finding.key];
  const counter =
    subject.kind === "scout" && subject.goalie
      ? goalieCounters[finding.key]
      : undefined;
  return {
    say: counter?.right ?? topic.right,
    action: counter?.action ?? topic.action,
    more: counter ? undefined : topic.more,
  };
}

/** "3 of 5 entries": the count with the thing counted, and nothing on how. */
export const countOf = (finding: Finding) => {
  const [thing] = topics[finding.key].denom
    .replace(/^(?:visible|playable|controllable|their puck|their) /, "")
    .split(
      /,| (?:along|around|at|behind|below|by|from|in|of|off|on|passing|sent|under|against|with) /,
    );
  return `${count(finding)} ${thing}`;
};

/** A title inside a sentence: "Staggered entry" follows "Practice". */
export const within = (title: string) =>
  /^[A-Z][a-z]/.test(title)
    ? title.charAt(0).toLowerCase() + title.slice(1)
    : title;

const places: Record<string, Spot> = {
  Center: "C",
  "Left wing": "LW",
  "Right wing": "RW",
  "Left D": "LD",
  "Right D": "RD",
};

export type Mate = HoneGame["unit"][number] & { spot: Spot };

/** My unit on the ice, or nothing when a place is not known. */
export function unitOf({ unit }: HoneGame): Mate[] {
  if (unit.length < 2) return [];
  const mates = unit.flatMap((p) => {
    const spot = places[p.position];
    return spot ? [{ ...p, spot }] : [];
  });
  const taken = new Set(mates.map((p) => p.spot));
  return taken.size === unit.length ? mates : [];
}
