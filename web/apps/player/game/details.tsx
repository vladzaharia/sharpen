import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Globe, MapIcon, StickyNote } from "lucide-react";
import type { ReactNode } from "react";
import { Group, ListRow, RowList, Sheet } from "../../../../packages/ui/src";
import { rinkGuideFor } from "../../../../src/core/rink-guides";
import { profileQuery } from "../../../client";
import { playerPaths } from "../../../routes";
import { calendarTime } from "../../calendar/dates";
import { PhoneButton } from "../../device/phone";
import { GameAnnouncements } from "../../game-announcements";
import { PlayerCoach } from "../../hone/entry";
import { RulebookLink } from "../../rulebook-link";
import { AfterEvent } from "../after";
import { gameQuery } from "../api";
import { Duties } from "../duties";
import { ROW } from "../rows";
import { currentOffer, dateShort, OfferRow } from "../shared";
import { useView } from "./view";

/** What belongs to this game of all that stands on Home. */
export const extrasOf = ({ data, team }: ReturnType<typeof useView>) => {
  const { hero, game } = data;
  const same =
    team && hero.game.id === game.id && hero.game.teamId === game.teamId;
  return {
    news: (same && hero.announcements) || [],
    events: (same && hero.events) || [],
  };
};

export function Details({
  coach = false,
  onClose,
}: {
  /** The film has no block of its own on the page. */
  coach?: boolean;
  onClose(): void;
}) {
  const view = useView();
  const { data, now, state, team } = view;
  const { game } = data;
  const active = state === "scheduled" || state === "started";
  const { events } = extrasOf(view);
  const offer =
    active && currentOffer(data.sharpening, now) ? data.sharpening : null;
  const { visitor } = calendarTime(game);
  return (
    <Sheet
      title="Details"
      paint="accent"
      fact={dateShort(game.startsAt, game.timeZone)}
      onClose={onClose}
    >
      <News />
      {game.mine?.note && (
        <Group name="Your note">
          <RowList label="Your note" cells={{ lead: true }}>
            <ListRow lead={<StickyNote aria-hidden />} name={game.mine.note} />
          </RowList>
        </Group>
      )}
      {active && team && (
        <Duties gameId={game.id} count={game.dutyCount} rows={data.duties} />
      )}
      {events.length > 0 && (
        <Group name="After">
          {events.map((event) => (
            <AfterEvent
              key={event.id}
              event={event}
              zone={game.timeZone}
              now={now}
            />
          ))}
        </Group>
      )}
      {offer && (
        <Group name="Your skates">
          <ul className="player-rows" aria-label="Sharpening">
            <OfferRow offer={offer} now={now} timeZone={game.timeZone} />
          </ul>
        </Group>
      )}
      {coach && team && <PlayerCoach row={game} ended={now >= game.endsAt} />}
      <Group name="More">
        <RowList label="More" cells={ROW}>
          {visitor && <ListRow lead={<Globe aria-hidden />} name={visitor} />}
          <GuideRow />
        </RowList>
        <div className="stride-game-before__more">
          {!data.ask && (active || state === "ended" || state === "final") && (
            <PhoneButton
              gameId={game.id}
              startsAt={game.startsAt}
              returning={!active}
            />
          )}
          {team && <RulebookLink game />}
        </div>
      </Group>
    </Sheet>
  );
}

/** The guide of the rink stands on this page too, under its own tab. */
export function GuideRow() {
  const { data } = useView();
  const guide = rinkGuideFor(data.rink);
  if (!guide) return null;
  return (
    <ListRow
      lead={<MapIcon aria-hidden />}
      name="Rink guide"
      meta={data.rink || undefined}
      open={<GuideLink gameId={data.game.id}>{null}</GuideLink>}
    />
  );
}
export function GuideLink({
  gameId,
  className,
  children,
}: {
  gameId: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      className={className}
      to={playerPaths.game}
      params={{ gameId }}
      search={(current) => ({
        ...current,
        tab: "rink",
        entry: undefined,
        section: undefined,
        topic: undefined,
        detail: undefined,
      })}
    >
      {children}
    </Link>
  );
}

function News() {
  const view = useView();
  const { data, now } = view;
  const { news } = extrasOf(view);
  const profile = useQuery({
    ...profileQuery(data.guildId),
    enabled: false,
  }).data;
  if (!news.length) return null;
  return (
    <GameAnnouncements
      gameId={data.game.id}
      reader={{
        guild: data.guildId,
        team: data.game.teamId,
        viewer: profile?.profile.discord_id ?? "",
        csrf: data.csrf,
        queryKey: gameQuery(data.guildId, data.game.id).queryKey,
      }}
      announcements={news}
      timeZone={data.game.timeZone}
      now={now}
    />
  );
}
