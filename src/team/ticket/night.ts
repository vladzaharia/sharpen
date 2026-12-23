import type { Core } from "../../core/module";
import { gamePicture, withPicture } from "../../pictures/game";
import { orWords } from "../../pictures/post";
import { type CardGame, cardMessage } from "../card";

/** The ticket from the moment the night begins until the result is in. */
export const nightTicket = (core: Core, game: CardGame, now: number) =>
  withPicture(
    cardMessage(core, game, now, { logo: false }),
    orWords(() => gamePicture(core, game)),
  );
