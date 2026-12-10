/** Whether a game's status can be undone by a person: a game the league called off stays called off. */
export const restorable = (game: {
  status: string;
  source: string;
  edited: readonly string[];
}) =>
  ["cancelled", "postponed"].includes(game.status) &&
  (game.source !== "league" || game.edited.includes("status"));
