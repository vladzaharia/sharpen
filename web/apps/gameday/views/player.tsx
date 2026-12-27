import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { SeasonLinksProvider } from "../../../parts/season/links";
import { lookOf } from "../../../parts/season/look";
import type { SideProps } from "../../../shell/area";
import { Task } from "../../../shell/side";
import { Empty, Pending } from "../../../ui";
import { PlayerReport } from "../../hone/player-report";
import { playersQuery, retryRead, todayQuery, unwatched } from "../data";
import { useOnline, type ViewProps } from "../gameday";
import { ListFailure } from "../home";
import { PlayerCard } from "../roster-player";
import { rallySeasonLinks } from "../season-tabs";

/** The player a side names, beside the list they were pressed in. */
export default function Player({
  team,
  guild,
  rest,
  onClose,
}: Pick<ViewProps, "team" | "guild"> & Pick<SideProps, "rest" | "onClose">) {
  const online = useOnline();
  const today = useQuery({ ...todayQuery(guild), refetchOnMount: unwatched });
  // The list under the side has read this already.
  const read = useQuery({
    ...playersQuery(guild, team.id),
    refetchOnMount: unwatched,
    retry: retryRead,
  });
  // Known since the side opened: a later read does not take the report away for a moment.
  const [known, setKnown] = useState(false);
  if (!known && read.data && !read.isFetching) setKnown(true);
  const players = read.data?.groups.flatMap((group) => group.players) ?? [];
  const player = players.find((item) => item.personId === rest);
  const alone = (body: React.ReactNode) => (
    <Task title="Player" paint="steel" onClose={onClose}>
      {body}
    </Task>
  );
  if (!read.data && (read.error || read.isPaused))
    return alone(
      <ListFailure
        error={read.error}
        online={online}
        retry={() => void read.refetch()}
      />,
    );
  // A list still being read may yet name them.
  if (!today.data || !read.data || (!player && read.isFetching))
    return alone(<Pending />);
  if (!player) return alone(<Empty>Player not found.</Empty>);
  return (
    <SeasonLinksProvider value={rallySeasonLinks}>
      <PlayerCard
        key={player.personId}
        player={player}
        players={players}
        me={read.data.viewer?.personId}
        look={lookOf(team, false)}
        guild={guild}
        csrf={today.data.csrf}
        team={team.id}
        onClose={onClose}
        plus={team.hone === "plus"}
      >
        {online && !read.isPaused && known && (
          <PlayerReport
            team={team}
            today={today.data}
            roster={read.data}
            personId={player.personId}
          />
        )}
      </PlayerCard>
    </SeasonLinksProvider>
  );
}
