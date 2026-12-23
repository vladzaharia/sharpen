import { PINNED_NOW as now } from "./player-checks/fixture.mjs";

/** @typedef {import("../src/team/coaching/ice-api").IceSession} Session */

export const sessionId = "b".repeat(32);

/** The open ice a team can see: one skated, one to ask for, one reviewed. */
export function iceCatalog() {
  /** @param {boolean} matched @returns {Session["patterns"]} */
  const patterns = (matched) => [
    {
      key: "touch",
      hits: 2,
      seen: 3,
      ...(matched && { mine: { hits: 1, seen: 1, start: 4 } }),
    },
    { key: "finish", hits: 3, seen: 4 },
  ];
  /** @type {Session} */
  const going = {
    id: "a".repeat(32),
    kind: "stick-puck",
    venue: "Paper Lake Arena",
    surface: "East",
    startsAt: now - 10800,
    endsAt: now - 7200,
    going: true,
    requestable: false,
    status: "complete",
    replay: "game-10000000-0000-4000-8000-000000000002",
    version: "a".repeat(32),
    prints: [
      { number: 85, color: 14, at: 12, more: [1014, 2837], mine: "auto" },
    ],
    reviewed: 12,
    observations: 7,
    patterns: patterns(true),
    personal: 1,
  };
  /** @type {Session} */
  const drop = {
    id: sessionId,
    kind: "drop-in",
    venue: going.venue,
    surface: "West",
    startsAt: now - 72000,
    endsAt: now - 68400,
    going: false,
    requestable: true,
  };
  /** @type {Session} */
  const attending = {
    id: "f".repeat(32),
    kind: "drop-in",
    venue: "Blue Lake Arena",
    surface: "North",
    startsAt: now - 144000,
    endsAt: now - 139500,
    going: true,
    status: "complete",
    requestable: false,
    replay: "game-10000000-0000-4000-8000-000000000007",
    version: "f".repeat(32),
    prints: [{ number: 21, color: 4, at: 37 }],
  };
  const catalog = { teamId: "t1", events: [going, drop, attending] };
  return { patterns, going, drop, attending, catalog };
}
