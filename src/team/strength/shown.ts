// The finished lines a Captain or Alternate reads, the same for the web and Discord.
import { STRENGTH } from "../../copy";
import { opponentDivision } from "../opponent-division";
import { chance, type Figure, MIN_GAMES } from "./model";
import { divisionFigures, teamStrength } from "./read";

type Sql = Pick<SqlStorage, "exec">;

export type StrengthRow = {
  key: keyof typeof STRENGTH.rows;
  name: string;
  value: string;
  usual: string;
  /** The side of the division's usual the team is on. */
  side: "high" | "low";
};

export type StrengthBlock = {
  /** The one line of strength; only an opponent has it. */
  lead?: { word: string; detail: string };
  rows: StrengthRow[];
};

export type Strengths = {
  teams: (StrengthBlock & { id: string })[];
  ours?: StrengthBlock;
};

type Link = { provider: string; league: string; season: string; team: string };

/** Between these our chance of winning is even. */
const EVEN = [0.42, 0.58] as const;

const signed = (n: number) => {
  const shown = Math.abs(n).toFixed(1);
  return shown === "0.0" ? shown : `${n < 0 ? "−" : "+"}${shown}`;
};

/** Whole minutes, unless both would then read the same. */
const minutes = ({ value, usual }: Figure) =>
  [value, usual].map((n) =>
    n.toFixed(Math.round(value) === Math.round(usual) ? 1 : 0),
  );

function rows(
  figures: ReturnType<typeof divisionFigures> extends Map<string, infer F>
    ? F | undefined
    : never,
  words: "they" | "we",
): StrengthRow[] {
  if (!figures) return [];
  return (["goalsFor", "goalsAgainst", "penaltyMinutes"] as const).flatMap(
    (key) => {
      const figure = figures[key];
      if (!figure?.told) return [];
      const [value, usual] =
        key === "penaltyMinutes"
          ? minutes(figure)
          : [figure.value.toFixed(1), figure.usual.toFixed(1)];
      return [
        {
          key,
          name: STRENGTH.rows[key][figure.told][words],
          value: (key === "penaltyMinutes" ? STRENGTH.minutes : STRENGTH.goals)(
            value ?? "",
          ),
          usual: STRENGTH.usual(usual ?? ""),
          side: figure.told,
        },
      ];
    },
  );
}

/** A league club's id is its provider, league, season and league team. */
function leagueClub(id: string) {
  if (!id.startsWith("[")) return;
  const parts: unknown = JSON.parse(id);
  if (
    !Array.isArray(parts) ||
    parts.length !== 4 ||
    !parts.every((part) => typeof part === "string")
  )
    return;
  const [provider, league, season, team] = parts as [
    string,
    string,
    string,
    string,
  ];
  return { provider, league, season, team };
}

/** Undefined where nothing is sure of any of these clubs or of us. */
export function strengthShown(
  sql: Sql,
  team: string,
  clubs: (string | undefined)[],
): Strengths | undefined {
  const links = sql
    .exec<Link>(
      `SELECT provider, league_ref AS league, season_ref AS season, league_team_ref AS team
       FROM available_league_links WHERE team_id = ? AND conflict IS NULL
       ORDER BY CAST(season_ref AS INTEGER) DESC, season_ref DESC`,
      team,
    )
    .toArray();
  const divisions = new Map<
    string,
    {
      strength: ReturnType<typeof teamStrength>;
      figures: ReturnType<typeof divisionFigures>;
    }
  >();
  /** The division of one team of a league season, worked out once. */
  const divisionOf = (link: Link, ref: string) => {
    const found = opponentDivision(sql, {
      provider: link.provider,
      league_ref: link.league,
      season_ref: link.season,
      opponent_ref: ref,
    });
    if (!found) return;
    const key = JSON.stringify([found.season, found.division]);
    let read = divisions.get(key);
    if (!read) {
      read = {
        strength: teamStrength(sql, found.season, found.division),
        figures: divisionFigures(sql, found.season, found.division),
      };
      divisions.set(key, read);
    }
    return read;
  };

  const ids = [...new Set(clubs.filter((id) => id !== undefined))];
  const teams = ids.flatMap((id) => {
    const club = leagueClub(id);
    const link = links.find(
      (l) =>
        l.provider === club?.provider &&
        l.league === club.league &&
        l.season === club.season,
    );
    if (!club || !link || club.team === link.team) return [];
    const read = divisionOf(link, club.team);
    if (!read) return [];
    const block: StrengthBlock = {
      rows: rows(read.figures.get(club.team), "they"),
    };
    const us = read.strength.teams.get(link.team);
    const them = read.strength.teams.get(club.team);
    if (
      read.strength.speaking &&
      us &&
      them &&
      Math.min(us.games, them.games) >= MIN_GAMES
    ) {
      // On neutral ice: the club's id does not say who is at home.
      const ours = (chance(us, them) + 1 - chance(them, us)) / 2;
      block.lead = {
        word:
          ours < EVEN[0]
            ? STRENGTH.stronger
            : ours > EVEN[1]
              ? STRENGTH.weaker
              : STRENGTH.even,
        detail: STRENGTH.margins(
          signed(them.difference),
          signed(us.difference),
        ),
      };
    }
    return block.lead || block.rows.length ? [{ id, ...block }] : [];
  });

  const [own] = links;
  const mine = own && divisionOf(own, own.team);
  const ourRows = mine ? rows(mine.figures.get(own.team), "we") : [];
  if (!teams.length && !ourRows.length) return;
  return { teams, ...(ourRows.length && { ours: { rows: ourRows } }) };
}
