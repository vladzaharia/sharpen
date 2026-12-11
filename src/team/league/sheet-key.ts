/** The provider of a hand-made game's sheet rows: its keys are the team and the game, never the league's. */
export const LOCAL = "team";
/** The league team ref of the other side in a hand-made game's rows. */
export const OPPONENT = "opponent";

/** SQL for a game's sheet keys: the league's when it has them, else the local ones. `alias` is the games table. */
export const sheetKeySql = (alias: string) => ({
  provider: `COALESCE(${alias}.provider, '${LOCAL}')`,
  league: `COALESCE(${alias}.league_ref, ${alias}.team_id)`,
  game: `COALESCE(${alias}.game_ref, ${alias}.id)`,
});

/** A condition joining a sheet row (`table`, with provider, league_ref and game_ref) to its game. */
export function sheetRowOf(table: string, alias: string) {
  const key = sheetKeySql(alias);
  return `${table}.provider = ${key.provider} AND ${table}.league_ref = ${key.league} AND ${table}.game_ref = ${key.game}`;
}

/** The same keys in code. */
export const sheetKeyOf = (game: {
  id: string;
  team_id: string;
  provider?: string | null;
  league_ref?: string | null;
  game_ref?: string | null;
}) =>
  [
    game.provider ?? LOCAL,
    game.league_ref ?? game.team_id,
    game.game_ref ?? game.id,
  ] as const;
