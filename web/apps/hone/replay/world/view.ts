import type {
  Kind,
  SentHead,
  Side,
  XY,
} from "../../../../../src/team/coaching/record/form";
import type { GameRecord } from "../../../../../src/team/coaching/record/judge";

/** What the page may show of a sweater at a moment. No number: an empty back. */
export type Look = {
  side: Side;
  kind: Kind;
  /** 0 to 100: that it is this kind. Ask `countsAs` before measuring. */
  kindSure: number;
  color: number | null;
  /** The true color of this sweater, where the record has one. Drawn only. */
  kit?: string;
  number: number | null;
  /** 0 to 100: that it is this number at this moment. */
  sure: number;
};
export type Moved = { id: number; at: XY };
/** Whose figures over time this reader may see. */
export type Whose = "all" | number[];

/** From above and 3D take the same. Times are film time in seconds. */
export type ViewProps = {
  cuts?: import("./place").Cuts;
  /** An active answer, or a comparison using the original places. */
  readOnly?: boolean;
  comparing?: boolean;
  /** Pass lengths and lane status are visible below the picture. */
  passingOpen?: boolean;
  review?: boolean;
  passing?: { pin?: number; receiver?: number; origin?: number };
  /** One result for the picture, the passing panel and the spoken controls. */
  found?: import("./seen").Scene;
  record: GameRecord;
  head: SentHead;
  now: number;
  playing: boolean;
  /** The path of the player the page follows. */
  chosen?: number;
  choose(id?: number): void;
  look(id: number, at: number): Look;
  figures: Whose;
  moved: Moved[];
  /** Only while paused. Nothing: everybody back. */
  move(one?: Moved): void;
};
