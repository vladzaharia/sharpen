import { createContext } from "react";
import type { HoneData } from "../../../../src/team/coaching/view";
import type { LoadNet, NetCut } from "./paired";

// Reading or rendering a review doesn't require a browser. Only the
// top-level provider constructs the authenticated request functions.
export type Asset = {
  part?: number;
  map?: 1;
  plays?: 1;
  sightings?: 1;
  highlights?: 1;
  puck?: 1;
  motion?: 1;
  jersey?: number;
  color?: number;
};
export type ReadReplay = ((
  id: string,
  asset: Asset,
  signal: AbortSignal,
) => Promise<Response>) & {
  movieUrl?: (id: string, part: number) => URL;
  /** The film's numbers: a player's with a jersey, the team's without. */
  figures?: (
    id: string,
    jersey: { number: number; color: number } | undefined,
    signal: AbortSignal,
  ) => Promise<Response>;
};
export const ReadContext = createContext<ReadReplay | undefined>(undefined);

export const AngleContext = createContext<
  | {
      replays: HoneData["replays"];
      tracks: Map<string, NetCut[]>;
      clip: LoadNet;
    }
  | undefined
>(undefined);
