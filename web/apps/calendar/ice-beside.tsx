import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  DoorOpen,
  IceSkate,
  ListChecks,
  Phone,
  Map as RinkMap,
  Users,
} from "lucide-react";
import { lazy, Suspense, useContext } from "react";
import { Group, ListRow, RowList } from "../../../packages/ui/src";
import { iceRoomHeading, POSTED_BY_RINK } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { gameSheet } from "../../../src/core/rink-guides";
import { useRinkBrowser } from "../../rinks/browse";
import { eventVenue } from "../../rinks/event";
import { playerPaths } from "../../routes";
import { useFrame } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { useWorkspace } from "../../workspace";
import { CalendarTrip } from "../device/calendar-trip";
import { usePhone } from "../device/phone-state";
import { calendarPlan } from "../device/plans";
import { type IceSession, sharpeningQuery } from "../player/api";
import { usePlayerIdentity } from "../player/app";
import { dayWord, timeParts } from "../player/next/words";
import { clock, playerSearch, plural } from "../player/shared";
import { cycleOf, dueWords } from "../player/skates/cycle";
import { useSkateLog } from "../player/skates/use-skate-log";
import { calendarDay } from "./dates";
import { iceClock, iceCount, iceVenue } from "./ice-listings";
import { PracticeTeam, TrainingLink } from "./training";

const Drills = lazy(() => import("./ice-drills"));
const ROW = { lead: true, fact: true, last: true };

type Trip = { leave: number; back?: number | null };

/** The whole day of one public skate: the way there, the rink, my skates and what to train. */
export function IceBeside({
  session,
  now,
  timeZone,
  trip,
  over,
  offline,
}: {
  session: IceSession;
  now: number;
  timeZone: string;
  trip?: Trip | null;
  /** It has begun or ended: nothing is left to plan. */
  over?: string;
  offline: boolean;
}) {
  const { startsAt, goingCount, gear } = session;
  const { guild } = useWorkspace();
  const phone = usePhone();
  const { pane } = useFrame();
  const day = dayWord(startsAt, now, timeZone);
  // A planned trip says its own times, down to the minute I am dressed.
  const planned =
    !over && !offline && !!phone && !!calendarPlan(phone, guild, { session });
  const times = planned ? (
    <CalendarTrip session={session} />
  ) : (
    <dl className="calendar-ice-beside__times">
      {[
        ["Leave", trip?.leave] as const,
        ["Ice time", startsAt] as const,
        trip
          ? (["Home", trip.back] as const)
          : (["Until", session.endsAt] as const),
      ].map(
        ([label, at]) =>
          typeof at === "number" && (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <time dateTime={new Date(at * 1000).toISOString()}>
                  {timeParts(at, timeZone).time}
                </time>
              </dd>
            </div>
          ),
      )}
    </dl>
  );
  return (
    <Touches of={`ice-${session.key}`} title={day} paint="black">
      {pane ? <Group name={day}>{times}</Group> : times}
      <Where session={session} timeZone={timeZone} ended={over === "Ended"} />
      {(gear || goingCount > 0) && (
        <Group
          name="Session"
          fact={gear && goingCount > 0 ? iceCount(session) : undefined}
        >
          <RowList label="Session" cells={ROW}>
            {gear ? (
              <ListRow
                lead={<ListChecks aria-hidden />}
                name={gear}
                meta="Gear"
              />
            ) : (
              <ListRow
                lead={<Users aria-hidden />}
                name={iceCount(session)}
                meta="Going"
              />
            )}
          </RowList>
        </Group>
      )}
      {!over && <Skates session={session} timeZone={timeZone} />}
      {!offline && <Training session={session} ended={over === "Ended"} />}
    </Touches>
  );
}

function Where({
  session,
  timeZone,
  ended,
}: {
  session: IceSession;
  timeZone: string;
  ended: boolean;
}) {
  const rinks = useRinkBrowser();
  const venue = iceVenue(session);
  const guide = eventVenue(venue);
  const { source, lockerRooms } = session;
  const { rink: rinkClock } = iceClock(session, timeZone);
  const room = lockerRooms ? POSTED_BY_RINK : !ended && guide?.checkIn;
  const place = [venue.rink, venue.surface].filter(Boolean).join(" ");
  return (
    <Group name="Where">
      <RowList label="Where" cells={ROW}>
        <ListRow
          lead={<RinkMap aria-hidden />}
          name={place}
          meta={guide?.address}
          open={
            guide && (
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() =>
                  rinks.show(
                    guide.id,
                    gameSheet(guide, venue.rink, venue.surface),
                  )
                }
              />
            )
          }
        />
        {room && (
          <ListRow
            lead={<DoorOpen aria-hidden />}
            name={
              lockerRooms && !/^\d/.test(lockerRooms)
                ? lockerRooms
                : [iceRoomHeading(lockerRooms), lockerRooms]
                    .filter(Boolean)
                    .join(" ")
            }
            meta={room}
          />
        )}
        {source && rinkClock && source.timeZone !== timeZone && (
          <ListRow name={source.areaName} fact={rinkClock} />
        )}
        {guide?.phone && (
          <ListRow
            lead={<Phone aria-hidden />}
            name="Call the rink"
            open={<a href={`tel:${guide.phone}`}>{null}</a>}
          />
        )}
      </RowList>
    </Group>
  );
}

/** What my steel has left, and the sharpening of that day: mine, or one with room. */
function Skates({
  session,
  timeZone,
}: {
  session: IceSession;
  timeZone: string;
}) {
  const workspace = useWorkspace();
  const { guild } = workspace;
  const { data: me } = usePlayerIdentity();
  const on = moduleOn(workspace, "sharpening") && !!me?.registered;
  const { data } = useQuery({ ...sharpeningQuery(guild), enabled: on });
  const { log } = useSkateLog(data);
  if (!on || !data?.registered) return null;
  const sameDay = (at: number) =>
    at < session.startsAt &&
    calendarDay(at, timeZone) === calendarDay(session.startsAt, timeZone);
  const mine = data.reservations.find(({ at }) => sameDay(at));
  const free = data.sessions.find(
    (row) =>
      !row.closed &&
      !row.full &&
      !row.mine &&
      !row.opensAt &&
      row.endsAt > data.now &&
      sameDay(row.startsAt),
  );
  // The pair that needs steel first speaks for the bag.
  const [worst] = (log?.pairs ?? [])
    .map(({ id, interval }) => ({
      used: log ? cycleOf(log, id).skates.length : 0,
      every: interval,
    }))
    .sort((a, b) => a.every - a.used - (b.every - b.used));
  const due = worst && dueWords(worst.used, worst.every);
  if (!mine && !free && !due) return null;
  const soon = worst && worst.every - worst.used <= 2;
  return (
    <Group name="Skates">
      <RowList label="Skates" cells={ROW}>
        <ListRow
          lead={<IceSkate aria-hidden />}
          name={
            mine
              ? `Slot ${mine.slot}, ${clock(mine.at, timeZone)}`
              : free
                ? "Reserve a slot"
                : "My skates"
          }
          meta={
            mine
              ? mine.hollow
              : free &&
                `${clock(free.startsAt, timeZone)} to ${clock(free.endsAt, timeZone)}, ${plural(free.free, "slot")} left`
          }
          fact={
            !mine &&
            due && (
              <span
                className="calendar-ice-beside__due"
                data-soon={soon || undefined}
              >
                {due}
              </span>
            )
          }
          open={
            <Link to={playerPaths.sharpening} search={playerSearch(guild)}>
              {null}
            </Link>
          }
        />
      </RowList>
    </Group>
  );
}

function Training({ session, ended }: { session: IceSession; ended: boolean }) {
  const staff = useContext(PracticeTeam);
  const { data: me } = usePlayerIdentity();
  const team =
    !staff && me?.registered && me.personId ? me.teams[0] : undefined;
  const link = <TrainingLink session={session} ended={ended} />;
  if (ended || !team)
    return <div className="calendar-ice-beside__training">{link}</div>;
  return (
    <Group name="Take a drill">
      <Suspense>
        <Drills team={team.id} goalie={(session.as ?? me?.kind) === "goalie"} />
      </Suspense>
      {link}
    </Group>
  );
}
