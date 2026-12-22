import {
  ArrowUpRight,
  CalendarX,
  Check,
  Info,
  MapPin,
  Shirt,
  Ticket,
  Users,
} from "lucide-react";
import { useContext } from "react";
import {
  Action,
  Actions,
  Button,
  Choice,
  Climb,
  Clock,
  Facts,
  Failure,
  Foot,
  Group,
  ListRow,
  Poster,
  RowList,
} from "../../../packages/ui/src";
import { colors } from "../../../packages/ui/src/tokens";
import { IM_GOING, iceRoomHeading, POSTED_BY_RINK } from "../../../src/copy";
import { eventVenue, RinkPlace } from "../../rinks/event";
import type { ServerClock } from "../../server-clock";
import { DetailsPlace } from "../../shell/place";
import { Touches } from "../../shell/side";
import { usePageDetail } from "../../use-page-search";
import { CalendarTrip } from "../device/calendar-trip";
import type { IceSession } from "../player/api";
import { DirectionsAction } from "../player/next/parts";
import { useNeedsSignal } from "../player/next/signal";
import { dayWord, timeParts } from "../player/next/words";
import { clock } from "../player/shared";
import { useIceTrip } from "../player/trip";
import { iceExpired, useIceChoice, useIceOnline } from "./ice-choice";
import {
  iceClock,
  iceCount,
  iceLabels,
  iceRole,
  iceVenue,
} from "./ice-listings";
import type { DayLook } from "./model";
import { CalendarEntry } from "./row";
import { GoalNet, Stick } from "./signs";
import { TrainingLink } from "./training";

export const signOf = ({ kind }: IceSession, size: number) =>
  kind === "drop-in" ? <GoalNet size={size} /> : <Stick size={size} />;

/** Open ice, cooler than the snow of a drop-in. */
const ICE = { team: colors.frost };

/** Public ice as one line of the calendar. */
export function iceLook(
  session: IceSession,
  now: number,
  timeZone: string,
): DayLook {
  const { startsAt, endsAt, mine, as, kind, spots } = session;
  const venue = iceVenue(session);
  const over = now >= endsAt;
  return {
    name: iceLabels(session).row,
    sign: signOf(session, 32),
    paint: over ? "steel" : kind === "drop-in" ? "snow" : ICE,
    states: [
      ...(mine
        ? [
            {
              sign: <Check aria-hidden />,
              text: as ? `Going, ${iceRole(as).toLowerCase()}` : "Going",
            },
          ]
        : spots && now < startsAt
          ? [{ sign: <Ticket aria-hidden />, text: spots }]
          : []),
    ],
    place: [venue.rink, venue.surface].filter(Boolean).join(" "),
    end: over ? undefined : (spots ?? ""),
    word: iceClock(session, timeZone).visitor || undefined,
  };
}

/** Public ice, opened: whether I go, as what, and what the rink says. */
export function IceDay({
  session,
  now,
  timeZone,
  serverClock,
  found,
}: {
  session: IceSession;
  now: number;
  timeZone: string;
  serverClock?: ServerClock;
  /** Find ice knows the way there and back, and stays open after an answer. */
  found?: { trip: { leave: number; back: number }; onDone(): void };
}) {
  const { close } = usePageDetail("iceTime");
  const offline = !useIceOnline();
  const noSignal = useNeedsSignal("Your pick needs a signal");
  const guide = useContext(CalendarEntry)?.publicIceGuide;
  const expired = iceExpired(session, now);
  const { choices, current, pending, error, available, save } = useIceChoice(
    session,
    { expired, offline, serverClock, onDone: found?.onDone ?? close },
  );
  const { kind, source, startsAt, mine, spots, gear } = session;
  const venue = iceVenue(session);
  const { visitor, rink } = iceClock(session, timeZone);
  const { title, subtitle } = iceLabels(session);
  const checkIn = session.lockerRooms
    ? `${session.lockerRooms} · ${POSTED_BY_RINK}`
    : expired !== "Ended" && eventVenue(venue)?.checkIn;
  const day = dayWord(startsAt, now, timeZone);
  const time = timeParts(startsAt, timeZone);
  const planned = useIceTrip(session);
  const trip = found?.trip ?? planned;
  const going =
    mine &&
    (session.as ? `going, ${iceRole(session.as).toLowerCase()}` : "going");
  const zone = source?.timeZone;
  const place = [venue.rink, venue.surface].filter(Boolean).join(" ");
  const roles = choices.flatMap((choice) =>
    choice === "going" ? [] : [choice],
  );
  return (
    <>
      <Poster
        lede={expired ?? (going ? `${day}, ${going}` : day)}
        lines={[expired ? day : time.time]}
        width={expired ? 1 : 0.6}
        aside={
          expired ? undefined : (
            <>
              Until {clock(session.endsAt, timeZone)}
              {trip && (
                <>
                  <br />
                  Leave {clock(trip.leave, timeZone)}
                </>
              )}
              {trip?.back && (
                <>
                  <br />
                  Home {clock(trip.back, timeZone)}
                </>
              )}
            </>
          )
        }
      />
      {!mine && !expired && !session.canGo && spots && <Climb>{spots}</Climb>}
      <Facts
        items={[
          {
            icon: MapPin,
            text: eventVenue(venue) ? (
              <span className="calendar-schedule__place">
                <RinkPlace {...venue}>{place}</RinkPlace>
              </span>
            ) : (
              place
            ),
          },
          ...(subtitle ? [{ icon: Info, text: subtitle }] : []),
          ...(session.goingCount > 0
            ? [{ icon: Users, text: iceCount(session) }]
            : []),
          ...(gear ? [{ icon: Shirt, text: gear }] : []),
          ...(visitor ? [{ icon: Info, text: visitor }] : []),
        ]}
      />
      <Foot className="calendar-schedule__foot">
        {error && (
          <Failure
            error={new Error(error.message)}
            retry={() => void save(error.choice)}
          />
        )}
        {!expired && (
          <div data-tour={guide ? "player-ice-going" : undefined}>
            {kind === "drop-in" && roles.some(available) ? (
              <Choice<"skater" | "goalie">
                answer
                label={`Going to ${title}, ${day}`}
                options={roles.map((role) => ({
                  value: role,
                  label: iceRole(role),
                  disabled: !available(role),
                }))}
                value={current === "going" ? null : current}
                pending={
                  pending === "skater" || pending === "goalie" ? pending : null
                }
                blocked={noSignal}
                onChange={(role) => void save(role)}
              />
            ) : (
              !mine && (
                <Button
                  variant="primary"
                  size="big"
                  wide
                  blocked={noSignal}
                  disabled={!available("going") || !!pending}
                  onClick={() => void save("going")}
                >
                  {IM_GOING}
                </Button>
              )
            )}
          </div>
        )}
        <Actions>
          {mine && !expired && (
            <Action
              sign={<CalendarX aria-hidden />}
              disabled={!!pending || offline}
              onClick={() => void save("remove")}
            >
              Remove pick
            </Action>
          )}
          <DirectionsAction rink={venue.rink} />
          {source && (
            <Action
              sign={<ArrowUpRight aria-hidden />}
              href={source.url}
              target="_blank"
              rel="noreferrer"
              aria-label={`Rink site · ${venue.rink}`}
            >
              Rink site
            </Action>
          )}
          <DetailsPlace />
        </Actions>
      </Foot>
      <Touches
        of={`ice-${session.key}`}
        title={title}
        paint="black"
        fact={<Clock {...timeParts(startsAt, timeZone)} />}
      >
        {!expired && !offline && <CalendarTrip session={session} />}
        {(checkIn || (source && rink && zone !== timeZone)) && (
          <Group name="At the rink">
            <RowList label="At the rink" cells={{ fact: true }}>
              {checkIn && (
                <ListRow
                  name={iceRoomHeading(session.lockerRooms)}
                  meta={checkIn}
                />
              )}
              {source && rink && <ListRow name={source.areaName} fact={rink} />}
            </RowList>
          </Group>
        )}
        {!offline && (
          <TrainingLink session={session} ended={expired === "Ended"} />
        )}
      </Touches>
    </>
  );
}
