import {
  Globe,
  IdCard,
  LayoutDashboard,
  ListChecks,
  MessageSquare,
  Radius,
  ScanLine,
  Settings,
  Shield,
  Tags,
  Trophy,
  Users,
} from "lucide-react";
import { SHARPENING_MODULE, TEAM_MANAGEMENT } from "../src/copy";

export const overview = {
  to: "/dashboard",
  label: "Overview",
  icon: LayoutDashboard,
} as const;
export const scan = {
  to: "/apps/sharpening",
  label: "Scan",
  icon: ScanLine,
} as const;
export const sessions = {
  to: "/sessions",
  label: "Sessions",
  icon: ListChecks,
} as const;
export const people = {
  to: "/profiles",
  label: "People",
  icon: Users,
} as const;
export const games = { to: "/games", label: "Games", icon: Trophy } as const;
export const players = {
  to: "/players",
  label: "Players",
  icon: IdCard,
} as const;
export const teams = { to: "/teams", label: "Teams", icon: Shield } as const;
export const league = { to: "/league", label: "League", icon: Globe } as const;
export const hollows = {
  to: "/hollows",
  label: "Hollows",
  icon: Radius,
} as const;
export const requests = {
  to: "/requests",
  label: "Requests",
  icon: MessageSquare,
} as const;
export const labels = { to: "/labels", label: "Labels", icon: Tags } as const;
export const settings = {
  to: "/settings",
  label: "Settings",
  icon: Settings,
} as const;

export type NavItem =
  | typeof overview
  | typeof scan
  | typeof sessions
  | typeof people
  | typeof games
  | typeof players
  | typeof teams
  | typeof league
  | typeof hollows
  | typeof requests
  | typeof labels
  | typeof settings;

export type ModuleId = "server" | "team" | "sharpening";
export type NavGroup = {
  module: ModuleId;
  /** Names the module; the server's own groups have none. */
  heading?: string;
  items: readonly NavItem[];
};

/** What the Teams module is doing for this person, as the menu needs it. */
export type TeamsState = {
  /** Team management is on for this server. */
  on: boolean;
  players: boolean;
  manager: boolean;
};

/** An operator's menu: Team management before Sharpening; a module that is off drops its whole group. */
export function operatorGroups({
  scheduler,
  teams: state,
}: {
  scheduler: boolean;
  teams: TeamsState;
}): NavGroup[] {
  // Organizer-only members may schedule and nothing else.
  if (scheduler) return [{ module: "server", items: [sessions] }];
  const teamItems: NavItem[] = [
    ...(state.on ? [games] : []),
    ...(state.on && state.players ? [players] : []),
    people,
    ...(state.on ? [teams] : []),
    ...(state.on && state.manager ? [league] : []),
  ];
  // With Teams off, People still serves Sharpening and keeps its place there.
  const sharpeningItems: NavItem[] = [
    scan,
    sessions,
    hollows,
    requests,
    labels,
    ...(state.on ? [] : [people]),
  ];
  const groups: NavGroup[] = [{ module: "server", items: [overview] }];
  if (state.on)
    groups.push({
      module: "team",
      heading: TEAM_MANAGEMENT,
      items: teamItems,
    });
  groups.push({
    module: "sharpening",
    heading: SHARPENING_MODULE,
    items: sharpeningItems,
  });
  groups.push({ module: "server", items: [settings] });
  return groups;
}
