import { createContext } from "react";
import type { Home } from "./data";

/** What a page of Rally adds to what every page tells the frame. */
export type RallyTold = {
  /** Read by the home page. */
  counts?: Pick<Home, "players" | "subs">;
  /** The alerts of the game shown, for the bell in the header. */
  alerts?: { count: number; open(): void };
};
export const RallyTells = createContext<(told: Partial<RallyTold>) => void>(
  () => {},
);
