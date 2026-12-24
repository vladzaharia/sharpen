/** A game that takes skaters and has nobody in net. Seats that were not read
 * say nothing. */
export const lacksGoalie = (game: {
  seats?: { skaters: unknown; goalies: readonly unknown[] } | null;
}) =>
  Boolean(game.seats && game.seats.skaters !== null) &&
  !game.seats?.goalies.length;
