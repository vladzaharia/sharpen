import {
  counted,
  GOALIE_WAITLIST,
  lateMinutesWords,
  NO_GOALIE,
  ordinal,
  POSITION_NAMES,
  WAITLIST,
} from "../copy";
import { type Fact, name, names } from "../discord/parts";
import { positionEmoji, textEmoji } from "../emojis";
import type { GroupKey, WhosIn, WhosInRow } from "./whos-in";

const GROUP_WORDS: Partial<Record<GroupKey, string>> = {
  goalies: "Goalies",
  C: "Centers",
  W: "Wings",
  D: "Defense",
  any: "Any position",
};
/** The Who's in card's header: skaters with their maximum (a warning over it), then the goalies in words. */
export function whosInHeader(who: WhosIn, state: string): string {
  const { in: seated, max } = who.header.skaters;
  const skaters =
    max === null
      ? `Skaters ${seated}`
      : seated > max
        ? `${textEmoji("warning")} Skaters ${seated} of ${max}`
        : `Skaters ${seated} of ${max}`;
  // With no goalie the gap line says so; a zero count would say it twice.
  const goalies =
    who.gap && who.header.goalies === 0
      ? []
      : [counted(who.header.goalies, "goalie")];
  return [`**${textEmoji("answer_in")} ${skaters}**`, ...goalies, state]
    .filter(Boolean)
    .join(" · ");
}

/** What the card says of one row besides the name: a sub, running late, leaving early. */
const flags = (row: WhosInRow) =>
  [
    row.sub ? `${textEmoji("roster_sub")} sub` : "",
    row.late
      ? `${textEmoji("answer_late")} ${row.lateMinutes ? lateMinutesWords(row.lateMinutes) : "late"}`
      : "",
    row.leavesEarly ? `${textEmoji("answer_early")} leaves early` : "",
  ].filter(Boolean);

/**
 * The groups of Who's in as card lines, goalies first: the gap row where no goalie is in, positions, the waitlist
 * in order, then Maybe. Out and No reply stay counts (the card tallies them).
 */
export function whosInLines(
  who: WhosIn,
  mark: (personId: string) => string,
): string[] {
  const lines: string[] = [];
  const entry = (row: WhosInRow) =>
    [mark(row.personId), ...flags(row)].join(" ");
  const maybe = who.gap?.maybe ? mark(who.gap.maybe) : undefined;
  if (who.gap)
    lines.push(
      `${textEmoji("warning")} ${NO_GOALIE}${maybe ? ` · ${maybe} is a maybe` : ""}`,
    );
  for (const { key, rows } of who.groups) {
    if (
      key === "goalies" ||
      key === "C" ||
      key === "W" ||
      key === "D" ||
      key === "any"
    )
      lines.push(
        `${textEmoji(positionEmoji(key === "goalies" ? "G" : key))} ${who.skatersTogether && key === "any" ? "Skaters" : GROUP_WORDS[key]} · ${rows.map(entry).join(" · ")}`,
      );
    else if (key === "waitlist" || key === "goalieWaitlist")
      lines.push(
        `**${textEmoji("waitlist")} ${key === "waitlist" ? WAITLIST : GOALIE_WAITLIST} ${rows.length}** · ${rows
          .map(
            (row) =>
              `${ordinal(row.place ?? 0)} ${entry(row)}${POSITION_NAMES[row.position as keyof typeof POSITION_NAMES] ? ` ${POSITION_NAMES[row.position as keyof typeof POSITION_NAMES]}` : ""}`,
          )
          .join(" · ")}`,
      );
    else if (key === "maybe")
      lines.push(
        `**${textEmoji("answer_maybe")} Maybe ${rows.length}** · ${rows.map(entry).join(" · ")}`,
      );
  }
  return lines;
}

const SPOTS: Partial<Record<GroupKey, string>> = {
  C: "up front",
  W: "up front",
  D: "on defense",
  goalies: "in goal",
};
/** More than this many stand apart by where they play with a semicolon. */
const MANY = 7;
/** Who is in, maybe, out, late and waiting, one line each, for the ticket. `playing` is false where the lines say it. */
export function whoFacts(who: WhosIn, playing = true, open = 0): Fact[] {
  const rows = (...keys: GroupKey[]) =>
    who.groups.flatMap((group) => (keys.includes(group.key) ? group.rows : []));
  const said = (list: readonly WhosInRow[]) => names(list.map((r) => r.name));
  const seated = rows("C", "W", "D", "any", "goalies");
  const facts: Fact[] = [];
  if (seated.length && playing) {
    const by = new Map<string, WhosInRow[]>();
    for (const [keys, spot] of [
      [["C", "W"], SPOTS.C],
      [["D"], SPOTS.D],
      [["any"], ""],
      [["goalies"], SPOTS.goalies],
    ] as [GroupKey[], string][]) {
      const there = rows(...keys);
      if (there.length) by.set(spot, there);
    }
    facts.push([
      "answer_in",
      `${seated.length} in`,
      [...by]
        .map(([spot, there]) => [said(there), spot].filter(Boolean).join(" "))
        .join(by.size > 1 && seated.length > MANY ? "; " : ", "),
    ]);
  }
  const maybe = rows("maybe");
  const out = rows("out");
  if (maybe.length)
    facts.push(["answer_maybe", `${maybe.length} maybe`, said(maybe)]);
  if (out.length) facts.push(["answer_out", `${out.length} out`, said(out)]);
  const late = seated.filter((row) => row.late);
  if (late.length)
    facts.push([
      "answer_late",
      `${late.length} late`,
      late
        .map(
          (row) =>
            `${name(row.name)}${row.lateMinutes ? `, ${row.lateMinutes} minutes` : ""}`,
        )
        .join("; "),
    ]);
  const early = seated.filter((row) => row.leavesEarly);
  if (early.length)
    facts.push(["answer_early", `${early.length} leaving early`, said(early)]);
  const waiting = rows("waitlist", "goalieWaitlist");
  if (waiting.length)
    facts.push(["waitlist", `${waiting.length} waiting`, said(waiting)]);
  if (open > 0)
    facts.push([
      "roster_short",
      "Open",
      `${open} ${open === 1 ? "spot" : "spots"}`,
    ]);
  if (seated.length > 5 && who.gap)
    facts.push(["pos_g", "Goalie", "nobody yet"]);
  return facts;
}
