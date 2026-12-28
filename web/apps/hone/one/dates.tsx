import { type ReactNode, useState } from "react";
import {
  Chips,
  Crest,
  type CrestTeam,
  Empty,
} from "../../../../packages/ui/src";
import { DISC_GAMES, SCRIMMAGES } from "../../../../src/copy";
import type { DateRow } from "../../../../src/team/coaching/reads";
import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import type { EvidenceGame } from "../../../../src/team/coaching/topics";
import { clubDay } from "../club-zone";
import type { ChoiceRow } from "./choice";
import { Row, Rows } from "./row";

/** One date on the ice: a game with its crest, or a session with its still. */
export type Dated = DateRow &
  Pick<EvidenceGame, "session"> & {
    crest?: CrestTeam;
    still?: ReactNode;
    /** `resultWords`, or the two sides of a scrimmage. */
    end?: ReactNode;
    /** What is not there yet: "Not reviewed". */
    note?: ReactNode;
  };

const SESSION = { scrimmage: "Scrimmage", practice: "Practice" } as const;

/** Whom it was against, or what it was. The day never repeats in it. */
export const dateName = ({
  title,
  session,
}: Pick<Dated, "title" | "session">) => (session ? SESSION[session] : title);

export const datedReplay = ({
  game,
  kind,
  startsAt,
  opponent,
}: ReplayListing): Dated => ({
  id: game,
  at: startsAt,
  title: opponent,
  session: kind === "scrimmage" || kind === "practice" ? kind : undefined,
});

const stillOf = ({ crest, still }: Dated) =>
  crest ? <Crest team={crest} size={44} decorative /> : still;

/** The same date in a choice, and in the words of the head. */
export function dateChoice(row: Dated): ChoiceRow {
  const day = clubDay(row.at);
  const name = dateName(row);
  return {
    id: row.id,
    name,
    head: `${day}, ${row.session ? name.toLowerCase() : name}`,
    fact: day,
    still: stillOf(row),
    end: row.end,
    note: row.note,
  };
}

type Kind = "all" | "games" | "sessions";
const isKind = (row: Dated, kind: Kind) =>
  kind === "all" || (kind === "sessions") === !!row.session;

/** Every date, the newest first. Both kinds together can be narrowed. */
export function Dates({
  label,
  rows,
  chips = true,
  here,
  empty = "No dates yet",
  onOpen,
}: {
  label: string;
  rows: readonly Dated[];
  chips?: boolean;
  /** The date that stands on the page. */
  here?: string;
  /** What stands there without any, with its one button where there is one. */
  empty?: ReactNode;
  onOpen: (id: string) => void;
}) {
  const [picked, pick] = useState<Kind>("all");
  const games = rows.filter((row) => isKind(row, "games")).length;
  const mixed = games > 0 && games < rows.length;
  const kind = mixed ? picked : "all";
  if (!rows.length)
    return typeof empty === "string" ? <Empty>{empty}</Empty> : empty;
  return (
    <>
      {chips && mixed && (
        <Chips
          single
          label="Show"
          options={[
            { value: "all", label: "All", count: rows.length },
            { value: "games", label: DISC_GAMES, count: games },
            {
              value: "sessions",
              label: SCRIMMAGES,
              count: rows.length - games,
            },
          ]}
          value={[kind]}
          onChange={([next]) => pick(next ?? "all")}
        />
      )}
      <Rows label={label}>
        {rows
          .filter((row) => isKind(row, kind))
          .sort((a, b) => b.at - a.at)
          .map((row) => (
            <Row
              key={row.id}
              item={row.id}
              still={stillOf(row)}
              name={dateName(row)}
              fact={clubDay(row.at)}
              end={row.end}
              note={row.note}
              here={row.id === here}
              onOpen={() => onOpen(row.id)}
            />
          ))}
      </Rows>
    </>
  );
}
