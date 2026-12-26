/** A Captain hands the team over: the form, what each of the two reads, and the welcome back. */

import { guildId } from "../helpers";
import { fogHawks } from "./03-captain-answers";
import { type Bench, stored } from "./bench";
import { club, type Person, TEAM } from "./club";
import type { Scene } from "./scene";

export const hid = (subject: string, action: string) =>
  `tm:dm:${guildId}:${subject}:${action}`;
export const monday = club("2026-12-21T18:25", fogHawks);
export const DAYS = { from: "2026-12-22", back: "2026-12-28" };

export const hand = async (
  b: Bench,
  days: { from: string; back: string } = DAYS,
  who: Person = "Hollander",
  to?: string,
) => {
  await b.pressDirect(hid(TEAM, "handover"), who);
  await b.submit({ ...days, ...(to && { to }) }, who);
};

export const rows = (b: Bench) =>
  b.inServer((_, sql) =>
    sql
      .exec<{
        id: string;
        from_person: string;
        to_person: string;
        ended: string | null;
        rang: number;
        message_id: string | null;
      }>("SELECT * FROM captain_handovers ORDER BY made_at, rowid")
      .toArray(),
  );

const rowId = async (b: Bench) => (await rows(b))[0]?.id ?? "";

const handed = async (b: Bench) => {
  await hand(b);
  await b.alarm(4);
};
const cant = async (b: Bench) => {
  await handed(b);
  await b.pressDirect(hid(await rowId(b), "handover-cant"), "Dolo");
};
/** The last thing a person was sent that says this. */
const shown = (b: Bench, who: Person, say: string) => [
  b.out
    .filter(
      (x) => x.reader === who && JSON.stringify(x.message ?? "").includes(say),
    )
    .at(-1) as (typeof b.out)[number],
];

export default [
  {
    page: "03",
    title: "Hand over to Dolo",
    ...stored(monday, async (b) => {
      await b.pressDirect(hid(TEAM, "handover"), "Hollander");
    }),
  },
  {
    page: "03",
    title: "What Dolo gets",
    ...stored(monday, async (b) => {
      await handed(b);
      return shown(b, "Dolo", "the team is yours");
    }),
  },
  { page: "03", title: "Dolo can't", ...stored(monday, cant) },
  {
    page: "03",
    title: "What Hollander hears",
    ...stored(monday, async (b) => {
      await cant(b);
      await b.alarm(4);
      return shown(b, "Hollander", "still yours");
    }),
  },
  {
    page: "03",
    title: "Hollander's Lineup while he is away",
    ...stored(monday, async (b) => {
      await handed(b);
      await b.pressDirect(hid(TEAM, "handover"), "Hollander");
    }),
  },
  {
    page: "03",
    title: "Back",
    ...stored(monday, async (b) => {
      await handed(b);
      b.at("2026-12-28T18:00");
      await b.alarm(4);
      return shown(b, "Hollander", "welcome back");
    }),
  },
] satisfies Scene[];
