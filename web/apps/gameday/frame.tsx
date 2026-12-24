import { serverNowMs } from "../../server-clock";
import type { Op } from "../queue-store";
import { gameKey, todayKey } from "./data";
import type { RallyBack } from "./game-links";
import type { Held } from "./gameday";
import type {
  Conflict,
  Game,
  GamePayload,
  Live,
  Payload,
  RosterPayload,
} from "./ops";
import type { GameStep, useGameTime } from "./steps";

export type Sent = "saved" | "waits" | "unsaved";

export type ScreenProps = {
  home?: boolean;
  game: Game;
  time: ReturnType<typeof useGameTime>;
  guild: string;
  online: boolean;
  ops: Op[];
  live: Live;
  held: Held | null;
  conflicts: Conflict[];
  /** Stores one change. "saved" and "unsaved" once the server has answered it, "waits" while it is still queued. */
  send: (payload: Payload, options?: { settle?: boolean }) => Promise<Sent>;
  /** Rebuild, Publish and Update: sent in turn after every change queued before them; the answer, or undefined while it waits. */
  sendInOrder: (payload: RosterPayload | GamePayload) => Promise<unknown>;
  resolve: (conflict: Conflict, replace: boolean) => Promise<void>;
  discard: () => Promise<void>;
  /** The game’s own team on Home or Calendar. */
  change: RallyBack;
  signIn: string;
  step: GameStep;
  onStep: (step: GameStep) => void;
  /** Alerts answered on this page, for the bell to keep as "Dealt with". */
  settled: { alerts: Game["alerts"]; forget: (id: string) => void };
};

export function rallyRoom(game: ScreenProps["game"], guild: string) {
  return {
    guild,
    gameId: game.id,
    team: game.team?.name ?? "",
    csrf: game.csrf,
    room: game.room,
    scheduleRoom:
      game.scheduleRoom ||
      (game.status === "scheduled" &&
        game.endsAt * 1000 > serverNowMs(game.serverClock))
        ? game.scheduleRoom
        : undefined,
    refresh: [gameKey(guild, game.id), todayKey(guild)],
  };
}
