import { describe, expect, it } from "vitest";
import { keyOf } from "../../../../src/team/coaching/report-key";
import type {
  EvidenceGame,
  Finding,
} from "../../../../src/team/coaching/topics";
import type { HubData } from "../data";
import { linkable, newClips, playerRows, sentClips } from "./model";

const day = (n: number) => Date.UTC(2026, 11, n, 20) / 1000;
const clip = (id: string, more: object = {}) => ({
  id,
  reel: "game-1",
  at: 40,
  matched: true,
  score: 90,
  replay: { start: 36, end: 44 },
  ...more,
});
const played = (id: string, n: number, clips: object[], more: object = {}) =>
  ({
    id,
    title: "Lakers",
    at: day(n),
    hits: 1,
    seen: 2,
    clips,
    ...more,
  }) as unknown as EvidenceGame;
const finding = (
  key: string,
  hits: number,
  seen: number,
  games: EvidenceGame[],
) => ({ key, hits, seen, unclear: 0, games }) as unknown as Finding;

const me = { id: "me", name: "Hollander", number: "24" };
const wu = { id: "wu", name: "Wu", number: "22" };
const counted = { id: "counted", name: "Dunlop", number: "7" };
const absent = { id: "absent", name: "Bombay", number: "30" };

const data = (players: object[], more: object = {}) =>
  ({
    practice: { self: me, roster: [absent, counted, me, wu] },
    evidence: { personal: [], team: [], players, scouts: [], matchups: [] },
    reviews: [
      {
        gameId: "g1",
        personId: "counted",
        name: "Dunlop",
        role: "skater",
        title: "Hogs",
        startsAt: day(3),
        seconds: 720,
        shifts: 15,
      },
    ],
    ...more,
  }) as unknown as HubData;

const film = [
  {
    id: "wu",
    findings: [
      finding("support", 4, 5, [played("g2", 9, [clip("a")])]),
      finding("onTime", 1, 5, [
        played("g1", 3, [clip("b"), clip("theirs", { out: true })]),
      ]),
    ],
  },
  {
    id: "me",
    findings: [finding("onTime", 3, 5, [played("g3", 12, [clip("mine")])])],
  },
];

describe("Players", () => {
  it("puts you first, then who has film, who has numbers and who has neither", () => {
    const { rows, dates } = playerRows(data(film));
    expect(rows.map((r) => r.id)).toEqual(["me", "wu", "counted", "absent"]);
    expect(rows.map((r) => r.key)).toEqual(rows.map((r) => keyOf(r.id)));
    expect(rows[1]?.habit?.key).toBe("onTime");
    expect(rows[2]).toMatchObject({ games: 1, habit: undefined });
    expect(rows[3]).toMatchObject({ games: 0, habit: undefined });
    expect(dates.map((d) => d.id)).toEqual(["g3", "g2", "g1"]);
  });

  it("offers the newest clip of each player, and never your own to send", () => {
    const read = data(film);
    const clips = newClips(read, playerRows(read).rows);
    expect(clips.map((c) => [c.player.id, c.id])).toEqual([["wu", "a"]]);
  });

  it("lists as sent only what stands in that player's own findings", () => {
    const read = data(film, {
      sent: ["wu.b", "wu.gone", "wu.mine", "wu.theirs", "counted.a"],
    });
    const sent = sentClips(read, playerRows(read).rows);
    expect(sent.map((c) => `${c.player.id}.${c.id}`)).toEqual(["wu.b"]);
  });

  it("shows the sweater of each scrimmage, not the number of the roster", () => {
    const session = (color: number) => [
      finding("onTime", 1, 2, [
        played("scrimmage-1", 9, [], {
          session: "scrimmage",
          print: { number: 0, color },
        }),
      ]),
    ];
    const { rows } = playerRows(
      data(
        [
          { id: "wu", findings: session(4) },
          { id: "me", findings: session(9) },
        ],
        { reviews: [] },
      ),
      "scrimmage-1",
    );
    expect(rows[0]).toMatchObject({ id: "me", number: "0", color: "Blue" });
    expect(rows[1]).toMatchObject({ id: "wu", number: "0", color: "Red" });
  });

  it("knows who was seen in net, on all dates and on one", () => {
    const read = data([
      ...film,
      {
        id: "absent",
        findings: [
          finding("goalieSet", 1, 2, [played("g1", 3, [])]),
          finding("support", 1, 2, [played("g2", 9, [])]),
        ],
      },
    ]);
    const roles = (game?: string) =>
      Object.fromEntries(
        playerRows(read, game).rows.map((p) => [p.id, p.roles.toSorted()]),
      );
    expect(roles()).toMatchObject({
      absent: ["goalie", "skater"],
      counted: ["skater"],
      wu: ["skater"],
    });
    expect(roles("g1").absent).toEqual(["goalie"]);
    expect(roles("g3").absent).toEqual([]);
  });

  it("links a player only where nothing says who they are", () => {
    const guest = { id: "guest" };
    const session = { date: "2026-12-09", links: [] };
    const some = data([], { reviews: [], scrimmages: { sessions: [session] } });
    expect(linkable(some, guest)).toBe(session);
    expect(linkable(some, { ...guest, number: "9" })).toBeUndefined();
    expect(linkable(data([]), guest)).toBeUndefined();
    const linked = { ...session, links: [{ personId: "guest", number: 9 }] };
    expect(
      linkable(data([], { scrimmages: { sessions: [linked] } }), guest),
    ).toBeUndefined();
  });
});
