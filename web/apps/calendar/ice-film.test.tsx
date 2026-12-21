import { describe, expect, it } from "vitest";
import type { IceSession } from "../../../src/team/coaching/ice-api";
import { openIceId } from "../hone/ice/model";

const teamId = "blue";
const session = {
  key: "iceplex:90:Rink 2",
  kind: "stick-puck",
  startsAt: 90,
  endsAt: 165,
} as const;
const event: IceSession = {
  id: "a".repeat(32),
  kind: session.kind,
  startsAt: session.startsAt,
  endsAt: session.endsAt,
  calendarKey: session.key,
  venue: "Kraken Community Iceplex",
  surface: "Rink 2",
  requestable: false,
  going: false,
};
const get = (...events: IceSession[]) =>
  openIceId(teamId, session, { teamId, events });

describe("From a public listing to team film", () => {
  it("keeps separate recordings on simultaneous sheets, independent of Going", () => {
    const first = {
      ...event,
      id: "b".repeat(32),
      surface: "Rink 1",
      calendarKey: "iceplex:90:Rink 1",
      going: true,
      requestable: true,
    };
    expect(get(first, { ...event, requestable: true })).toBe(event.id);
    expect(get(first, { ...event, status: "running" })).toBe(event.id);
    expect(get(first, { ...event, status: "complete" })).toBe(event.id);
    expect(get(first, { ...event, replay: "ready" })).toBe(event.id);
    expect(get(first)).toBeUndefined();
    expect(get({ ...event, going: true })).toBeUndefined();
    expect(get({ ...event, goalieCamera: "upload" })).toBe(event.id);
  });
  it("requires the current team and a single exact eligible event", () => {
    const match = { ...event, requestable: true };
    expect(
      openIceId(teamId, session, { teamId: "red", events: [match] }),
    ).toBeUndefined();
    expect(get(match, { ...match, id: "c".repeat(32) })).toBeUndefined();
    for (const change of [
      { calendarKey: undefined },
      { calendarKey: "other" },
      { id: "" },
      { startsAt: 94 },
      { endsAt: 180 },
      { kind: "drop-in" },
      { status: "withdrawn", replay: "old" },
    ] as Partial<IceSession>[]) {
      expect(get({ ...match, ...change })).toBeUndefined();
    }
  });
});
