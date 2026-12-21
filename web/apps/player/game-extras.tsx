import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { profileQuery } from "../../client";
import { GameAnnouncements } from "../game-announcements";
import { gameQuery, type Hero, homeQuery, type Read } from "./api";
import { GameDetailsLink } from "./game-link";
import { TeamEventRow } from "./shared";

/** A gathering is the same personal decision on Home, Calendar and the game.
 * Never match by opponent, title or date. The event can outlast the game. */
export function linkedEvents({ game, events }: Hero) {
  if (game.guest) return [];
  return (
    events?.filter(
      (event) =>
        event.teamId === game.teamId &&
        event.gameId === game.id &&
        (!event.game || event.game.id === game.id),
    ) ?? []
  );
}

export function GameExtras({
  hero,
  read,
  now,
  home = false,
}: {
  hero: Hero;
  read: Read<unknown>;
  now: number;
  home?: boolean;
}) {
  const { game, announcements } = hero;
  const { guildId: guild, csrf } = read;
  const profile = useQuery({ ...profileQuery(guild), enabled: false });
  if (game.guest) return null;
  const events = linkedEvents(hero);
  return (
    <>
      <GameAnnouncements
        gameId={game.id}
        reader={{
          guild,
          team: game.teamId,
          viewer: profile.data?.profile.discord_id ?? "",
          csrf,
          queryKey: home
            ? homeQuery(guild).queryKey
            : gameQuery(guild, game.id).queryKey,
        }}
        announcements={announcements}
        timeZone={game.timeZone}
        now={now}
        more={
          home && (
            <GameDetailsLink origin="home" gameId={game.id}>
              All announcements <ArrowRight size={17} aria-hidden />
            </GameDetailsLink>
          )
        }
      />
      {events.length > 0 && (
        <section className="player-game-events">
          <h2>Team events</h2>
          <ul className="calendar-list">
            {events.map((event) => (
              <TeamEventRow
                key={event.id}
                event={event}
                origin={home ? "home" : undefined}
                timeZone={game.timeZone}
                now={now}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
