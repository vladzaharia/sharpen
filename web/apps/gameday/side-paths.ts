/** What `side` says for Find sub: the game ("next" before one is known), the seat and the view. */
export function findSubSide(
  game: string | null | undefined,
  kind?: string,
  position?: string | null,
  order?: boolean,
) {
  const path = `find-sub/${game || "next"}/${kind === "goalie" ? "goalie" : "skater"}/${position || "S"}`;
  return order ? `${path}/list` : path;
}
