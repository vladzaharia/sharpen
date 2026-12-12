import { Pending } from "../../../ui";
import { useHome } from "../data";
import type { ViewProps } from "../gameday";
import { useOnline } from "../gameday";
import { ListFailure } from "../home";
import { GamesSection } from "../home-manage";

export const title = "Schedule";

/** The team's games, from Home on a game day. */
export default function Games({ team, guild }: ViewProps) {
  const online = useOnline();
  const home = useHome(guild, team.id);
  if (home.error || (!home.data && home.isPaused))
    return (
      <ListFailure
        error={home.error}
        online={online}
        retry={() => void home.refetch()}
      />
    );
  if (!home.data) return <Pending />;
  return <GamesSection home={home.data} guild={guild} online={online} />;
}
