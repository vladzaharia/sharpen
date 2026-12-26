import { eventRinkGuide } from "../../src/core/rink-guides";
import { placeWords } from "../../src/core/rink-words";

export { fullRink, placeWords, shortRink } from "../../src/core/rink-words";

/** Where people meet. A pub in Kirkland is not the rink there. */
export const meetingWords = (place: string) =>
  eventRinkGuide(place) ? placeWords(place) : place;
