import { useQueryClient } from "@tanstack/react-query";
import { Clock3, Globe, MapIcon, StickyNote } from "lucide-react";
import { Group, ListRow, RowList } from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { timingWords } from "../../../../src/copy";
import { findInMaps, sideOfRink } from "../../../rinks/browse";
import { BlockButton } from "../../../shell/account/block";
import { SideLink } from "../../../shell/area";
import { Task } from "../../../shell/side";
import { useWorkspace } from "../../../workspace";
import { calendarTime } from "../../calendar/dates";
import { PhoneButton } from "../../device/phone";
import { PlayerCoach } from "../../hone/entry";
import { SHARED } from "../../page-actions";
import { RulebookLink } from "../../rulebook-link";
import { AfterEvent } from "../after";
import { playerKey } from "../api";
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
  const { guild } = useWorkspace();
  const client = useQueryClient();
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
    <Task
      {...SHARED}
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
            mayTake: row.mayTake && state === "scheduled",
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
          {team && <RulebookLink game className={buttonClass({})} />}
          {data.ask && (
            <BlockButton
              guild={guild}
              target={{ source: "ask", askId: data.ask.askId }}
              onBlocked={() =>
                void client.invalidateQueries({ queryKey: playerKey(guild) })
              }
            />
          )}
        </div>
      </Group>
    </Task>
  );
}

/** The guide of the rink opens beside this page. */
export function GuideRow() {
  const { data } = useView();
  const side = sideOfRink(data.rink);
  if (!data.rink) return null;
  return (
    <ListRow
      lead={<MapIcon aria-hidden />}
      name={side ? "Rink guide" : "Find in Maps"}
      meta={data.rink}
      open={
        side ? (
          <SideLink side={side} />
        ) : (
          // biome-ignore lint/a11y/useAnchorContent: the row gives the link its name.
          <a href={findInMaps(data.rink)} target="_blank" rel="noreferrer" />
        )
      }
    />
  );
}
