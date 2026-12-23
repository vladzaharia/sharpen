import { LeagueStyles, SeasonLists } from "../../team/season-list";
import type { LeagueData } from "./league-changes";

/** The seasons as the old page lists them. */
export function OldSeasons({ data }: { data: LeagueData }) {
  return (
    <div className="league-desk stack">
      <LeagueStyles />
      <SeasonLists data={data} />
    </div>
  );
}
