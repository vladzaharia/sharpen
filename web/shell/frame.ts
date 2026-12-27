import { createContext, useContext } from "react";
import type { Volume } from "../../packages/ui/src/tokens";
import type { AppId } from "../../src/core/app-names";
import type { Entry } from "../../src/shell/directory";
import type { Level } from "../../src/shell/level";
import type { Bar } from "../../src/shell/places";

/** What the shell knows and a screen may ask for. */
export type Frame = {
  app: AppId;
  /** Undefined until the team is loaded: neither Hone+ nor Training is named before. */
  level: Level | undefined;
  volume: Volume;
  /** Every place this person may open, with its facts. */
  entries: Entry[];
  /** Answers only a search finds: a drill, a rink, a player. */
  answers: Entry[];
  onSeek?: () => void;
  bar: Bar;
  /** The place the page belongs to. */
  here: Entry | undefined;
  /** The third pane from 1100 px, null below. */
  pane: HTMLElement | null;
  /** Across the page and its pane from 1100 px, where the views of a page stand; null below. */
  views: HTMLElement | null;
  /** Where "Details" goes among the quiet actions below 1100 px, null when the page has none. */
  quiet: HTMLElement | null;
  /** Opens Everything; on a phone its page, wider it moves the focus to the search. */
  openEverything(): void;
};
/** Where what stands beside a page goes. Every frame provides it, one of an app or not. */
export type Pane = Pick<Frame, "pane" | "quiet">;
export const PaneContext = createContext<Pane | null>(null);
export function usePane(): Pane {
  const pane = useContext(PaneContext);
  if (!pane) throw new Error("Outside a frame");
  return pane;
}
export const FrameContext = createContext<Frame | null>(null);
export function useFrame(): Frame {
  const frame = useContext(FrameContext);
  if (!frame) throw new Error("Outside the shell");
  return frame;
}
