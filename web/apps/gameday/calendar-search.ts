import type { Search } from "../../router";
import { scopedSearch } from "../../workspace";
import { calendarSelection } from "../calendar/search";

/** Rally gets its one team from the captain's grant, never a list of player teams. */
export function rallySelection(search: Search) {
  const { teams: _teams, ...selection } = calendarSelection(search);
  return selection;
}

export function calendarLink(search: Search, guild: string, team?: string) {
  return {
    to: "/apps/gameday/team/$view" as const,
    params: { view: "calendar" as const },
    search: scopedSearch(search, guild, { ...rallySelection(search), team }),
  };
}
