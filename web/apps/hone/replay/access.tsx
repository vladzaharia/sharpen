import { type ReactNode, useMemo } from "react";
import { nativeClient } from "../../../../src/core/native-client";
import type { HoneData } from "../../../../src/team/coaching/view";
import { embedded, endpoint, post, request } from "../../../client";
import { StillsContext, useStillBook } from "../film";
import {
  AngleContext,
  type Asset,
  ReadContext,
  type ReadReplay,
} from "./context";
import { type LoadNet, privateAngles } from "./paired";

export type { Asset, ReadReplay } from "./context";

export function ReplayAccess({
  guild,
  team,
  staff,
  data,
  clip,
  csrf,
  children,
}: {
  guild: string;
  team: string;
  staff: boolean;
  data?: HoneData;
  clip?: LoadNet;
  csrf?: string;
  children: ReactNode;
}) {
  const load = useMemo<ReadReplay>(() => {
    const route = staff
      ? "/api/gameday/hone/replay"
      : "/api/player/hone/replay";
    const url = (id: string, asset: Asset) =>
      endpoint(route, guild, {
        team,
        id,
        ...asset,
        ...(asset.map && { tracks: 1 }),
      });
    const read: ReadReplay = (id, asset, signal) =>
      request(url(id, asset), { signal }, guild);
    read.figures = (id, jersey, signal) =>
      request(
        endpoint(route.replace(/replay$/, "figures"), guild, {
          team,
          id,
          ...jersey,
        }),
        { signal },
        guild,
      );
    if (staff && csrf) {
      const address = (id: string) =>
        endpoint("/api/gameday/hone/number", guild, { team, id });
      read.numbers = {
        list: async (id, signal) =>
          (await request(address(id), { signal }, guild)).json(),
        change: (id, change) =>
          post(
            `${address(id).pathname}${address(id).search}`,
            guild,
            csrf,
            change,
          ),
      };
    }
    // Web browsers send the existing same-origin session on each range. In
    // embedded clients use the authenticated request path for media too.
    if (
      typeof window !== "undefined" &&
      window.self === window.top &&
      !embedded &&
      !nativeClient(navigator.userAgent)
    ) {
      read.movieUrl = (id, part) => url(id, { part });
    }
    return read;
  }, [guild, team, staff, csrf]);
  const angles = useMemo(
    () =>
      data?.plus && data.hone && data.team === team && clip
        ? { replays: data.replays, tracks: privateAngles(data, staff), clip }
        : undefined,
    [data, team, staff, clip],
  );
  // Whoever gets the clips of this team's record gets their pictures, with a
  // player profile of their own or without one.
  const viewer = data?.plus && data.hone && data.team === team;
  const person = viewer ? data.practice.self?.id : undefined;
  const book = useStillBook({ guild, team, person: person ?? "", staff });
  return (
    <ReadContext value={load}>
      <AngleContext value={angles}>
        <StillsContext value={viewer ? book : undefined}>
          {children}
        </StillsContext>
      </AngleContext>
    </ReadContext>
  );
}
