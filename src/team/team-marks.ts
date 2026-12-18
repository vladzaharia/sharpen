import { storedJerseys } from "../core/jerseys";
import { teamLogoPath } from "../core/team-logos";

type Sql = Pick<SqlStorage, "exec">;
export type MarkRow = {
  id: string;
  name: string;
  logo_emoji_id: string | null;
  label_color: string;
  jerseys?: string | null;
};

export function teamMark(team: MarkRow) {
  const colors = storedJerseys(team.jerseys)?.jerseyColors;
  return {
    id: team.id,
    name: team.name,
    logo: teamLogoPath(team.logo_emoji_id),
    color: team.label_color,
    ...(colors && { jerseyColors: colors }),
  };
}

type TeamMark = ReturnType<typeof teamMark>;
const ID_BATCH = 90;

/** Only the marks needed for already authorized teams and matchups. */
export function teamMarks(
  sql: Sql,
  ids: readonly (string | null | undefined)[],
) {
  const marks = new Map<string, TeamMark>();
  const known = [...new Set(ids.filter((id): id is string => !!id))];
  for (let at = 0; at < known.length; at += ID_BATCH) {
    const chunk = known.slice(at, at + ID_BATCH);
    for (const team of sql
      .exec<MarkRow>(
        `SELECT id, name, logo_emoji_id, label_color, jerseys FROM teams WHERE id IN (${chunk.map(() => "?").join(",")})`,
        ...chunk,
      )
      .toArray())
      marks.set(team.id, teamMark(team));
  }
  return marks;
}

/** Only the fixture determines home ice. A player's skipped dates do not. */
export function fixtureHome({
  kind,
  home,
}: {
  kind: string;
  home: number | null;
}) {
  if (kind === "practice") return null;
  return home === 1 ? true : home === 0 ? false : null;
}

/** The selected club mark takes precedence over the league image. */
export function opponentMark(
  game: Record<string, SqlStorageValue> & {
    opponent_team_id: string | null;
    kind: string;
  },
  teams: ReadonlyMap<string, TeamMark>,
  leagueLogo?: (game: Record<string, SqlStorageValue>) => string | null,
) {
  const opponent = game.opponent_team_id
    ? teams.get(game.opponent_team_id)
    : undefined;
  if (game.kind === "practice")
    return { opponentLogo: null, opponentColor: null };
  return {
    opponentLogo: opponent?.logo ?? leagueLogo?.(game) ?? null,
    opponentColor: opponent?.color ?? null,
  };
}
