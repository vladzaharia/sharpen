import { useQuery } from "@tanstack/react-query";
import { useSessionClock } from "../../session-clock";
import { iceQuery } from "../player/api";
import { usePlayerIdentity } from "../player/app";
import { IceDay, iceLook } from "./ice-day";
import { canPickIce, iceCoverage, rinkListings } from "./ice-listings";
import { IceFailed, IceGap } from "./ice-trouble";
import type { CalendarIce, CalendarRange } from "./model";
import { Trouble } from "./trouble";

const empty = { items: [], types: [], regions: [], arenas: [] };

/** Both products ask for the caller's own view on their current host. Never
 * carry another date, club or an unconfirmed cached membership across a read. */
export function useCalendarIce(
  guild: string,
  range: Pick<CalendarRange, "from" | "to">,
  includeEnded = true,
): CalendarIce {
  const query = useQuery(iceQuery(guild, range));
  const reader = usePlayerIdentity().data?.kind;
  const data =
    query.data?.guildId === guild && query.isFetchedAfterMount
      ? query.data
      : undefined;
  const now = useSessionClock(
    data?.sessions ?? [],
    data?.timeZone,
    data?.serverClock,
  );
  const clock = data && {
    timeZone: data.timeZone,
    serverClock: data.serverClock,
    now,
  };
  if (!data && query.isFetching) return { ...empty, busy: true };
  if (
    !data ||
    query.isError ||
    query.isPaused ||
    data.status === "unavailable"
  ) {
    const message = query.isPaused
      ? "Rink times unavailable offline"
      : "Rink times unavailable";
    const retry = () => void query.refetch();
    return {
      ...empty,
      ...clock,
      unavailable: true,
      retry,
      notice: <IceFailed retry={retry}>{message}</IceFailed>,
    };
  }
  if (data.status !== "available") {
    return {
      ...empty,
      ...clock,
      notice: ({ mode }) =>
        mode === "all" && (
          <Trouble>
            {data.status === "off" ? "Public ice is off" : "No rinks listed"}
          </Trouble>
        ),
    };
  }
  const listed = rinkListings(data);
  const items = data.sessions
    .filter((session) => includeEnded || session.endsAt > now)
    .map((session) => {
      const { kind, startsAt, endsAt, rinkId, mine } = session;
      return {
        key: `ice-${session.key}`,
        kind,
        startsAt,
        endsAt,
        rinkId,
        mine,
        canPick: startsAt > now && canPickIce(session),
        look: iceLook(listed(session), now, data.timeZone, reader),
        body: (
          <IceDay
            session={listed(session)}
            now={now}
            timeZone={data.timeZone}
            serverClock={data.serverClock}
          />
        ),
      };
    });
  return {
    ...clock,
    items,
    types: data.types,
    arenas: data.arenas,
    regions: data.regions,
    unavailable: (filter) => iceCoverage(data, filter)?.any === false,
    notice: (filter) => {
      const coverage = iceCoverage(data, filter);
      return coverage && <IceGap coverage={coverage} />;
    },
  };
}
