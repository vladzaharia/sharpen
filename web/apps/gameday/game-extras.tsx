import type { ScreenProps } from "./frame";
import { RallyAnnouncements } from "./game-announcements";
import { useRallyQueues } from "./queues";

export function GameExtras({ props }: { props: ScreenProps }) {
  const { game, guild, home, time } = props;
  const { team, viewer, privateUnavailable } = useRallyQueues();
  if (
    privateUnavailable ||
    game.guildId !== guild ||
    game.teamId !== team ||
    game.team?.id !== team ||
    game.viewer.discordId !== viewer.discordId ||
    game.viewer.personId !== viewer.personId
  )
    return null;
  return (
    <div className="gd-game-extras">
      <RallyAnnouncements game={game} now={time.nowMs / 1000} home={home} />
    </div>
  );
}
