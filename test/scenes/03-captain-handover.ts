/** A Captain hands the team over: the form, what each of the two reads, and the welcome back. */

import { guildId } from "../helpers";
import { fogHawks, onTeam } from "./03-captain-answers";
import { type Bench, stored } from "./bench";
import { answers, club, game, type Person, positions, TEAM } from "./club";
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

const SKATERS = [
  "Hollander",
  "Dunlop",
  "Germaine",
  "Dolo",
  "Shoresy",
  "Hitch",
  "Moreau",
  "Jonesy",
  "Conway",
  "Mendoza",
  "Reed",
] as const;
/** A small team: its skaters and two goalies, nine in for Wednesday and two still to answer. */
const squad = async (b: Bench) => {
  await onTeam(...SKATERS, "Gaffney", "Belchior")(b);
  await positions(b);
  await b.inServer((_, sql) => {
    ["Gaffney", "Belchior"].forEach((name, seq) => {
      sql.exec(
        "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, 'G', ?, 'Hollander', 0) ON CONFLICT DO NOTHING",
        TEAM,
        name,
        seq,
      );
      sql.exec(
        "INSERT OR IGNORE INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES (?, '', 'goalie', 'self', 'test', 0)",
        name,
      );
    });
  });
  await answers(
    Object.fromEntries(SKATERS.slice(0, 9).map((n) => [n, "in"])),
    "foghawks",
  )(b);
};
const handed = async (b: Bench) => {
  await squad(b);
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

/** A week away: Wednesday is won, beer is Hitch's for Jan 2, and Tuesday's practice is settled. */
const awayFor = async (b: Bench) => {
  await game({ id: "practice", at: "2026-12-29T20:15", kind: "practice" })(b);
  await game({ id: "second", at: "2027-01-02T19:45", opponent: "Wolves" })(b);
  const coming = [...SKATERS.slice(0, 7), "Gaffney"];
  await answers(
    Object.fromEntries(coming.map((n) => [n, "in"])),
    "practice",
  )(b);
  await b.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO availability (game_id, person_id, status, set_by, set_at, source, first_set_at) SELECT 'practice', person_id, 'out', person_id, 0, 'card', 0 FROM profiles WHERE true ON CONFLICT DO NOTHING",
    );
    sql.exec(
      "INSERT INTO availability (game_id, person_id, status, set_by, set_at, source, first_set_at) VALUES ('foghawks', 'Gaffney', 'in', 'Gaffney', 0, 'card', 0) ON CONFLICT DO UPDATE SET status = 'in'",
    );
    sql.exec(
      "UPDATE games SET status = 'final', goals_for = 5, goals_against = 3 WHERE id = 'foghawks'",
    );
    sql.exec(
      "INSERT INTO rosters (game_id, state, published_slots, published_at, publishes, updated_at) VALUES ('practice', 'published', '[]', 1, 1, 0)",
    );
    sql.exec("DELETE FROM game_duties WHERE game_id IN ('practice', 'second')");
    sql.exec("INSERT OR IGNORE INTO team_duty_own (team_id) VALUES (?)", TEAM);
    sql.exec("DELETE FROM team_duties WHERE team_id = ?", TEAM);
    sql.exec(
      "INSERT INTO team_duties (team_id, duty) VALUES (?, 'beer')",
      TEAM,
    );
    sql.exec(
      "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES ('second', 'beer', 'Hitch', 'Dolo', 0)",
    );
  });
};

/** Everything the week had open is closed: enough are coming, and both games have their beer. */
const settled = async (b: Bench) => {
  await answers(
    Object.fromEntries([...SKATERS, "Gaffney"].map((n) => [n, "in"])),
    "second",
  )(b);
  await b.inServer((_, sql) => {
    sql.exec("UPDATE team_game_settings SET min_dressed = 7");
    sql.exec(
      "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES ('practice', 'beer', 'Shoresy', 'Hollander', 0)",
    );
  });
};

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
      const [sent] = shown(b, "Dolo", "the team is yours");
      const ask = JSON.stringify(sent?.message).match(
        /"([^"]*:list-ask)"/,
      )?.[1];
      if (ask) await b.pressDirect(ask, "Dolo");
      await b.alarm(4);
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
      await awayFor(b);
      await settled(b);
      b.at("2026-12-28T18:00");
      await b.alarm(4);
      return shown(b, "Hollander", "welcome back");
    }),
  },
  {
    page: "03",
    title: "Back, with two still open",
    ...stored(monday, async (b) => {
      await handed(b);
      await awayFor(b);
      await settled(b);
      await b.inServer((_, sql) => {
        sql.exec(
          "DELETE FROM game_duties WHERE duty = 'beer' AND game_id = 'practice'",
        );
        sql.exec(
          "DELETE FROM availability WHERE game_id = 'second' AND person_id = 'Gaffney'",
        );
      });
      b.at("2026-12-28T18:00");
      await b.alarm(4);
      return shown(b, "Hollander", "welcome back");
    }),
  },
] satisfies Scene[];
