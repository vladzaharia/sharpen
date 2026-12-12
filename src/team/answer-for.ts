import type { Core } from "../core/module";
import { type Answerer, type AnswerInput, answer } from "./availability";
import { queueAnsweredFor } from "./nudges";
import { playerName } from "./whos-in";

/** Save an answer on someone's behalf and notify the selected player, in the caller's transaction. */
export function answerForPlayer(
  core: Core,
  who: Answerer,
  game: { id: string; team_id: string },
  now: number,
  input: Omit<AnswerInput, "gameId">,
) {
  const sql = core.storage.sql;
  const result = answer(sql, who, now, { ...input, gameId: game.id });
  if (result.changed && input.personId)
    queueAnsweredFor(
      core,
      game.id,
      input.personId,
      input.status,
      {
        name: playerName(sql, who.personId),
        rank: who.actingManager
          ? "manager"
          : who.rank(game.team_id) === "captain"
            ? "captain"
            : "alternate",
      },
      now,
    );
  return result;
}
