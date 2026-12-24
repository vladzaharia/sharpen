import { numbersOf } from "../people/facts";
import type { PenaltyClass, PenaltySource } from "./evaluate";
import type { LeagueSheetRecord, Side } from "./league/provider";
import { reviveSheet } from "./league/source";
import {
  identifier,
  incomingOf,
  type PenaltyGame,
  rowsOf,
  type Stored,
} from "./penalties";

type Sql = Pick<SqlStorage, "exec">;

/** One penalty as Game Day shows it: the player, the infraction, the minutes and whether a Captain or Alternate may remove it. */
export type PenaltyLine = {
  id: string;
  personId: string | null;
  number: string;
  name: string;
  period: string;
  clock: string;
  infraction: string;
  minutes: number | null;
  class: PenaltyClass;
  source: PenaltySource;
  removable: boolean;
};

export type PenaltyView = {
  /** The league's rows are in: a Captain or Alternate can no longer add one by hand. */
  league: boolean;
  rows: PenaltyLine[];
  /** A difference between the league's penalties and the ones a person gave, held until it is decided. */
  held: { id: string; league: PenaltyLine[]; mine: PenaltyLine[] } | null;
};

const minutesOf = (seconds: number | null) =>
  seconds === null ? null : Math.round(seconds / 60);

/** A game's penalties and its held difference, as the Game Day snapshot carries them. */
export function penaltyView(sql: Sql, gameId: string): PenaltyView {
  const game = sql
    .exec<PenaltyGame>(
      "SELECT id, team_id, provider, league_ref, game_ref FROM games WHERE id = ?",
      gameId,
    )
    .one();
  const who = identifier(sql, game);
  const numbers = numbersOf(sql, undefined, game.team_id);
  const people = new Map(
    sql
      .exec<{ id: string; name: string }>("SELECT id, name FROM people")
      .toArray()
      .map((row) => [row.id, { ...row, number: numbers.get(row.id) ?? "" }]),
  );
  const line = (
    row: Omit<Stored, "source" | "superseded_at"> & { source: PenaltySource },
  ): PenaltyLine => {
    const key = who(row);
    const personId = key.startsWith("person:") ? key.slice(7) : null;
    const person = personId ? people.get(personId) : undefined;
    return {
      id: row.id,
      personId,
      number: person?.number ?? "",
      name: person?.name || row.sheet_name,
      period: row.period,
      clock: row.clock,
      infraction: row.infraction,
      minutes: minutesOf(row.seconds),
      class: row.class,
      source: row.source,
      removable: row.source === "ca",
    };
  };
  const stored = rowsOf(sql, gameId);
  const live = stored.filter((row) => row.superseded_at === null);
  const review = sql
    .exec<{ id: string; detail: string }>(
      "SELECT id, detail FROM league_review WHERE kind = 'penalties' AND subject = ? AND decision IS NULL LIMIT 1",
      gameId,
    )
    .toArray()[0];
  let held: PenaltyView["held"] = null;
  if (review) {
    const detail = JSON.parse(review.detail) as {
      sheet?: LeagueSheetRecord;
      side?: Side;
    };
    // Held on arrival the league's rows are not stored; held at adoption they are, set aside.
    const league = detail.sheet
      ? incomingOf(
          sql,
          game,
          reviveSheet(game.provider, detail.sheet),
          detail.side ?? "home",
        ).map((row, index) =>
          line({
            ...row,
            id: `held:${index}`,
            source: "league" as const,
          }),
        )
      : stored.filter((row) => row.source === "league").map(line);
    held = {
      id: review.id,
      league,
      mine: live.filter((row) => row.source !== "league").map(line),
    };
  }
  return {
    league: live.some((row) => row.source === "league"),
    rows: live.map(line),
    held,
  };
}
