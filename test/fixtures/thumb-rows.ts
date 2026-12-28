// One "Not me" as the server sends it, before and after a captain's fix of the number. Each side of the store's
// binding is tested against the same rows; an id and the film's first second are its own.
import type { RatingRow } from "../../src/team/coaching/rating-row";

type Film = Omit<NonNullable<RatingRow["film"]>, "start">;
type Sent = Omit<RatingRow, "id" | "film"> & { film: Film };

export const NOT_ME: Sent = {
  kind: "play",
  verdict: "down",
  reason: "notMe",
  topic: "press2",
  maker: "hosted",
  made: "{}",
  month: "2030-01",
  film: { sheet: 1, at: 70, side: "us", number: 85, observed: false },
};
export const FIXED: Sent = {
  ...NOT_ME,
  film: { ...NOT_ME.film, known: "wrong" },
};
