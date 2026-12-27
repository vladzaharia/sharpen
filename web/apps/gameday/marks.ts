import { type RefObject, useLayoutEffect } from "react";
import type { BoardPlace } from "../../../packages/ui/src";
import { sweaterNameAmong } from "../../../packages/ui/src/sweater-name";
import { MARK_WORDS, type Mark, type RollRow } from "./ops";

/** A mark as the plate shows it. */
export const MARKED: Record<
  NonNullable<Mark> | "none",
  NonNullable<BoardPlace["state"]>
> = {
  here: "here",
  late: "late",
  no_show: "out",
  excused: "excused",
  none: "unmarked",
};

/** Somebody who said they come late and is not marked yet. */
export type OnTheWay = { id: string; name: string; words: string };

/** A sweater's mark. A no-show is drawn as out and said in its own word: "Out" is
 * an answer. Who is on the way stays unmarked, and is said with the time. */
export const onBoard = (mark?: Mark, late?: OnTheWay) => ({
  state: MARKED[mark ?? "none"],
  said:
    mark === "no_show"
      ? MARK_WORDS.no_show.toLowerCase()
      : !mark && late
        ? `${late.words}, not marked`
        : undefined,
});

export const onTheWay = (rows: RollRow[], missing: string[]): OnTheWay[] =>
  missing.flatMap((id) => {
    const row = rows.find(({ person }) => person.id === id);
    return row?.runningLateAt && row.timing
      ? {
          id,
          name: sweaterNameAmong(
            row.person.name,
            rows.map(({ person }) => person.name),
          ),
          words: row.timing.toLowerCase(),
        }
      : [];
  });

/** One is named with the time, more are counted. */
export const onTheWayWords = (late: OnTheWay[]) =>
  late.length > 1
    ? `${late.length} running late`
    : late[0] && `${late[0].name} ${late[0].words}`;

/** The clock on the plates of those on the way. */
export function useClocks(
  board: RefObject<HTMLDivElement | null>,
  ids: string[],
  sign: "data-clock" | "data-waits" = "data-clock",
) {
  const key = ids.join(" ");
  useLayoutEffect(() => {
    const plates = key
      .split(" ")
      .flatMap(
        (id) =>
          (id &&
            board.current?.querySelector(`[data-slot="${CSS.escape(id)}"]`)) ||
          [],
      );
    for (const plate of plates) plate.setAttribute(sign, "");
    return () => {
      for (const plate of plates) plate.removeAttribute(sign);
    };
  }, [board, key, sign]);
}

/** How large a short bench may stand: a few numbers do not lie lost in the field. */
export const fewOn = (count: number) =>
  count <= 4 ? "4" : count <= 9 ? "9" : undefined;
