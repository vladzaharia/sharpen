import {
  counted,
  GOALIE_WAITLIST,
  lateMinutesWords,
  NO_GOALIE,
  ordinal,
  POSITION_NAMES,
  WAITLIST,
} from "../copy";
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
