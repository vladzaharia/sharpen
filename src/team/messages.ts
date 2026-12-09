import { type GamePost, type GameRow, gamePosts } from "./games";
import { gameOverrides, gameSettings } from "./settings";

type Sql = Pick<SqlStorage, "exec">;

/** One team's message settings with the server defaults beside them, and the actual times for its next game (design 11.4). */
export function teamMessages(
  sql: Sql,
  teamId: string,
  time: {
    timeZone: string;
    team: { quietStart: string; quietEnd: string };
  },
  now: number,
) {
  const next = sql
    .exec<GameRow>(
      "SELECT * FROM games WHERE team_id = ? AND archived_at IS NULL AND status IN ('scheduled','postponed') AND ends_at >= ? ORDER BY starts_at LIMIT 1",
      teamId,
      now,
    )
    .toArray()[0];
  const nudge = next
    ? [
        {
          key: "nudge",
          label: "Nudge",
          at: next.starts_at - gameSettings(sql, teamId).nudge_minutes * 60,
        },
      ]
    : [];
  const posts: Pick<
    GamePost,
    "key" | "label" | "at" | "state" | "channelId" | "messageId"
  >[] = next
    ? gamePosts(sql, next, time).filter((post) => post.key !== "result")
    : [];
  const settings = gameSettings(sql, teamId);
  return {
    settings,
    defaults: gameSettings(sql, "*"),
    overrides: gameOverrides(sql, teamId),
    next: next
      ? {
          id: next.id,
          opponent: next.opponent,
          starts_at: next.starts_at,
          times: [
            ...posts.map(({ key, label, at, channelId, messageId }) => ({
              key,
              label,
              at,
              channelId,
              messageId,
            })),
            ...(settings.nudge
              ? nudge.map((item) => ({
                  ...item,
                  channelId: null,
                  messageId: null,
                }))
              : []),
          ].sort((a, b) => (a.at ?? 0) - (b.at ?? 0)),
        }
      : null,
  };
}
