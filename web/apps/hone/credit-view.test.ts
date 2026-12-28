import { describe, expect, it } from "vitest";
import type { CreditBalance, CreditEntry } from "../../../src/credits/catalog";
import {
  entryView,
  kindsOf,
  monthName,
  monthUse,
  nextPage,
  priceLists,
  priceOf,
  resetDay,
  runsLow,
  tankLabel,
  tankOf,
} from "./credit-view";

const balance: CreditBalance = {
  plan: "regular",
  month: "2026-12",
  included: 30,
  used: 15,
  reserved: 6,
  grantBalance: 10,
  available: 19,
};
const entry = (fields: Partial<CreditEntry>): CreditEntry => ({
  id: 1,
  at: 1_797_000_000,
  state: "used",
  amount: 6,
  feature: "game",
  ...fields,
});

describe("Credits", () => {
  it("splits what is left into the month and the extra ones", () => {
    const tank = tankOf(balance);
    expect(tank).toEqual({
      total: 19,
      included: 30,
      left: 9,
      held: 6,
      used: 15,
      extra: 10,
    });
    expect(tankLabel(tank)).toBe(
      "9 of 30 left this month, 6 held, 15 used, 10 extra",
    );
    // The month is spent, and a part of the extra ones too.
    expect(tankOf({ ...balance, available: 4, grantBalance: 4 }).left).toBe(0);
  });

  it("warns below the price of one game, and never without a month of its own", () => {
    expect(runsLow(tankOf(balance))).toBe(false);
    expect(runsLow(tankOf({ ...balance, available: 14 }))).toBe(true);
    expect(runsLow(tankOf({ ...balance, included: 0, available: 4 }))).toBe(
      false,
    );
  });

  it("names the day and the month across a year", () => {
    expect(resetDay("2026-12")).toMatch(/^Fri Jan 1(, 2027)?$/);
    expect(resetDay("2027-01")).toMatch(/^Mon Feb 1(, 2027)?$/);
    expect(monthName("2026-11", "2026-12")).toBe("November");
    expect(monthName("2026-12", "2027-01")).toBe("December 2026");
  });

  it("counts what a balance is enough for", () => {
    expect(priceOf("stickPuck", 19)).toMatchObject({
      words: "Enough for 3",
      pucks: 3,
      short: false,
    });
    expect(priceOf("dropIn", 9)).toMatchObject({
      words: "6 short",
      pucks: 0,
      short: true,
    });
    expect(priceOf("goalie", 74)).toMatchObject({
      words: "Each 5 min, enough for 74",
      pucks: 0,
    });
    expect(priceOf("quick", 0)).toMatchObject({ credits: 0, words: "" });
  });

  it("never tells a player what the team has left", () => {
    const team = priceLists("player", 0, "Puckaneers").at(-1);
    expect(team?.name).toBe("Puckaneers pay");
    expect(team?.prices).toEqual([
      expect.objectContaining({ words: "Each 5 min", short: false }),
    ]);
  });

  it("adds up a month by kind, the most first", () => {
    const entries = [
      entry({ feature: "stickPuck", amount: 6 }),
      entry({ feature: "dropIn", amount: 15 }),
      entry({ feature: "stickPuck", amount: 6 }),
      entry({ feature: "game", amount: 15, state: "reserved" }),
      entry({ feature: null, amount: 10, state: "granted" }),
    ];
    expect(kindsOf(entries, 27, 30)).toEqual([
      { id: "dropIn", used: 15, share: 50 },
      { id: "stickPuck", used: 12, share: 40 },
    ]);
    expect(kindsOf([], 0, 0)).toEqual([]);
  });

  it("says what became of each request", () => {
    expect(entryView(entry({})).amount).toBe("−6");
    expect(entryView(entry({ state: "reserved" })).amount).toBe("6 held");
    expect(entryView(entry({ state: "released" }))).toMatchObject({
      meta: "Returned",
      amount: "0",
    });
    expect(
      entryView(entry({ state: "granted", feature: null, amount: 10 })),
    ).toMatchObject({ name: "Extra", amount: "+10" });
  });

  it("pages within the month and team it began with", () => {
    const page = { month: "2026-11", entries: [entry({ id: 9 })] };
    expect(nextPage("t1", { ...page, more: true })).toEqual({
      team: "t1",
      month: "2026-11",
      before: 9,
    });
    expect(nextPage("t1", { ...page, more: false })).toBeUndefined();
    expect(
      monthUse({
        summary: { used: 15, reserved: 6, granted: 0 },
        balance,
        month: "2026-12",
        months: ["2026-12"],
        entries: [],
        more: false,
      }),
    ).toBe("15 of 30 used");
  });
});
