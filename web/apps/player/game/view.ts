import { createContext, type ReactNode, useContext } from "react";
import type { PlayerGame, PlayerMe, Read } from "../api";
import type { Trip } from "../trip";
import type { useMatchup } from "./state";

/** What every part of the page of one game knows about it. */
export type GameView = {
  data: Read<PlayerGame>;
  me?: PlayerMe;
  /** In seconds, by the clock of the server. */
  now: number;
  state: ReturnType<typeof useMatchup>["state"];
  trip?: Trip;
  /** I play for this team, so its people and its lines are mine to see. */
  team: boolean;
  plus: boolean;
  /** Every seat for me is taken. */
  full: boolean;
  /** Why the page may be old. */
  wrong: ReactNode;
};
export const ViewContext = createContext<GameView | null>(null);
export function useView(): GameView {
  const view = useContext(ViewContext);
  if (!view) throw new Error("Not on the page of a game");
  return view;
}
