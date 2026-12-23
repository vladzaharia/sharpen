import type { Game, GamePayload, Payload } from "./ops";

type ResultOp = Extract<GamePayload, { action: "result-enter" }>;

/** What the device shows for the score: the saved one, or the last change waiting to be sent. */
export function shownResult(game: Game, ops: { payload: object }[]) {
  const queued = ops
    .map(({ payload }) => payload as Payload)
    .filter(
      (op): op is ResultOp =>
        op.action === "result-enter" && op.gameId === game.id,
    )
    .at(-1);
  return { queued, saved: game.result };
}

/** Whether a Captain or Alternate may enter the score now: the game started and the league has not reported one. */
export const mayEnter = (game: Game, nowMs: number) =>
  game.kind !== "practice" &&
  game.status !== "cancelled" &&
  game.status !== "postponed" &&
  game.startsAt * 1000 <= nowMs &&
  game.result?.source !== "league";
