import { clubCrest, gameMatchup } from "../../brand";
import type { Game } from "./ops";

type HeroGame = Pick<
  Game,
  | "id"
  | "serverClock"
  | "opponent"
  | "opponentLogo"
  | "opponentColor"
  | "kind"
  | "startsAt"
  | "endsAt"
  | "timeZone"
  | "rink"
> & { team?: Parameters<typeof clubCrest>[0] | null } & Partial<
    Pick<
      Game,
      | "status"
      | "result"
      | "home"
      | "lockerRoom"
      | "jersey"
      | "room"
      | "scheduleRoom"
    >
  >;

export const heroMatchup = (game: HeroGame) =>
  gameMatchup({
    team: game.team ? clubCrest(game.team) : { name: "" },
    opponent:
      game.kind === "practice"
        ? null
        : {
            name: game.opponent ? String(game.opponent) : "",
            colour: game.opponentColor,
            logoUrl: game.opponentLogo,
          },
    result: game.result,
    status: game.status,
    home: game.home,
  });
