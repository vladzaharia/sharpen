import type { ArenaWeek } from "../src/stick-puck/arena-week";
import { rinkKinds, rinkSource, SEATTLE } from "../src/stick-puck/packs/index";
import { addDays, zonedEpoch } from "../src/stick-puck/time";
import {
  type Pack,
  type Rink,
  type RinkPort,
  type Session,
  type SessionKind,
  sessionKey,
  type WeekSnapshot,
} from "../src/stick-puck/types";
import activenetBurnaby from "./fixtures/stick-puck/activenet/burnaby.json";
import activenetPoco from "./fixtures/stick-puck/activenet/cityofportcoquitlam.json";
import activenetVancouver from "./fixtures/stick-puck/activenet/vancouver.json";
import activenetWestvan from "./fixtures/stick-puck/activenet/westvanrec.json";
import bondSample from "./fixtures/stick-puck/bond/bond.json";
import dropInBond from "./fixtures/stick-puck/bond/dropin-bond.json";
import dropInKraken from "./fixtures/stick-puck/daysmart/dropin-kraken.json";
import dropInSnoking from "./fixtures/stick-puck/daysmart/dropin-snoking.json";
import dropInLocker from "./fixtures/stick-puck/daysmart/dropin-snoking-locker-child.json";
import gamesKraken from "./fixtures/stick-puck/daysmart/games-kraken.json";
import gamesSnoking from "./fixtures/stick-puck/daysmart/games-snoking.json";
import krakenSample from "./fixtures/stick-puck/daysmart/kraken.json";
import snokingSample from "./fixtures/stick-puck/daysmart/snoking.json";
import dropInRectimes from "./fixtures/stick-puck/rectimes/dropin-rectimes.json";
import rectimesSample from "./fixtures/stick-puck/rectimes/rectimes.json";
import showpassSample from "./fixtures/stick-puck/showpass/showpass.json";
import ubcSample from "./fixtures/stick-puck/ubc/ubc.json";

/** Fresh copies of the trimmed real responses, safe to edit in a test. */
const copy = <T>(value: T): T => structuredClone(value);
export const krakenDoc = () => copy(krakenSample);
export const snokingDoc = () => copy(snokingSample);
const onePage = { page: { "current-page": 1, "last-page": 1 } };
export const gamesKrakenDoc = () => ({ ...copy(gamesKraken), meta: onePage });
export const gamesSnokingDoc = () => ({ ...copy(gamesSnoking), meta: onePage });
export const rectimesBookings = () => copy(rectimesSample);
export const bondSlots = () => copy(bondSample);
/** A pack of fixture rinks on Seattle's groups and zone, for a system no registered pack uses yet. */
export const fixturePack = (rinks: Rink[]): Pack => ({
  ...SEATTLE,
  id: "fixture",
  rinks,
});
export type ActivenetDoc = {
  headers: Record<string, unknown> & { page_info?: Record<string, unknown> };
  body: { activity_items: Record<string, unknown>[] };
};
/** A sample ActiveNet activity list of an instance. */
export const activenetDoc = (
  instance: "vancouver" | "westvanrec" | "burnaby" | "cityofportcoquitlam",
): ActivenetDoc =>
  copy(
    {
      vancouver: activenetVancouver,
      westvanrec: activenetWestvan,
      burnaby: activenetBurnaby,
      cityofportcoquitlam: activenetPoco,
    }[instance],
  ) as unknown as ActivenetDoc;
export const ubcEvents = () => copy(ubcSample);
export const showpassDoc = () => copy(showpassSample);

type DropInSample = {
  events: { id: string; [key: string]: unknown }[];
  included: {
    type: string;
    id: string;
    attributes?: Record<string, unknown>;
  }[];
};
/** A drop-in sample as the DaySmart document the adapter reads. */
export const daysmartDropInDoc = (sample: DropInSample) => {
  const { events, included } = copy(sample);
  return {
    data: events.map((e) => ({
      type: "events",
      ...e,
      relationships: {
        summary: { data: { type: "event-summaries", id: e.id } },
      },
    })) as {
      type: string;
      id: string;
      attributes: Record<string, unknown>;
      relationships: unknown;
    }[],
    included,
    meta: { page: { "current-page": 1, "last-page": 1 } },
  };
};
export const krakenDropInDoc = () => daysmartDropInDoc(dropInKraken);
export const snokingDropInDoc = () => daysmartDropInDoc(dropInSnoking);
/** The Sno-King drop-ins plus the locker-room child of 475494 and its resource. */
export const snokingDropInWithLocker = () => {
  const doc = snokingDropInDoc();
  const { resource, note: _note, ...event } = copy(dropInLocker);
  doc.data.push({
    type: "events",
    ...event,
    relationships: {
      summary: { data: { type: "event-summaries", id: event.id } },
    },
  });
  doc.included.push({
    type: "resources",
    id: "49",
    attributes: { name: resource, facility_id: 2 },
  });
  return doc;
};
export const rectimesWithDropIns = () => [
  ...copy(rectimesSample),
  ...copy(dropInRectimes),
];
export const bondWithDropIns = () => [...copy(bondSample), ...copy(dropInBond)];

/** A Bond schedule page: the slots array inside a payload cut into `chunks` pushes. */
export function bondPage(slots: unknown[], chunks = 2): string {
  const payload = `0:["$","div",null,{"orgIds":[417],"slots":${JSON.stringify(slots)},"tail":true}]`;
  const size = Math.ceil(payload.length / chunks);
  const pieces: string[] = [];
  for (let i = 0; i < payload.length; i += size)
    pieces.push(payload.slice(i, i + size));
  return `<html><body>${pieces
    .map(
      (piece) =>
        `<script>self.__next_f.push([1,${JSON.stringify(piece)}])</script>`,
    )
    .join("")}</body></html>`;
}

/** Sessions per supported kind in a model week starting Monday 2026-12-14. */
const ARENA_SESSIONS: Record<string, number> = {
  "snoking-renton": 40,
  "snoking-kirkland": 28,
  "snoking-snoqualmie": 13,
  kraken: 15,
  lynnwood: 13,
  everett: 9,
  olympicview: 2,
  "kent-valley": 1,
};

/** One loaded row per supported rink and kind in the Seattle snapshot. */
export const seattleStatuses = (fetchedAt = 1_700_000_000_000) =>
  SEATTLE.rinks.flatMap((rink) =>
    rinkKinds(rink).map((kind) => ({
      id: rink.id,
      kind,
      fetchedAt,
      stale: false,
    })),
  );

export const WEEK_MONDAY = "2026-12-14";
export const goerIds = (count: number) =>
  Array.from(
    { length: count },
    (_, i) => `9000000000000000${String(i).padStart(3, "0")}`,
  );
function weekOf(
  kind: SessionKind,
  rinkId: string,
  goersPerSession: number,
  more: number,
  today: string,
): ArenaWeek {
  const rink = SEATTLE.rinks.find((r) => r.id === rinkId);
  const size = ARENA_SESSIONS[rinkId];
  if (!rink || !size) throw new Error(`no fixture for ${rinkId}`);
  const total = rinkSource(rink, kind) ? size : 0;
  const surfaces: Record<string, string[]> = {
    "snoking-renton": ["Large Ice", "Small Ice"],
    "snoking-kirkland": ["Kirkland Ice"],
    kraken: ["Rink 1", "Rink 2"],
  };
  const sessions: Session[] = [];
  for (let day = 0; day < 7; day++) {
    const count = Math.floor(total / 7) + (day < total % 7 ? 1 : 0);
    const date = addDays(WEEK_MONDAY, day);
    for (let slot = 0; slot < count; slot++) {
      const startsAt = zonedEpoch(
        date,
        `${String(5 + slot * 2).padStart(2, "0")}:00:00`,
        SEATTLE.timeZone,
      );
      if (startsAt === null) throw new Error("fixture time");
      const names = surfaces[rinkId];
      sessions.push({
        rinkId,
        ref: `${rinkId}-${day}-${slot}`,
        kind,
        startsAt,
        endsAt: startsAt + 105 * 60,
        ...(names && { surface: names[slot % names.length] }),
        ...(kind === "drop-in" && {
          name: slot % 2 ? "Lunch hockey" : "Novice",
          spots: { left: 12, capacity: 20 },
          goalies: { left: 1, capacity: 2 },
        }),
      });
    }
  }
  const going = new Map<string, string[]>();
  if (goersPerSession + more > 0)
    for (const session of sessions)
      going.set(sessionKey(session), goerIds(goersPerSession + more));
  return {
    pack: SEATTLE,
    rink,
    kind,
    monday: WEEK_MONDAY,
    today,
    now: (zonedEpoch(today, "00:00:00", SEATTLE.timeZone) ?? 0) * 1000,
    sessions,
    status: { id: rinkId, fetchedAt: 1796000000000, stale: false },
    going,
    goalies: new Map(),
  };
}
export const arenaWeek = (
  rinkId: string,
  goersPerSession: number,
  more = 0,
  today = WEEK_MONDAY,
): ArenaWeek => weekOf("stick-puck", rinkId, goersPerSession, more, today);
/** The modelled week of drop-ins: every session has a name, skater spots and goalie spots. */
export const dropInWeek = (
  rinkId: string,
  goersPerSession: number,
  more = 0,
  today = WEEK_MONDAY,
): ArenaWeek => weekOf("drop-in", rinkId, goersPerSession, more, today);

/** The RinkFeed port, faked: serves the given weeks and no games. */
export const fakeRinks = ({
  week,
}: {
  week: (from: string) => Promise<WeekSnapshot>;
}) =>
  ({
    serverId: "test-server",
    feed: () => ({
      week,
      games: async () => ({ status: "pending" }),
      registerTeam: async () => {},
      unregisterTeam: async () => {},
      gamesStatus: async () => ({ fetchedAt: null, failing: false }),
      rinkEvents: async () => [],
    }),
  }) satisfies RinkPort;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Every time a post's words list by day, as "2026-12-15 5:00 AM": "**Tue to Thu** 5:00 and 7:00 AM" is six. */
export function saidTimes(words: string, today: string): string[] {
  const ahead = Array.from({ length: 14 }, (_, at) => addDays(today, at));
  const dayOf = (word: string) =>
    /^tomorrow$/i.test(word)
      ? 1
      : /^to(day|night)$/i.test(word)
        ? 0
        : ahead.findIndex(
            (date, at) =>
              at > 1 &&
              WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] === word,
          );
  return words
    .replaceAll("\u00a0", " ")
    .split("\n")
    .flatMap((line) => {
      const [, days, clocks] =
        /^\*\*((?:To|Mon|Tue|Wed|Thu|Fri|Sat|Sun)[^*\d]*?)(?:\*\*)? (\d.+)$/.exec(
          line,
        ) ?? [];
      if (!days || !clocks) return [];
      const [first, last] = days.split(" to ").map((word) => dayOf(word));
      const at =
        last === undefined
          ? days.split(/, | and /).map((word) => dayOf(word))
          : ahead
              .map((_, i) => i)
              .filter((i) => i >= (first ?? 0) && i <= last);
      let half = "";
      const said = [...clocks.matchAll(/(\d{1,2}:\d{2})(?: ([AP]M))?/g)]
        .reverse()
        .map(([, clock, suffix]) => {
          half = suffix ?? half;
          return `${clock} ${half}`;
        })
        .reverse();
      return at.flatMap((i) => said.map((clock) => `${ahead[i]} ${clock}`));
    });
}
