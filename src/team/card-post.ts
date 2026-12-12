export const cardPostId = (gameId: string) => `game:${gameId}:card`;

export const refreshGameCard = (
  sql: Pick<SqlStorage, "exec">,
  gameId: string,
) =>
  sql.exec(
    "UPDATE posts SET revision = revision + 1 WHERE module = 'team' AND id = ?",
    cardPostId(gameId),
  );
