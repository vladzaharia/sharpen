import { InputError } from "../../errors";

/** Which end of the rink drawing the viewer's team defends in one film. */
export type FilmSide = "left" | "right";
type Sql = Pick<SqlStorage, "exec">;
type Who = { teamId: string; personId?: string | null };

export function filmSides(sql: Sql, a: Who): Record<string, FilmSide> {
  return Object.fromEntries(
    sql
      .exec<{ game: string; side: FilmSide }>(
        "SELECT game, side FROM hone_film_sides WHERE team_id=? AND person_id=?",
        a.teamId,
        a.personId ?? "",
      )
      .toArray()
      .map((r) => [r.game, r.side]),
  );
}

export function saveFilmSide(sql: Sql, a: Who, body: Record<string, unknown>) {
  const { game, side } = body;
  if (
    !a.personId ||
    typeof game !== "string" ||
    !game ||
    game.length > 200 ||
    (side !== "left" && side !== "right")
  )
    throw new InputError("Choose an end.");
  sql.exec(
    `INSERT INTO hone_film_sides (team_id, game, person_id, side) VALUES (?,?,?,?)
     ON CONFLICT (team_id, game, person_id) DO UPDATE SET side=excluded.side`,
    a.teamId,
    game,
    a.personId,
    side,
  );
}
