import type { Core } from "../core/module";

/**
 * The seam to the nudge message (T14a): called in the same transaction that recorded the nudge,
 * with the people it was recorded for. Package T14a fills in the notice; this package sends none.
 */
export function enqueueNudgeDms(
  _core: Core,
  _gameId: string,
  _personIds: string[],
  _by: string,
): void {}
