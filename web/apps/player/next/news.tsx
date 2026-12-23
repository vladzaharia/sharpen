import { useQuery } from "@tanstack/react-query";
import { profileQuery } from "../../../client";
import { useDismissal } from "../../announcement-dismissal";
import { unreadAnnouncements } from "../../announcement-notices";
import { type Hero, homeQuery } from "../api";
import { NewsGroup } from "../game/news";
import { useHome } from "./context";

/** What the Captains wrote about the game of this pane, and what of it is new to me. */
export function useHomeNews(hero?: Hero) {
  const { data } = useHome();
  const { guildId: guild, csrf } = data;
  const viewer = useQuery({ ...profileQuery(guild), enabled: false }).data;
  const game = hero?.game;
  const news = ((!game?.guest && hero?.announcements) || []).filter(
    ({ gameId, audience, text }) =>
      gameId === game?.id && audience === "team" && text.trim(),
  );
  const reader = {
    guild,
    team: game?.teamId ?? "",
    viewer: viewer?.profile.discord_id ?? "",
    csrf,
    queryKey: homeQuery(guild).queryKey,
  };
  const { local, dismiss } = useDismissal(reader, game?.id ?? "");
  return { news, unread: unreadAnnouncements(news, local), dismiss };
}

export function News({
  hero: { game },
  ...said
}: { hero: Hero } & ReturnType<typeof useHomeNews>) {
  const { data, now } = useHome();
  return (
    <NewsGroup
      {...said}
      guild={data.guildId}
      timeZone={game.timeZone}
      now={now}
    />
  );
}
