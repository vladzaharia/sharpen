import type { ReactElement, ReactNode } from "react";
import type { Paint } from "../../../packages/ui/src/paint";
import type { ServerClock } from "../../server-clock";
import type { Waits } from "./waits";

export type TeamKind = "game" | "practice" | "event";
export type IceKind = "stick-puck" | "drop-in";
export type Category = "team" | IceKind | "sharpening";
/** `asks` keeps what still waits for the person's own answer. */
export type CalendarMode = "mine" | "all" | "asks";
export type CalendarView = "agenda" | "month";
export type CalendarTeam = { id: string; name: string };

export type CalendarRange = {
  /** Inclusive server dates for the read, covering both the grid and agenda. */
  from: string;
  to: string;
  day: string;
  today: string;
  view: CalendarView;
};

export type DayState = {
  sign: ReactElement;
  text: string;
  /** Said instead where the row is narrow. */
  short?: string;
  waits?: Waits;
};

/** How a plan looks as one line of the calendar. */
export type DayLook = {
  name: string;
  /** The name is an opponent's, so "vs" may stand before it. */
  versus?: boolean;
  sign: ReactElement;
  paint: Paint;
  /** Called off, in one word. */
  off?: "Cancelled" | "Postponed";
  states?: DayState[];
  score?: { digits: string; word: string };
  place?: string;
  /** What happens at the time of an open line, such as "Puck drop". */
  word?: string;
  /** What stands at the end of the opened line in place of the time, when the poster has the time. */
  end?: string;
};

export type CalendarItem = {
  /** Stable across both views, independent of position, date or title. */
  key: string;
  kind: TeamKind | IceKind | "sharpening";
  startsAt: number;
  endsAt?: number;
  /** Where it is, when that is not the calendar's zone. Its day and hour are read there. */
  timeZone?: string;
  teamId?: string;
  rinkId?: string;
  mine?: boolean;
  canPick?: boolean;
  /** It waits for the person's own answer. */
  asks?: boolean;
  look: DayLook;
  /** What stands under its line once it is open. */
  body: ReactNode;
};

export type CalendarIceFilter = {
  /** Visible dates. Counts and incomplete rink schedules refer to this window. */
  from: string;
  to: string;
  types: IceKind[];
  rinks: string[];
  region?: string;
  mode: CalendarMode;
};

export type CalendarIce = {
  items: CalendarItem[];
  types: IceKind[];
  arenas: {
    rinkId: string;
    name: string;
    region?: string;
    listings: { kind: IceKind }[];
  }[];
  regions: { id: string; name: string }[];
  busy?: boolean;
  unavailable?: boolean | ((filter: CalendarIceFilter) => boolean);
  notice?: ReactNode | ((filter: CalendarIceFilter) => ReactNode);
  /** Asks again, after it could not be read. */
  retry?: () => void;
  timeZone?: string;
  now?: number;
  serverClock?: ServerClock;
};

export type CalendarFilters = {
  mode: CalendarMode;
  types: Category[];
  /** Which of a team's plans, when not all of them. */
  include?: TeamKind[];
  rinks: string[];
  region?: string;
  teams: string[];
};
