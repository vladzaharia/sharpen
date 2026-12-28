import { InputError } from "../../errors";
import { numberOf } from "../../people/facts";
import { onGameMerged } from "../league/game-merged";
import { slotKind } from "../lineup-slots";
import { publishedSpot } from "../roster";
import { lineupSettings } from "../smartmatch/method";
import { teamShirts, tonightShirt } from "./ice-roster";
import type { Sweater, SweaterAsk } from "./sweater-types";

type Sql = Pick<SqlStorage, "exec">;

/** What a player said before a scrimmage about the sweater they will wear. The last word stays. */
export function initSweaterAsks(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_sweaters (
    team_id TEXT NOT NULL,
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL,
    answer TEXT NOT NULL CHECK(answer IN ('worn','goal','skip')),
    number INTEGER CHECK(number BETWEEN 0 AND 99),
    color INTEGER,
    at INTEGER NOT NULL,
    PRIMARY KEY(game_id, person_id),
    CHECK((answer='worn') = (number IS NOT NULL AND color IS NOT NULL)))`);
}

type Game = {
  team_id: string;
  starts_at: number;
  jersey: string | null;
};

/** A scrimmage that is still on. */
const scrimmage = (sql: Sql, game: string) =>
  sql
    .exec<Game>(
      `SELECT team_id,starts_at,jersey FROM games WHERE id=? AND kind='scrimmage'
        AND status IN ('scheduled','final') AND archived_at IS NULL`,
      game,
    )
    .toArray()[0];

const isIn = (sql: Sql, game: string, person: string) =>
  sql
    .exec(
      "SELECT 1 FROM availability WHERE game_id=? AND person_id=? AND status='in'",
      game,
      person,
    )
    .toArray().length > 0;

/** Somebody who is left out of film is asked nothing. */
const leftOut = (sql: Sql, person: string) =>
  sql.exec("SELECT 1 FROM lineup_excluded WHERE person_id=?", person).toArray()
    .length > 0;

type Row = {
  answer: Sweater["answer"];
  number: number | null;
  color: number | null;
};

const sweater = ({ answer, number, color }: Row): Sweater =>
  answer === "worn"
    ? { answer, number: number as number, color: color as number }
    : { answer };

/**
 * The sweater of the first button: the last one worn at a scrimmage of this team, by their own word, a read of film or
 * a confirmed chart. Else the number they are known by, in tonight's color where the game says one.
 */
function offered(
  sql: Sql,
  game: Game,
  person: string,
  colors: number[],
  tonight: number | undefined,
): SweaterAsk["offer"] {
  const worn = sql
    .exec<{ number: number; color: number }>(
      `SELECT number,color FROM (
        SELECT s.number,s.color,g.starts_at at FROM hone_sweaters s JOIN games g ON g.id=s.game_id
          WHERE s.team_id=?1 AND s.person_id=?2 AND s.answer='worn'
        UNION ALL
        SELECT n.number,n.color,j.starts_at FROM hone_numbers n JOIN hone_jobs j ON j.id=n.job
          WHERE j.team_id=?1 AND j.kind='scrimmage' AND n.person_id=?2 AND n.disputed=0 AND n.goalie=0
        UNION ALL
        SELECT l.number,c.color,unixepoch(l.local_date) FROM hone_scrimmage_links l
          JOIN hone_scrimmage_colors c USING(team_id,local_date,number)
          WHERE l.team_id=?1 AND l.person_id=?2
      ) WHERE at<?3 ORDER BY at DESC`,
      game.team_id,
      person,
      game.starts_at,
    )
    .toArray()
    // A color the team does not wear now could not be saved.
    .find((row) => colors.includes(row.color));
  if (worn) return { number: worn.number, color: worn.color };
  const number = numberOf(sql, person, game.team_id);
  if (tonight !== undefined && /^\d{1,2}$/.test(number))
    return { number: Number(number), color: tonight };
}

/**
 * What the ticket asks of a player before a scrimmage, and what they said. Undefined: nothing is asked and nothing is
 * shown. Asked only of somebody who is In, for a team whose scrimmages get film.
 */
export function sweaterAsk(
  sql: Sql,
  game: string,
  person: string,
  now: number,
): SweaterAsk | undefined {
  const row = scrimmage(sql, game);
  if (
    !row ||
    now >= row.starts_at ||
    !isIn(sql, game, person) ||
    leftOut(sql, person)
  )
    return;
  const [stored] = sql
    .exec<Row>(
      "SELECT answer,number,color FROM hone_sweaters WHERE game_id=? AND person_id=?",
      game,
      person,
    )
    .toArray();
  const colors = teamShirts(sql, row.team_id, row.jersey);
  if (!stored) {
    // The same settings that order a scrimmage's film (`admitGame`).
    const { honePlusEnabled, filmAuto } = lineupSettings(sql, row.team_id);
    const spot = publishedSpot(sql, game, person);
    if (
      !honePlusEnabled ||
      !filmAuto ||
      !colors.length ||
      (spot && slotKind(spot.slot) === "goal")
    )
      return;
  }
  const tonight = tonightShirt(sql, row.team_id, row.jersey);
  const offer = offered(sql, row, person, colors, tonight);
  return {
    ...(stored && { said: sweater(stored) }),
    ...(offer && { offer }),
    colors,
    ...(tonight !== undefined && { tonight }),
  };
}

/** Saves what a player says. Checked again here, because a button can be pressed long after it was drawn. */
export function saySweater(
  sql: Sql,
  game: string,
  person: string,
  said: Sweater,
  now: number,
): void {
  const row = scrimmage(sql, game);
  if (row && now >= row.starts_at)
    throw new InputError("The game has started.");
  if (!row || !isIn(sql, game, person))
    throw new InputError("You aren't In for this game.");
  let number: number | null = null;
  let color: number | null = null;
  if (said.answer === "worn") {
    ({ number, color } = said);
    if (!Number.isInteger(number) || number < 0 || number > 99)
      throw new InputError("Pick a number from 0 to 99.");
    if (!teamShirts(sql, row.team_id, row.jersey).includes(color))
      throw new InputError("Pick one of your team's colors.");
  }
  if (leftOut(sql, person)) return;
  sql.exec(
    `INSERT INTO hone_sweaters(team_id,game_id,person_id,answer,number,color,at) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(game_id,person_id) DO UPDATE SET
      answer=excluded.answer,number=excluded.number,color=excluded.color,at=excluded.at`,
    row.team_id,
    game,
    person,
    said.answer,
    number,
    color,
    now,
  );
}

/** Who is In or marked here: only their word takes a sweater. */
export const present = (sql: Sql, game: string) =>
  new Set(
    sql
      .exec<{ person_id: string }>(
        `SELECT person_id FROM availability v WHERE game_id=?1 AND status='in' AND wait_seq IS NULL AND reconfirm=0
          AND NOT EXISTS (SELECT 1 FROM attendance a
            WHERE a.game_id=?1 AND a.person_id=v.person_id AND a.status NOT IN ('here','late'))
        UNION SELECT person_id FROM attendance WHERE game_id=?1 AND status IN ('here','late')`,
        game,
      )
      .toArray()
      .map((row) => row.person_id),
  );

/**
 * What was said at all the scrimmages of a date, by those who were there. `only` when the date has one scrimmage, so
 * that a word cannot be of the other one.
 */
export function wordsOf(sql: Sql, team: string, localDate: string) {
  const games = sql
    .exec<{ id: string }>(
      `SELECT id FROM games WHERE team_id=? AND local_date=? AND kind='scrimmage'
        AND status IN ('scheduled','final') AND archived_at IS NULL ORDER BY id`,
      team,
      localDate,
    )
    .toArray();
  const words: { person_id: string; said: Sweater }[] = [];
  // Numbers said by somebody who may yet have played: not there as far as we know, but neither Out nor a no-show.
  const held: { person_id: string; number: number }[] = [];
  for (const { id } of games) {
    const here = present(sql, id);
    const gone = new Set(
      sql
        .exec<{ person_id: string }>(
          `SELECT person_id FROM availability WHERE game_id=?1 AND status='out'
            UNION SELECT person_id FROM attendance WHERE game_id=?1 AND status='no_show'`,
          id,
        )
        .toArray()
        .map((row) => row.person_id),
    );
    for (const row of sql.exec<Row & { person_id: string }>(
      "SELECT person_id,answer,number,color FROM hone_sweaters WHERE game_id=? AND team_id=? ORDER BY person_id",
      id,
      team,
    )) {
      const { person_id } = row;
      const said = sweater(row);
      if (here.has(person_id)) words.push({ person_id, said });
      else if (!gone.has(person_id) && said.answer === "worn")
        held.push({ person_id, number: said.number });
    }
  }
  return { only: games.length === 1, words, held };
}

/** The words of an evening. None when the team has two scrimmages on that date. */
export function sweatersOf(
  sql: Sql,
  team: string,
  localDate: string,
): { person_id: string; said: Sweater }[] {
  const { only, words } = wordsOf(sql, team, localDate);
  return only ? words : [];
}

onGameMerged(
  "sweaters",
  (sql, from, to) => {
    // One person has one word for a game: the surviving game's stays.
    sql.exec(
      `DELETE FROM hone_sweaters WHERE game_id=?1 AND person_id IN
        (SELECT person_id FROM hone_sweaters WHERE game_id=?2)`,
      from,
      to,
    );
    sql.exec("UPDATE hone_sweaters SET game_id=?2 WHERE game_id=?1", from, to);
  },
  { tables: ["hone_sweaters"] },
);
