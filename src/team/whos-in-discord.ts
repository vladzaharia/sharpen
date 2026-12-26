import { type Fact, name, names } from "../discord/parts";
import type { GroupKey, WhosIn, WhosInRow } from "./whos-in";

const SPOTS: Partial<Record<GroupKey, string>> = {
  C: "up front",
  W: "up front",
  D: "on defense",
  goalies: "in goal",
};
/** More than this many stand apart by where they play with a semicolon. */
const MANY = 7;
/** Who is in, maybe, out, late and waiting, one line each, for the ticket. `playing` is false where the lines say it. */
export function whoFacts(
  who: WhosIn,
  playing = true,
  open = 0,
  /** On a ticket a full bench is a count and its first three names. */
  brief = false,
): Fact[] {
  const rows = (...keys: GroupKey[]) =>
    who.groups.flatMap((group) => (keys.includes(group.key) ? group.rows : []));
  const said = (list: readonly WhosInRow[]) => names(list.map((r) => r.name));
  const seated = rows("C", "W", "D", "any", "goalies");
  const waiting = rows("waitlist", "goalieWaitlist");
  const queue = `${waiting.length} waiting`;
  const queued = brief && playing && seated.length > 0 && waiting.length > 0;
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
      (brief && seated.length > MANY
        ? `${seated
            .slice(0, 3)
            .map((row) => name(row.name))
            .join(", ")} and ${seated.length - 3} more`
        : [...by]
            .map(([spot, there]) =>
              [said(there), spot].filter(Boolean).join(" "),
            )
            .join(by.size > 1 && seated.length > MANY ? "; " : ", ")) +
        // Whoever waits said In: on a ticket they stand with those who are.
        (queued ? `; ${queue}: ${said(waiting)}` : ""),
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
  if (waiting.length && !queued) facts.push(["waitlist", queue, said(waiting)]);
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
