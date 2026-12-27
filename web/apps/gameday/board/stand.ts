import {
  type AttendanceRow,
  arrival,
  effectiveMarks,
  type Game,
  MARK_WORDS,
  type Mark,
} from "../ops";

/** What each mark of the roll call is on a number of the lineup. Who is here stands as he is. */
const STANDS = {
  here: undefined,
  late: "late",
  no_show: "out",
  excused: "excused",
} as const satisfies Record<NonNullable<Mark>, string | undefined>;

/** The one word on who is not simply there: roll call's mark, and until there is one his answer. */
export function standOf(
  game: Pick<Game, "answers"> & {
    attendance: Pick<AttendanceRow, "personId" | "status">[];
  },
  id?: string | null,
): {
  state?: "late" | "out" | "excused";
  /** Set once roll call says he will not play. */
  gone?: string;
  word?: string;
} {
  const mark = game.attendance.find((one) => one.personId === id)?.status;
  if (mark) {
    const state = STANDS[mark];
    const word = state && MARK_WORDS[mark];
    return { state, word, gone: state === "late" ? undefined : word };
  }
  const saved = game.answers.find((one) => one.personId === id);
  if (saved?.status === "out" || saved?.status === "scratch")
    return { state: "out", word: "Out" };
  return saved?.runningLateAt && arrival(saved)
    ? { state: "late", word: MARK_WORDS.late }
    : {};
}

/** The game with the marks this phone has made and not yet sent. */
export function withMarks(
  game: Game,
  ops: Parameters<typeof effectiveMarks>[1],
  ids: string[],
): Game {
  if (!ops.length) return game;
  const known = new Map(game.attendance.map((row) => [row.personId, row]));
  return {
    ...game,
    attendance: [...effectiveMarks(game.attendance, ops, game.id, ids)].map(
      ([personId, { status, version }]) => ({
        source: "roll-call" as const,
        by: null,
        byId: "",
        at: 0,
        deviceAt: null,
        sheetPlayed: null,
        disagreement: null,
        ...known.get(personId),
        personId,
        status,
        version: version ?? 0,
      }),
    ),
  };
}
