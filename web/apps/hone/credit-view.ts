import { Temporal } from "@js-temporal/polyfill";
import type { CrestTeam } from "../../../packages/ui/src";
import { dayOfDate, gameDateTime } from "../../../src/core/game-clock";
import {
  type CreditBalance,
  type CreditEntry,
  type CreditFeature,
  type CreditStatement,
  creditMonthName,
  features,
} from "../../../src/credits/catalog";

export type Payer = "team" | "player";
export type Club = CrestTeam & { id: string };

/** What is left, and what it is made of. */
export type Tank = {
  total: number;
  included: number;
  /** Of the month. */
  left: number;
  held: number;
  used: number;
  /** Never resets. */
  extra: number;
};

export function tankOf(balance: CreditBalance): Tank {
  const extra = Math.max(0, balance.grantBalance);
  return {
    total: balance.available,
    included: balance.included,
    left: Math.max(0, balance.available - extra),
    held: balance.reserved,
    used: balance.used,
    extra,
  };
}

export const tankLabel = ({ included, left, held, used, extra }: Tank) =>
  [
    included > 0 && `${left} of ${included} left this month`,
    held > 0 && `${held} held`,
    used > 0 && `${used} used`,
    extra > 0 && `${extra} extra`,
  ]
    .filter(Boolean)
    .join(", ");

/** Fewer than one game or drop-in takes. */
export const runsLow = ({ total, included }: Tank) =>
  included > 0 && total < features.game.credits;

/** "Fri Jan 1": the first day of the next month. */
export function resetDay(month: string) {
  const first = Temporal.PlainYearMonth.from(month)
    .add({ months: 1 })
    .toPlainDate({ day: 1 });
  return dayOfDate(first, gameDateTime(Date.now() / 1000));
}

/** The year only where it is not this one. */
export const monthName = (month: string, current: string) =>
  month.slice(0, 4) === current.slice(0, 4)
    ? (creditMonthName(month).split(" ")[0] ?? "")
    : creditMonthName(month);

export type Price = {
  id: CreditFeature;
  name: string;
  credits: number;
  words: string;
  /** Drawn as pucks, one for each it is enough for. */
  pucks: number;
  short: boolean;
};

const each: Partial<Record<CreditFeature, string>> = {
  goalie: "Each 5 min",
  basic: "Each game",
  deep: "Each game",
};

/** `left` is of the account that pays. Without it only the price is told. */
export function priceOf(id: CreditFeature, left?: number): Price {
  const { name, credits } = features[id];
  const unit = each[id];
  const price = { id, name, credits, pucks: 0, short: false };
  if (!credits) return { ...price, words: "" };
  if (left === undefined) return { ...price, words: unit ?? "" };
  const enough = Math.floor(left / credits);
  if (!enough)
    return { ...price, short: true, words: `${credits - left} short` };
  return {
    ...price,
    pucks: enough <= 5 ? enough : 0,
    words: unit ? `${unit}, enough for ${enough}` : `Enough for ${enough}`,
  };
}

export type PriceList = { name: string; prices: Price[] };

export function priceLists(
  surface: "gameday" | "player",
  left: number,
  team: string,
): PriceList[] {
  if (surface === "player")
    return [
      {
        name: "Yours",
        prices: [priceOf("stickPuck", left), priceOf("dropIn", left)],
      },
      { name: `${team} pay`, prices: [priceOf("goalie")] },
    ];
  const list = (name: string, ids: CreditFeature[]) => ({
    name,
    prices: ids.map((id) => priceOf(id, left)),
  });
  return [
    list("Games", ["game", "scrimmage", "goalie"]),
    list("Practice", ["practice", "skills", "stickPuck", "dropIn"]),
    list("Scouting", ["quick", "basic", "deep"]),
  ];
}

export type Kind = { id: CreditFeature; used: number; share: number };

/** What the month went on, the most first. Only a month that is loaded to its end adds up. */
export function kindsOf(
  entries: CreditEntry[],
  used: number,
  included: number,
): Kind[] {
  const sums = new Map<CreditFeature, number>();
  for (const { feature, state, amount } of entries)
    if (feature && state === "used" && amount)
      sums.set(feature, (sums.get(feature) ?? 0) + amount);
  const whole = Math.max(included, used, 1);
  return [...sums]
    .map(([id, sum]) => ({
      id,
      used: sum,
      share: Math.round((sum / whole) * 1000) / 10,
    }))
    .toSorted((a, b) => b.used - a.used);
}

export type EntryView = {
  name: string;
  meta?: string;
  amount: string;
  state: CreditEntry["state"];
};

export function entryView({ feature, state, amount }: CreditEntry): EntryView {
  const name = feature ? features[feature].name : "Extra";
  const count = amount.toLocaleString("en-US");
  if (state === "granted") return { name, state, amount: `+${count}` };
  if (state === "reserved") return { name, state, amount: `${count} held` };
  if (state === "released")
    return { name, state, meta: "Returned", amount: "0" };
  return { name, state, amount: amount ? `−${count}` : "0" };
}

/** "15 of 30 used" */
export function monthUse({ summary, balance }: CreditStatement) {
  if (!summary.used) return "";
  const used = summary.used.toLocaleString("en-US");
  return balance.included
    ? `${used} of ${balance.included} used`
    : `${used} used`;
}

/** The next page of the month and team that are on the screen, even if the month changes while
 * it is read. */
export function nextPage(
  team: string,
  { month, more, entries }: Pick<CreditStatement, "month" | "more" | "entries">,
) {
  const before = entries.at(-1)?.id;
  return more && before ? { team, month, before } : undefined;
}
