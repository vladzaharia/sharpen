import { type ReactNode, useMemo, useState } from "react";
import { nativeClient } from "../../../../src/core/native-client";
import type { HoneData } from "../../../../src/team/coaching/view";
import { ApiError, embedded, endpoint, post, request } from "../../../client";
import { StillsContext, useStillBook } from "../film";
import {
  AngleContext,
  type Asset,
  ReadContext,
  type ReadReplay,
} from "./context";
import { type LoadNet, privateAngles } from "./paired";
import { oneReading } from "./readings";

export type { Asset, ReadReplay } from "./context";

/** Asks again by itself, without a word, when told to wait a short while. */
export async function patiently<T>(
  ask: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  for (let tried = 0; ; tried++)
    try {
      return await ask();
    } catch (error) {
      if (
        !(error instanceof ApiError && error.status === 429) ||
        tried === 3 ||
        !error.retryAfter ||
        error.retryAfter > 30_000
      )
        throw error;
      const wait = error.retryAfter;
      await new Promise((done) => setTimeout(done, wait));
      signal?.throwIfAborted();
    }
}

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
  /** Counted up when another reading of a film took the place of the one on the page: everything asks anew. */
  const [reader, renew] = useState(0);
  const load = useMemo<ReadReplay>(() => {
    const route = staff
      ? "/api/gameday/hone/replay"
      : "/api/player/hone/replay";
    const url = (id: string, asset: Asset, make?: string) =>
      endpoint(route, guild, {
        team,
        id,
        ...asset,
        ...(asset.map && { tracks: 1 }),
        ...(make && { make }),
      });
    const get = (address: URL, signal?: AbortSignal) =>
      patiently(() => request(address, { signal }, guild), signal);
    const readings = oneReading(
      (id, signal) => get(url(id, {}), signal),
      () => renew((now) => (now === reader ? now + 1 : now)),
    );
    const read: ReadReplay = (id, asset, signal) => {
      if (!Object.keys(asset).length) return readings.open(id, signal);
      // The movie, its highlights, its puck and its plays stay with the film.
      return asset.map || asset.motion || asset.sightings || asset.record
        ? readings.ask(id, (make) => get(url(id, asset, make), signal), signal)
        : get(url(id, asset), signal);
    };
    read.figures = (id, jersey, signal) =>
      readings.ask(
        id,
        (make) =>
          get(
            endpoint(route.replace(/replay$/, "figures"), guild, {
              team,
              id,
              ...jersey,
              ...(make && { make }),
            }),
            signal,
          ),
        signal,
      );
    if (staff && csrf) {
      const address = (id: string, make?: string) =>
        endpoint("/api/gameday/hone/number", guild, {
          team,
          id,
          ...(make && { make }),
        });
      read.numbers = {
        list: (id, signal) =>
          readings.ask(
            id,
            async (make) => (await get(address(id, make), signal)).json(),
            signal,
          ),
        // Told to wait, nothing was changed yet.
        change: (id, change) =>
          readings.ask(id, (make) => {
            const { pathname, search } = address(id, make);
            return patiently(() =>
              post(`${pathname}${search}`, guild, csrf, change),
            );
          }),
      };
    }
    if (csrf) {
      const address = (id: string, make?: string) =>
        endpoint(route.replace(/replay$/, "taps"), guild, {
          team,
          id,
          ...(make && { make }),
        });
      read.taps = {
        read: (id, signal) =>
          readings.ask(
            id,
            async (make) => (await get(address(id, make), signal)).json(),
            signal,
          ),
        // Told to wait, nothing was kept yet.
        press: (id, press) =>
          readings.ask(id, (make) => {
            const { pathname, search } = address(id, make);
            return patiently(() =>
              post(`${pathname}${search}`, guild, csrf, press),
            );
          }),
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
  }, [guild, team, staff, csrf, reader]);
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
