import { useQuery } from "@tanstack/react-query";
import { profileQuery } from "../../../client";
import { GameAnnouncements } from "../../game-announcements";
import { type Hero, homeQuery } from "../api";
import { useHome } from "./context";

/** What Captains wrote about the game, one at a time, until it is dismissed. */
export function News({ hero: { game, announcements } }: { hero: Hero }) {
  const { data, now } = useHome();
  const { guildId: guild, csrf } = data;
  const profile = useQuery({ ...profileQuery(guild), enabled: false }).data;
  if (game.guest || !announcements?.length) return null;
  return (
    <GameAnnouncements
      gameId={game.id}
      reader={{
        guild,
        team: game.teamId,
        viewer: profile?.profile.discord_id ?? "",
        csrf,
        queryKey: homeQuery(guild).queryKey,
      }}
      announcements={announcements}
      timeZone={game.timeZone}
      now={now}
    />
  );
}
