import { createContext } from "react";
import type {
  TapPress,
  Taps,
} from "../../../../src/team/coaching/record/tap-types";
import type { HoneData } from "../../../../src/team/coaching/view";
import type { LoadNet, NetCut } from "./paired";
import type {
  NumberChange,
  NumberChanged,
  NumberChanges,
} from "./wrong-number";

// Reading or rendering a review doesn't require a browser. Only the
// top-level provider constructs the authenticated request functions.
type FilmAsset = {
  part?: number;
  map?: 1;
  plays?: 1;
  sightings?: 1;
  highlights?: 1;
  puck?: 1;
  goals?: 1;
  motion?: 1;
  jersey?: number;
  color?: number;
};
export type RecordAsset =
  | { record: "head" | "shifts"; more?: 1; minute?: never }
  | { record: "paths"; minute?: never; more?: never }
  | {
      record: "body" | "places" | "movement" | "puck" | "numbers";
      minute: number;
      more?: never;
    };
export type Asset =
  | (FilmAsset & { record?: never; minute?: never; more?: never })
  | (RecordAsset & { [K in keyof FilmAsset]?: never });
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
  /** A film's numbers put right by hand: a Captain's and an Alternate's. */
  numbers?: {
    list: (id: string, signal: AbortSignal) => Promise<NumberChanges>;
    change: (id: string, change: NumberChange) => Promise<NumberChanged>;
  };
  /** The reader's shifts that are not known to be theirs, and their answers. */
  taps?: {
    read: (id: string, signal: AbortSignal) => Promise<Taps>;
    press: (id: string, press: TapPress) => Promise<Taps>;
  };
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

/** Set where the player is opened to fill the screen: `back` is called when it no
 * longer does, `whole` opens the clip in its game. */
export const OpensWide = createContext<
  { back: () => void; whole: boolean } | undefined
>(undefined);
