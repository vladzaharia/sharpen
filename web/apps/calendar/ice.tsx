import { useQuery } from "@tanstack/react-query";
import { useSessionClock } from "../../session-clock";
import { Failure, Notice } from "../../ui";
import { iceQuery } from "../player/api";
import { iceCoverage } from "./ice-listings";
import { IceRow } from "./ice-pick";
import type { CalendarIce, CalendarRange } from "./model";

const empty = { items: [], types: [], regions: [], arenas: [] };

/** Both products ask for the caller's own view on their current host. Never
 * carry another date, club or an unconfirmed cached membership across a read. */
export function useCalendarIce(
  guild: string,
  range: Pick<CalendarRange, "from" | "to">,
): CalendarIce {
  const query = useQuery(iceQuery(guild, range));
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
      ? "Rink times unavailable offline."
      : "Rink times unavailable.";
    return {
      ...empty,
      ...clock,
      unavailable: true,
      notice: (
        <Failure
          error={new Error(message)}
          retry={() => void query.refetch()}
        />
      ),
    };
  }
  if (data.status !== "available") {
    return {
      ...empty,
      ...clock,
      notice: ({ mode }) =>
        mode === "all" && (
          <Notice>
            {data.status === "off" ? "Public ice is off" : "No rinks listed"}
          </Notice>
        ),
    };
  }
  const sources = new Map(
    data.arenas.map((arena) => [arena.rinkId, arena.listings]),
  );
  const items = data.sessions
    .filter((session) => session.endsAt > now)
    .map((session) => {
      const { kind, startsAt, endsAt, rinkId, mine } = session;
      const url = sources
        .get(rinkId)
        ?.find((source) => source.kind === kind)?.url;
      const source =
        data.areaName && data.iceTimeZone && url
          ? { areaName: data.areaName, timeZone: data.iceTimeZone, url }
          : undefined;
      return {
        key: `ice-${session.key}`,
        kind,
        startsAt,
        endsAt,
        rinkId,
        mine,
        canPick:
          session.canGo && (kind !== "drop-in" || session.goingAs.length > 0),
        row: (
          <IceRow
            session={{ ...session, source }}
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
      return coverage && <Notice>{coverage.label}</Notice>;
    },
  };
}
