import { Link } from "@tanstack/react-router";
import { Clock3, Globe, MapIcon, StickyNote } from "lucide-react";
import type { ReactNode } from "react";
import { Group, ListRow, RowList, Sheet } from "../../../../packages/ui/src";
import { timingWords } from "../../../../src/copy";
import { rinkGuideFor } from "../../../../src/core/rink-guides";
import { playerPaths } from "../../../routes";
import { calendarTime } from "../../calendar/dates";
import { PhoneButton } from "../../device/phone";
import { PlayerCoach } from "../../hone/entry";
import { RulebookLink } from "../../rulebook-link";
import { AfterEvent } from "../after";
import { Duties } from "../duties";
import { timingOf } from "../game-reply";
import { ROW } from "../rows";
import { currentOffer, dateShort, OfferRow } from "../shared";
import { News } from "./news";
import { useView } from "./view";

/** The plans around this game, of all that stand on Home. */
const eventsOf = ({ data, team }: ReturnType<typeof useView>) => {
  const { hero, game } = data;
  const same =
    team && hero.game.id === game.id && hero.game.teamId === game.teamId;
  return (same && hero.events) || [];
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
  const events = eventsOf(view);
  const offer =
    active && currentOffer(data.sharpening, now) ? data.sharpening : null;
  const { visitor } = calendarTime(game);
  const { mine } = game;
  const timing =
    mine && mine.status !== "out"
      ? timingWords(
          timingOf(mine.late, mine.leavesEarly),
          mine.runningLate?.minutes,
        )
      : null;
  return (
    <Sheet
      title="Details"
      paint="accent"
      fact={dateShort(game.startsAt, game.timeZone)}
      onClose={onClose}
    >
      <News />
      {(mine?.note || timing) && (
        <Group name="Your note">
          <RowList label="Your note" cells={{ lead: true }}>
            {timing && <ListRow lead={<Clock3 aria-hidden />} name={timing} />}
            {mine?.note && (
              <ListRow lead={<StickyNote aria-hidden />} name={mine.note} />
            )}
          </RowList>
        </Group>
      )}
      {active && team && (
        <Duties
          gameId={game.id}
          count={game.dutyCount}
          // Nothing is passed on once the puck has dropped.
          rows={data.duties.map((row) => ({
            ...row,
            mayPass: row.mayPass && state === "scheduled",
          }))}
        />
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
