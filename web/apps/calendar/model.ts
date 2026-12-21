import type { ReactNode } from "react";
import type { CrestTeam } from "../../brand";
import type { ServerClock } from "../../server-clock";

export type TeamKind = "game" | "practice" | "event";
export type IceKind = "stick-puck" | "drop-in";
export type Category = "team" | IceKind | "sharpening";
export type CalendarMode = "mine" | "all";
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

export type CalendarItem = {
  /** Stable across both views, independent of position, date or title. */
  key: string;
  kind: TeamKind | IceKind | "sharpening";
  startsAt: number;
  endsAt?: number;
  teamId?: string;
  rinkId?: string;
  mine?: boolean;
  canPick?: boolean;
  marker?: CrestTeam | null;
  row: ReactNode;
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
  timeZone?: string;
  now?: number;
  serverClock?: ServerClock;
};

export type CalendarFilters = {
  mode: CalendarMode;
  types: Category[];
  include?: TeamKind;
  rinks: string[];
  region?: string;
  teams: string[];
};
