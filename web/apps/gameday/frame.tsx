import { createContext, type ReactNode, useContext } from "react";
import { serverNowMs } from "../../server-clock";
import type { Op } from "../queue-store";
import { gameKey, todayKey } from "./data";
import type { RallyBack } from "./game-links";
import type { Held } from "./gameday";
import {
  type Conflict,
  type Game,
  type GamePayload,
  gameTeam,
  type Live,
  type Payload,
  type RosterPayload,
} from "./ops";
import { RallyPage } from "./page";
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

const GameControls = createContext<{
  team?: ReturnType<typeof gameTeam>;
  back?: RallyBack;
  loading: boolean;
  title: string;
}>({ loading: false, title: "Game" });

/** What every state of one game says about itself, whichever part of it is shown. */
export function GameShell({
  rink,
  game,
  back,
  loading,
  information,
  children,
}: {
  game?: Game;
  rink?: boolean;
  back: RallyBack;
  loading: boolean;
  information: boolean;
  children: ReactNode;
}) {
  return (
    <GameControls
      value={{
        team: gameTeam(game),
        back,
        loading,
        title: rink ? "Rink guide" : information ? "Game details" : "Game",
      }}
    >
      {children}
    </GameControls>
  );
}

export function GamePage({ children }: { children: ReactNode }) {
  const { team, back, loading, title } = useContext(GameControls);
  return (
    <RallyPage title={title} team={team} teamLoading={loading} back={back} wide>
      {children}
    </RallyPage>
  );
}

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
