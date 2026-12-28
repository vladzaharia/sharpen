import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  Scrimmage,
  ScrimmageHistory,
} from "../../../../src/team/coaching/scrimmage-types";
import { scrimmageFixture } from "../../../../test/scrimmage-fixture";
import { jerseyOf } from "./model";
import { Ice, Jersey, jerseyDates, ownerOf, skaterOf } from "./scrimmage";

vi.mock("./scrimmage.css?url", () => ({ default: "/scrimmage.css" }));
vi.mock("../one/numbers.css?url", () => ({ default: "/numbers.css" }));

const base = scrimmageFixture("2026-11-29");
const first = base.skaters[0] as Scrimmage["skaters"][number];
const wearing = (number: number) => ({ ...first, number, partners: [] });
const session: Scrimmage = {
  ...base,
  goals: [{ at: 90, forTeam: true, onIce: [0, 8], unmatched: 2 }],
  skaters: [wearing(0), wearing(8), wearing(9)],
  myNumber: 0,
  links: [
    { number: 8, personId: "p8" },
    { number: 9, personId: "p9", withheld: true },
  ],
};
const roster = [
  { id: "p8", name: "Shane Hollander" },
  { id: "p9", name: "Reilly" },
] as unknown as ScrimmageHistory["roster"];

const ice = (
  number?: number,
  nameOf = (_: number): string | undefined => undefined,
) =>
  renderToStaticMarkup(
    <Ice
      session={session}
      skater={skaterOf(session, number)}
      staff={false}
      strip
      nameOf={nameOf}
      choose={vi.fn()}
      watch={vi.fn()}
    />,
  );

describe("a scrimmage on its date", () => {
  it("names a linked jersey, and none whose link was taken back", () => {
    expect(ownerOf({ roster }, session, 8)).toBe("Shane Hollander");
    expect(ownerOf({ roster }, session, 9)).toBeUndefined();
    expect(ownerOf({ roster: undefined }, session, 8)).toBeUndefined();
  });

  it("opens on one's own jersey unless the address names another", () => {
    const personal = { session, subject: { kind: "personal" as const } };
    expect(jerseyOf(personal)).toEqual({ own: 0, number: 0 });
    expect(jerseyOf(personal, "8")).toEqual({ own: 0, number: 8 });
    expect(jerseyOf(personal, "all")).toEqual({ own: 0, number: undefined });
    expect(jerseyOf(personal, "77").number).toBeUndefined();
    expect(jerseyOf({ session, subject: { kind: "team" } })).toEqual({
      own: undefined,
      number: undefined,
    });
  });

  it("tells a player numbers only, and which one is theirs", () => {
    const html = ice(0);
    expect(html).toContain("#0, you");
    expect(html).toContain("#8");
    expect(html).not.toMatch(/Shane|Reilly/);
  });

  it("offers the shifts of a jersey, and the skaters of a team", () => {
    expect(ice(0)).toContain("Shift 1");
    expect(ice()).toContain("Goals");
    expect(ice()).not.toContain("Shift 1");
  });

  it("follows one's own number from date to date, and another by its digits", () => {
    const other = {
      ...session,
      date: "2026-12-06",
      myNumber: 9,
      skaters: [wearing(9), wearing(8)],
    };
    const dates = (number: number, mine: boolean) =>
      jerseyDates([session, other], number, mine).map(({ session, skater }) => [
        session.date,
        skater.number,
      ]);
    expect(dates(0, true)).toEqual([
      ["2026-11-29", 0],
      ["2026-12-06", 9],
    ]);
    expect(dates(0, false)).toEqual([["2026-11-29", 0]]);
  });

  it("shows who shared the ice without a way to a jersey nothing is known of", () => {
    const skater = {
      ...first,
      number: 0,
      partners: [
        { number: 8, seconds: 40 },
        { number: 77, seconds: 20 },
      ],
    } as typeof first;
    const html = renderToStaticMarkup(
      <Jersey
        session={session}
        skater={skater}
        own
        busy={false}
        nameOf={() => undefined}
        choose={vi.fn()}
      />,
    );
    expect(html).toMatch(/<button[^>]*aria-label="#8, /);
    expect(html).toMatch(/<div role="img" aria-label="#77, /);
  });
});
