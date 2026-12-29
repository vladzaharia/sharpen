/** What is open for a team, to its Captain: Monday's week, Tuesday's news, the noon of a game. */

import type { Temporal } from "@js-temporal/polyfill";
import { DUTY_NAMES, firstYes, NO_REPLY, willComeWords } from "../copy";
import { enqueueNotice } from "../core/delivery";
import { clock, dayOfDate, gameDateTime, weekdayOf } from "../core/game-clock";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { gameRinkPath } from "../core/rink-guides";
import {
  alert,
  type Button,
  type Buttons,
  cut,
  jobs,
  list,
  name,
  only,
  press,
  sentence,
} from "../discord/parts";
import { escapeMarkdown, webUrl } from "../discord-layout";
import { textEmoji } from "../emojis";
import { InputError } from "../errors";
import { nameOf } from "../people/facts";
import type { Message } from "../protocol";
import { sha256Hex } from "../sha256";
import { currentCa } from "./alerts";
import { lastGoalieOut, shownAnswers } from "./availability";
import { handedView } from "./captain/handover";
import { standIn } from "./captain/handover-store";
import type { TeamHandler } from "./discord";
import { type Duty, gameDuties, nextUp, setDuty } from "./duties";
import { openEligibility } from "./eligibility-open";
import { onGameMerged } from "./league/game-merged";
import { lastNudges, nudgeable, nudgeReach, queueNudge } from "./nudges";
import { personOf, teamPlayerKinds } from "./positions";
import { quietTimes } from "./posts";
import { effectiveRank, type RankRoles } from "./ranks";
import { readRoster } from "./roster";
import { gameSettings } from "./settings";
import { startAsk, stopAsk } from "./sub-asks";
import { askedNote } from "./sub-captain";
import { dmId } from "./sub-messages";
import { allowed, askable, codeFor } from "./subs-discord";
import { redrawn } from "./ticket/answers";
import { dayClock } from "./ticket/times";
import {
  benchCount,
  droppedSkater,
  moveIn,
  settleSeats,
  waitingFor,
} from "./waitlist";
import { willCome } from "./who-comes/store";
import { teamMemberIds } from "./whos-in";

export const captainDayPrefix = "cap-list:";
const DAY = 86_400;
/** A list that could not go out this long after its hour is not sent late. */
const LATE = 3 * 3600;
const HOURS = { week: "18:00", new: "12:00", day: "12:00" } as const;
type Kind = keyof typeof HOURS;
/**
 * A question about one game: somebody dropped out of it, the league moved it and not all can come,
 * or it is short of the league's minimum. It goes out when that happens, not at a set hour.
 */
type Trouble = "goalie" | "skater" | "moved" | "short";
const troubled = (kind: string): kind is Trouble =>
  kind === "goalie" ||
  kind === "skater" ||
  kind === "moved" ||
  kind === "short";
const askKind = (kind: Trouble) => (kind === "goalie" ? "goalie" : "skater");
/** After a move the players get this long to answer before the Captain is asked. */
const MOVED_WAIT = 3600;
/** The other Captain is asked after this long without an answer. */
const SECOND = 600;
/** A Captain is not rung about the same game again within this long. */
const AGAIN = 3600;

type Row = {
  id: string;
  team_id: string;
  person_id: string;
  kind: Kind | Trouble | "away";
  /** The local date of a list; empty for a question; for "away", the handover and which message. */
  day: string;
  /** The game of a question. */
  game_id: string | null;
  /** When it went out, for a question the last time it rang. */
  made_at: number;
  /** The lines a list showed; the players a question rang about. */
  seen: string;
  channel_id: string | null;
  message_id: string | null;
  shown: string;
};
type Game = {
  id: string;
  team_id: string;
  starts_at: number;
  time_zone: string;
};
type Item = {
  key: string;
  say: string;
  note?: string;
  /** How the first line of the message says it. */
  head: string;
  action?: "ask" | "remind" | "give" | "open" | "up";
  label?: string;
  people?: string[];
  /** An ask: how many yeses it takes. */
  places?: number;
  /** Its button is the filled one, where no other is. */
  main?: boolean;
  duty?: Duty;
  game: Game;
};

type Who = Parameters<typeof stopAsk>[1];
/** A line with its own press. */
const allBy = (rowId: string) => `cap-all:${rowId}`;
const pressed = (item: Item) =>
  item.action === "ask" || item.action === "remind" || item.action === "give";

const nowSeconds = () => Math.floor(Date.now() / 1000);
const short = (value: string) =>
  sha256Hex(new TextEncoder().encode(value)).slice(0, 8);
/**
 * What a button says it will do, to whom. The people are read again at the press: one that no
 * longer matches is settled, so nobody else is reached than the label named.
 */
const mark = (item: Item) =>
  short([item.key, item.action, ...(item.people ?? [])].join("|"));
/** A first name as a button shows it; `first` is the same one where Discord reads markdown. */
const firstOnButton = (core: Core, personId: string) =>
  cut(nameOf(core.storage.sql, personId).split(" ")[0] ?? "");
const first = (core: Core, personId: string) =>
  escapeMarkdown(firstOnButton(core, personId));
const installed = (sql: SqlStorage) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='captain_lists'",
    )
    .toArray().length > 0;

const zoned = (seconds: number, zone: string) => gameDateTime(seconds, zone);
/** "Wed" within a week, else "Sat Jan 2". */
function dayName(game: Game, now: number) {
  const date = zoned(game.starts_at, game.time_zone).toPlainDate();
  return game.starts_at - now < 7 * DAY
    ? weekdayOf(date)
    : dayOfDate(date, null);
}

const upcoming = (core: Core, teamId: string, now: number) =>
  core.storage.sql
    .exec<Game>(
      `SELECT g.id, g.team_id, g.starts_at, g.time_zone FROM games g JOIN teams t ON t.id = g.team_id
       WHERE g.team_id = ? AND t.archived_at IS NULL AND g.archived_at IS NULL AND g.status = 'scheduled'
         AND g.starts_at > ? AND g.starts_at <= ? ORDER BY g.starts_at, g.id`,
      teamId,
      now,
      now + 14 * DAY,
    )
    .toArray();

/** Who the Captain stopped asking since `since`: not proposed again on the same list. */
const letGo = (core: Core, gameId: string, since: number) =>
  core.storage.sql
    .exec<{ kind: "skater" | "goalie"; person_id: string }>(
      `SELECT a.kind, p.person_id FROM sub_asks a JOIN sub_ask_people p ON p.ask_id = a.id
       WHERE a.game_id = ? AND a.state = 'stopped' AND a.ended_at >= ? ORDER BY p.seq`,
      gameId,
      since,
    )
    .toArray();

/** The asks for a sub that still wait for an answer. */
const asking = (core: Core, gameId: string) =>
  core.storage.sql
    .exec<{
      id: string;
      kind: "skater" | "goalie";
      person_id: string;
      until: number | null;
    }>(
      `SELECT a.id, a.kind, p.person_id, p.until FROM sub_asks a JOIN sub_ask_people p ON p.ask_id = a.id
       WHERE a.game_id = ? AND a.state = 'asking' AND p.state = 'asked' ORDER BY p.seq`,
      gameId,
    )
    .toArray();

const free = (
  core: Core,
  game: Game,
  kind: "skater" | "goalie",
  discordId: string,
  now: number,
) =>
  askable(
    core.storage.sql,
    game as Parameters<typeof askable>[1],
    codeFor(kind, null),
    now,
    discordId,
  )
    .filter((one) => !one.off && !one.out && !one.clash)
    .map((one) => one.personId);

function goalieItem(
  core: Core,
  game: Game,
  discordId: string,
  now: number,
  dropped: string[],
): Item | undefined {
  const { sql } = core.storage;
  if (benchCount(sql, game.id).goalies.in) return;
  if (asking(core, game.id).some((one) => one.kind === "goalie")) return;
  const day = dayName(game, now);
  const [one] = free(core, game, "goalie", discordId, now).filter(
    (id) => !dropped.includes(id),
  );
  const gone = dropped.map((id) => first(core, id));
  const head = `no goalie for ${dayClock(game.starts_at, game.time_zone)}`;
  const key = `goalie|${game.id}`;
  if (!one)
    return {
      key,
      game,
      head,
      say: `No goalie ${day}`,
      note: "Nobody on the list is free",
      action: "open",
      label: "Find one",
    };
  return {
    key,
    game,
    head,
    say: `${first(core, one)} is free in goal`,
    note: gone.length
      ? `${list(gone)} ${gone.length === 1 ? "is" : "are"} no longer asked`
      : `No goalie is in ${day}`,
    action: "ask",
    label: `Ask ${firstOnButton(core, one)}`,
    people: [one],
  };
}

/** Skaters who have not answered. */
function skatersSilent(core: Core, game: Game) {
  const { sql } = core.storage;
  const kinds = teamPlayerKinds(sql, game.team_id);
  // A Maybe is nudged too, but it is an answer.
  const answered = new Set(shownAnswers(sql, game.id).map((r) => r.person_id));
  return nudgeable(sql, game.id, game.team_id).filter(
    (id) => kinds.get(id) !== "goalie" && !answered.has(id),
  ).length;
}

/**
 * A game that needs skaters, by the answers or by how many are expected to come. Only counts are
 * worded: nothing is said of a single person beyond who is free to ask.
 */
function skaterItem(
  core: Core,
  game: Game,
  discordId: string,
  now: number,
  dropped: string[],
): Item | undefined {
  const { sql } = core.storage;
  const count = benchCount(sql, game.id).skaters;
  const minimum = gameSettings(sql, game.team_id).min_dressed;
  const missing = minimum - count.in;
  const will = willCome(sql, game.id, now)?.will;
  const under = will !== undefined && will < minimum;
  const near = game.starts_at - now <= 2 * DAY;
  if (missing <= 0 && !under) return;
  // A full bench takes nobody more.
  if (missing <= 0 && count.max !== null && count.in >= count.max) return;
  // Further out, the answers still to come are expected to fill it.
  if (will !== undefined && !under && !near) return;
  if (asking(core, game.id).some((one) => one.kind === "skater")) return;
  const day = dayName(game, now);
  const short = `${day} is ${missing} short`;
  let say = short;
  let lead: string | undefined;
  let places = missing;
  if (will !== undefined) {
    // Within two days never fewer than the answers are short by.
    places = Math.max(near ? missing : 0, minimum - will, 0);
    if (missing > 0 && near) lead = willComeWords(will);
    else say = willComeWords(will, day);
  } else if (!near) {
    const silent = skatersSilent(core, game);
    if (silent && count.in + silent >= minimum) {
      say = `${count.in} ${count.in === 1 ? "is" : "are"} in for ${day}`;
      lead = `${silent} ${silent === 1 ? "has" : "have"} not answered`;
    }
  }
  const people = free(core, game, "skater", discordId, now)
    .filter((id) => !dropped.includes(id))
    .slice(0, Math.min(places, 2));
  const names = people.map((id) => first(core, id));
  const who = names.length
    ? `${list(names)} ${names.length === 1 ? "is" : "are"} free`
    : "Nobody on the list is free";
  const item = {
    key: `skater|${game.id}`,
    game,
    head: say,
    say,
    note: lead ? `${lead}. ${who}` : who,
  };
  if (!people.length) return { ...item, action: "open", label: "Find one" };
  return {
    ...item,
    action: "ask",
    label: names.length === 1 ? `Ask ${names[0]}` : "Ask both",
    people,
    places,
    main: say !== short || lead !== undefined,
  };
}

/** Who has neither answered nor been reminded since `since`. */
function unanswered(core: Core, game: Game, since: number) {
  const reminded = lastNudges(core.storage.sql, game.id);
  return nudgeable(core.storage.sql, game.id, game.team_id).filter(
    (id) => (reminded.get(id) ?? 0) < since,
  );
}

/** Everything open now. The first game has all of it; a later one only who is missing. */
function openThings(
  core: Core,
  row: Row,
  discordId: string,
  now: number,
  span?: { from: number; to: number },
) {
  const { sql } = core.storage;
  // The games the message was made for: a game that has started leaves it, and no later one moves in.
  const all = upcoming(core, row.team_id, row.made_at);
  const games = (
    row.kind === "day"
      ? all.filter(
          (game) =>
            zoned(game.starts_at, game.time_zone).toPlainDate().toString() ===
            row.day,
        )
      : all
          .filter(
            (game) =>
              !span ||
              (game.starts_at >= span.from && game.starts_at < span.to),
          )
          .slice(0, 2)
  ).filter((game) => game.starts_at > now);
  const away = row.kind === "away";
  const items: (Item | undefined)[] = [];
  for (const [index, game] of games.entries()) {
    const near = row.kind === "day" || index === 0;
    const gone = letGo(core, game.id, row.made_at);
    const without = (kind: "goalie" | "skater") =>
      gone.filter((one) => one.kind === kind).map((one) => one.person_id);
    items.push(goalieItem(core, game, discordId, now, without("goalie")));
    items.push(skaterItem(core, game, discordId, now, without("skater")));
    // For days handed over, a duty nobody has counts in every game.
    if (!near && !away) continue;
    const day = dayName(game, now);
    const waiting = near ? unanswered(core, game, row.made_at) : [];
    if (waiting.length) {
      // Everybody without an answer is named; the button is for those a reminder still reaches.
      const reach = nudgeReach(sql, game.id, now, discordId).filter((id) =>
        waiting.includes(id),
      );
      const names = waiting.map((id) => first(core, id));
      // Past three the names do not fit a title, so they read under it.
      const many = names.length > 3;
      const more = names.length - 6;
      items.push({
        key: `roll|${game.id}`,
        game,
        head: `${names.length} ${names.length === 1 ? "has" : "have"} not answered for ${day}`,
        say: many
          ? `${names.length} have not answered ${day}`
          : list(names, "and"),
        note: many
          ? more > 0
            ? `${names.slice(0, 6).join(", ")} and ${more} more`
            : list(names, "and")
          : `No reply for ${day} yet`,
        ...(reach.length
          ? {
              action: "remind" as const,
              label:
                reach.length === 1
                  ? `Remind ${firstOnButton(core, reach[0] as string)}`
                  : reach.length === names.length
                    ? "Remind them"
                    : `Remind ${reach.length}`,
              people: reach,
            }
          : { action: "open" as const, label: "Open" }),
      });
    }
    for (const { duty, personId } of gameDuties(sql, game.id)) {
      if (personId) continue;
      const thing = DUTY_NAMES[duty].toLowerCase();
      const next = nextUp(sql, game.id, duty);
      items.push({
        key: `duty:${duty}|${game.id}`,
        game,
        duty,
        head: `nobody has the ${thing} ${day}`,
        say: `Nobody has the ${thing} ${day}`,
        ...(next && {
          note: `${first(core, next)} is next`,
          action: "give" as const,
          label: `Give it to ${firstOnButton(core, next)}`,
          people: [next],
        }),
        ...(!next && { action: "open" as const, label: "Open" }),
      });
    }
    if (near && row.kind !== "week" && !readRoster(sql, game.id)?.publishedAt) {
      const count = benchCount(sql, game.id).skaters.in;
      items.push({
        key: `lines|${game.id}`,
        game,
        head: `${day} has no lines yet`,
        say: `${day} has no lines yet`,
        note: count === 1 ? "1 skater is in" : `${count} skaters are in`,
        action: "open",
        label: "Lineup",
      });
    }
  }
  return { games, items: items.filter((item) => item !== undefined) };
}

const rowOf = (core: Core, id: string) =>
  core.storage.sql
    .exec<Row>("SELECT * FROM captain_lists WHERE id = ?", id)
    .toArray()[0];

const discordOf = (core: Core, personId: string) =>
  core.storage.sql
    .exec<{ discord_id: string }>(
      "SELECT discord_id FROM profiles WHERE person_id = ?",
      personId,
    )
    .toArray()[0]?.discord_id;

const stillCaptain = (core: Core, row: Row) => {
  const settings = core.storage.kv.get<RankRoles>("settings");
  if (!settings) return false;
  const rank = effectiveRank(
    core.storage.sql,
    settings,
    row.person_id,
    row.team_id,
  );
  return rank === "captain" || rank === "alternate";
};

/** Monday's list, so that Tuesday says only what is new. */
const weekSeen = (core: Core, row: Row) =>
  JSON.parse(
    core.storage.sql
      .exec<{ seen: string }>(
        "SELECT seen FROM captain_lists WHERE team_id = ? AND person_id = ? AND kind = 'week' AND made_at > ? ORDER BY made_at DESC LIMIT 1",
        row.team_id,
        row.person_id,
        row.made_at - 7 * DAY,
      )
      .toArray()[0]?.seen ?? "[]",
  ) as string[];

/** One ask that still waits for its answer. */
type Waiting = {
  askId: string;
  say: string;
  who: string;
  many: boolean;
  until?: string;
};

/** What became of the lines this message showed, and of what is being waited for. */
function doneNotes(core: Core, row: Row, games: Game[], now: number) {
  const { sql } = core.storage;
  const seen = new Set<string>([
    ...(JSON.parse(row.seen) as string[]),
    ...(row.kind === "new" ? weekSeen(core, row) : []),
  ]);
  const notes: string[] = [];
  const waiting: Waiting[] = [];
  const gone: string[] = [];
  for (const game of games) {
    const day = dayName(game, now);
    const asked = asking(core, game.id);
    for (const askId of new Set(asked.map((one) => one.id))) {
      const of = asked.filter((one) => one.id === askId);
      const until = of[0]?.until;
      waiting.push({
        askId,
        say: `${of[0]?.kind === "goalie" ? "Goalie" : "Skater"} ${day}`,
        who: list(of.map((one) => first(core, one.person_id))),
        many: of.length > 1,
        until: until ? `until ${dayClock(until, game.time_zone)}` : undefined,
      });
    }
    gone.push(
      ...letGo(core, game.id, row.made_at).map((one) =>
        first(core, one.person_id),
      ),
    );
    for (const { duty, personId } of gameDuties(sql, game.id))
      if (personId && seen.has(`duty:${duty}|${game.id}`))
        notes.push(
          `${first(core, personId)} has the ${DUTY_NAMES[duty].toLowerCase()} ${day}`,
        );
    const reminded = [...lastNudges(sql, game.id)]
      .filter(([, at]) => at >= row.made_at)
      .map(([id]) => first(core, id));
    if (seen.has(`roll|${game.id}`) && reminded.length)
      notes.push(
        `${list(reminded)} ${reminded.length === 1 ? "is" : "are"} reminded`,
      );
  }
  if (gone.length)
    notes.unshift(
      `${list(gone)} ${gone.length === 1 ? "knows" : "know"} you have it`,
    );
  return { notes, waiting, stopped: gone.length > 0 };
}

const goaliePerson = (core: Core, game: Game, personId: string) =>
  teamPlayerKinds(core.storage.sql, game.team_id).get(personId) === "goalie";

/** Who dropped out and left a place nobody has taken: the reason for a question. */
function trouble(core: Core, game: Game, kind: Trouble, now: number) {
  const { sql } = core.storage;
  const count = benchCount(sql, game.id);
  if (kind === "moved") {
    const at = sql
      .exec<{ moved_at: number | null }>(
        "SELECT moved_at FROM games WHERE id = ?",
        game.id,
      )
      .toArray()[0]?.moved_at;
    if (!at || now - at >= DAY || !cannot(core, game).length) return;
    // At once when nobody can.
    if (now < at + MOVED_WAIT && count.skaters.in) return;
    return { person_id: `moved:${at}` };
  }
  if (kind === "short")
    return openEligibility(sql, { ...game, status: "scheduled" }, now)
      .belowStart
      ? { person_id: "short" }
      : undefined;
  if (kind === "goalie") {
    // The same moment the thread is told: the card is out and the game is near.
    const told = sql
      .exec(
        "SELECT 1 FROM ca_alerts WHERE kind = 'goalie-out' AND game_id = ? AND resolved_at IS NULL",
        game.id,
      )
      .toArray().length;
    if (count.goalies.in || !told) return;
    return lastGoalieOut(sql, game);
  }
  // Somebody from the waitlist may have moved up into the place.
  const { max } = count.skaters;
  if (max !== null && count.skaters.in >= max) return;
  return droppedSkater(sql, game);
}

const cannot = (core: Core, game: Game) =>
  core.storage.sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM availability WHERE game_id = ? AND status = 'out' ORDER BY set_at, person_id",
      game.id,
    )
    .toArray()
    .map((row) => row.person_id)
    .filter((id) => !goaliePerson(core, game, id));

/** The team's own skaters: not its goalies and not its subs. */
function skaterCount(core: Core, game: Game) {
  const { sql } = core.storage;
  const subs = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM team_subs WHERE team_id = ?",
        game.team_id,
      )
      .toArray()
      .map((row) => row.person_id),
  );
  return teamMemberIds(sql, game.team_id).filter(
    (id) => !subs.has(id) && !goaliePerson(core, game, id),
  ).length;
}

/** The team in front of the first line, unless that runs past a phone's title. */
const titled = (team: string, line: string) => {
  const full = `${name(team)}: ${line}`;
  return full.length <= 60 ? full : line;
};

/** "Goldberg is out tonight. Ask Gaffney?", and what became of it. */
function question(
  core: Core,
  row: Row,
  kind: Trouble,
  discordId: string,
  teamName: string,
  guildId: string,
  now: number,
) {
  const { sql } = core.storage;
  const game = upcoming(core, row.team_id, now).find(
    (one) => one.id === row.game_id,
  );
  if (!game) return;
  const today = zoned(now, game.time_zone)
    .toPlainDate()
    .equals(zoned(game.starts_at, game.time_zone).toPlainDate());
  const day = today ? "tonight" : dayName(game, now);
  const dropped = trouble(core, game, kind, now);
  const asks = asking(core, game.id).filter(
    (one) => one.kind === askKind(kind),
  );
  const to = (action: string, ref: string) =>
    dmId(guildId, `${row.id}-${ref}`, action);
  const link = webUrl(gameRinkPath(game.id), guildId);
  const open = press("opensharpen", webUrl("/", guildId));
  const items: Item[] = [];
  const done = (say: string) => ({
    message: sentence({
      mark: "complete",
      say: `${name(teamName)}: ${say}`,
      buttons: [open],
    }),
    keys: [] as string[],
    items,
  });
  if (!dropped) {
    const count = benchCount(sql, game.id);
    return done(
      kind === "goalie" && count.goalies.in
        ? `a goalie is in for ${day}`
        : "nothing left to settle",
    );
  }
  const already = new Set(asks.map((one) => one.person_id));
  const people = free(core, game, askKind(kind), discordId, now).filter(
    (id) => !already.has(id) && id !== dropped.person_id,
  );
  const [next, ...others] = people;
  const count = benchCount(sql, game.id).skaters.in;
  const also = (ids: string[]) =>
    ids.length
      ? ([
          kind === "goalie" ? "pos_g" : "pos_s",
          "Also free",
          list(ids.slice(0, 3).map((id) => first(core, id))),
        ] as const)
      : undefined;
  const item = (
    action: "ask" | "open" | "up",
    key: string,
    person?: string,
  ) => {
    const made: Item = {
      key,
      game,
      head: "",
      say: "",
      action,
      people: person ? [person] : [],
    };
    items.push(made);
    return to(`list-${action}`, mark(made));
  };
  const someone = press("else", link);
  const waiting =
    kind === "skater"
      ? waitingFor(sql, game.id, { kind: "skater" })[0]?.personId
      : undefined;
  const without = () =>
    [
      "answer_in",
      "",
      `${count} ${count === 1 ? "skater" : "skaters"} ${kind === "goalie" ? "in" : `without ${first(core, dropped.person_id)}`}`,
    ] as const;
  if (waiting)
    return {
      message: alert({
        say: titled(
          teamName,
          `${first(core, dropped.person_id)} is out ${day}. Ask ${first(core, waiting)}?`,
        ),
        note: `${first(core, waiting)} is first on the waitlist`,
        facts: [without()],
        buttons: [
          press("ask", item("up", `skater|up|${waiting}`, waiting), {
            label: `Ask ${firstOnButton(core, waiting)}`,
            look: "main",
          }),
          someone,
        ],
      }),
      keys: [],
      items,
    };
  if (asks.length) {
    const names = asks.map((one) => first(core, one.person_id));
    const until = asks[0]?.until;
    const stop = press(
      "stop",
      dmId(guildId, `${asks[0]?.id}.${row.id}`, "list-stop"),
      { label: "Stop asking" },
    );
    return {
      message: alert({
        say: `${name(teamName)}: ${list(names)} ${names.length === 1 ? "is" : "are"} asked${until ? ` until ${dayClock(until, game.time_zone)}` : ""}`,
        note: askedNote(core, asks[0]?.id ?? "", names.length),
        facts: [also(people)],
        buttons: next
          ? [
              stop,
              press(
                "askmore",
                item("ask", `${askKind(kind)}-more|${next}`, next),
                {
                  label: "Ask more",
                },
              ),
            ]
          : [stop],
      }),
      keys: [],
      items,
    };
  }
  if (kind === "moved" || kind === "short") {
    const asked = people.slice(0, 3);
    const names = (ids: string[]) =>
      list(ids.slice(0, 3).map((id) => first(core, id)));
    let ask: ReturnType<typeof press> | undefined;
    if (asked.length) {
      const made: Item = {
        key: `skater|${kind}`,
        game,
        head: "",
        say: "",
        action: "ask",
        people: asked,
      };
      items.push(made);
      ask = press("ask", to("list-ask", mark(made)), {
        label:
          asked.length === 1
            ? `Ask ${firstOnButton(core, asked[0] as string)}`
            : `Ask all ${asked.length}`,
        look: "main",
      });
    }
    const subs =
      asked.length === 1
        ? `Ask ${first(core, asked[0] as string)}?`
        : "Ask subs?";
    if (kind === "moved") {
      const out = cannot(core, game);
      const start = clock(game.starts_at, game.time_zone);
      const made = items.find((item) => item.key === "skater|moved");
      if (made) made.places = out.length;
      return {
        message: alert({
          say: titled(
            teamName,
            `${out.length} of ${skaterCount(core, game)} can’t make ${start}. ${asked.length ? subs : "Nobody is free"}`,
          ),
          note:
            asked.length > 1
              ? `The ${firstYes(Math.min(out.length, asked.length))}`
              : undefined,
          facts: [
            ["answer_out", "Can’t", names(out)],
            asked.length
              ? (["roster_sub", "Free", names(asked)] as const)
              : undefined,
          ],
          buttons: (ask ? [ask, someone] : [someone]) as unknown as Parameters<
            typeof alert
          >[0]["buttons"],
        }),
        keys: [],
        items,
      };
    }
    const short = openEligibility(
      sql,
      { ...game, status: "scheduled" },
      now,
    ).belowStart;
    if (!short) return done("nothing left to settle");
    const sought = items.find((item) => item.key === "skater|short");
    if (sought) sought.places = short.minimum - short.count;
    const silent = unanswered(core, game, row.made_at);
    const reach = nudgeReach(core.storage.sql, game.id, now, discordId);
    let remind: ReturnType<typeof press> | undefined;
    if (reach.length) {
      const made: Item = {
        key: "remind|short",
        game,
        head: "",
        say: "",
        action: "remind",
        people: reach,
      };
      items.push(made);
      remind = press("remind", to("list-remind", mark(made)), {
        label:
          reach.length <= 2
            ? `Remind ${list(reach.map((id) => firstOnButton(core, id)))}`
            : `Remind ${reach.length}`,
        look: "plain",
      });
    }
    return {
      message: alert({
        say: titled(
          teamName,
          `${short.count} ${short.count === 1 ? "skater" : "skaters"} for ${today ? "tonight" : dayName(game, now)}, and ${short.minimum} are needed${asked.length > 1 ? `. Ask ${asked.length} subs?` : asked.length ? `. ${subs}` : ""}`,
        ),
        facts: [
          asked.length
            ? ([
                "roster_sub",
                "Free",
                asked.length > 1
                  ? `${names(asked)}. The ${firstYes(Math.min(short.minimum - short.count, asked.length))}`
                  : names(asked),
              ] as const)
            : undefined,
          silent.length
            ? (["answer_none", NO_REPLY, names(silent)] as const)
            : undefined,
          ["game_forfeit", "", "Without them it counts as a loss"],
        ],
        buttons: [
          ask ?? someone,
          ...(remind ? [remind] : []),
          press("therule", webUrl("/apps/player/rules", guildId)),
        ] as unknown as Parameters<typeof alert>[0]["buttons"],
      }),
      keys: [],
      items,
    };
  }
  const out = first(core, dropped.person_id);
  return {
    message: alert({
      say: next
        ? titled(teamName, `${out} is out ${day}. Ask ${first(core, next)}?`)
        : `${name(teamName)}: ${out} is out ${day}`,
      note: next
        ? `${first(core, next)} is free`
        : "Nobody on the list is free",
      facts: [without(), also(others)],
      buttons: next
        ? [
            press("ask", item("ask", `${kind}|${next}`, next), {
              label: `Ask ${firstOnButton(core, next)}`,
              look: "main",
            }),
            someone,
          ]
        : [someone],
    }),
    keys: [],
    items,
  };
}

/** The rows of what is open, each with its one button. */
function rowsOf(guildId: string, rowId: string) {
  const to = (action: string, item: Item) =>
    dmId(guildId, `${rowId}-${mark(item)}`, action);
  const button = (item: Item, alone: boolean): Button =>
    pressed(item)
      ? press("ask", to(`list-${item.action}`, item), {
          label: item.label,
          look: alone && item.main ? "main" : "plain",
        })
      : press(
          item.label === "Lineup"
            ? "lines"
            : item.label === "Find one"
              ? "find"
              : "open",
          webUrl(gameRinkPath(item.game.id), guildId),
          { label: item.label },
        );
  const stop = (one: Waiting) =>
    press("stop", dmId(guildId, `${one.askId}.${rowId}`, "list-stop"), {
      label: "Stop asking",
    });
  const lines = (items: Item[], waiting: Waiting[]) => [
    ...items.map((item) => ({
      say: item.say,
      note: item.note,
      button: button(item, items.filter(pressed).length === 1),
    })),
    ...waiting.map((one) => ({
      say: one.say,
      note: one.until ? `${one.who}, ${one.until}` : one.who,
      button: stop(one),
    })),
  ];
  return { stop, lines };
}

/**
 * What is open for the Captain who reads a message about days handed over, in the rows and with the
 * buttons of the day's message. The row holds the presses; who may press is asked there, as always.
 */
export function openLines(
  core: Core,
  of: {
    key: string;
    teamId: string;
    personId: string;
    span?: { from: number; to: number };
  },
  now: number,
) {
  const none = { lines: [], keys: [] as string[], items: [] as Item[] };
  const guildId = core.storage.kv.get<string>("guild-id");
  const discordId = discordOf(core, of.personId);
  const id = short(`${of.key}|away`);
  core.storage.sql.exec(
    "INSERT OR IGNORE INTO captain_lists (id, team_id, person_id, kind, day, made_at, seen) VALUES (?, ?, ?, 'away', ?, ?, '[]')",
    id,
    of.teamId,
    of.personId,
    of.key,
    now,
  );
  const row = rowOf(core, id);
  if (!row || !guildId || !discordId || !stillCaptain(core, row)) return none;
  const { games, items } = openThings(core, row, discordId, now, of.span);
  const { waiting } = doneNotes(core, row, games, now);
  return {
    lines: rowsOf(guildId, id).lines(items, waiting),
    keys: items.map((item) => item.key),
    items,
  };
}

function view(core: Core, row: Row, now: number) {
  const guildId = core.storage.kv.get<string>("guild-id");
  const discordId = discordOf(core, row.person_id);
  const team = core.storage.sql
    .exec<{ name: string }>("SELECT name FROM teams WHERE id = ?", row.team_id)
    .toArray()[0];
  if (!guildId || !discordId || !team || !stillCaptain(core, row)) return;
  if (row.kind === "away") return handedView(core, row.day, now);
  if (troubled(row.kind))
    return question(core, row, row.kind, discordId, team.name, guildId, now);
  const found = openThings(core, row, discordId, now);
  const before = row.kind === "new" ? new Set(weekSeen(core, row)) : undefined;
  const items = found.items.filter((item) => !before?.has(item.key));
  const { notes, waiting, stopped } = doneNotes(core, row, found.games, now);
  const game = found.games[0];
  if (!game) return;
  // The other Captain did everything: this list says so until it is asked for.
  const other = core.storage.kv.get<{ by: string; n: number }>(allBy(row.id));
  if (other && !items.length)
    return {
      message: sentence({
        mark: "complete",
        say: `${name(team.name)}: ${other.by} did all ${other.n}. Nothing left for you`,
        buttons: [
          press("list", dmId(guildId, `${row.id}-all`, "list-show"), {
            label: "Show me",
          }),
        ],
      }),
      keys: [],
      items,
    };
  const link = (of: Game) => webUrl(gameRinkPath(of.id), guildId);
  const count = items.length;
  const things = `${count} ${count === 1 ? "thing" : "things"} open for tonight`;
  const rest = count - 1;
  const say = `${name(team.name)}: ${
    !count
      ? row.kind === "day"
        ? "nothing open for tonight"
        : waiting.length || notes.length
          ? "nothing left for you until somebody answers"
          : "nothing left to settle"
      : row.kind === "day"
        ? things
        : `${items[0]?.head}${rest ? `, and ${rest} more to settle` : ""}`
  }`;
  const { stop, lines: linesOf } = rowsOf(guildId, row.id);
  // With nothing else to press, or after a stop, each waiting ask is its own line.
  const lined = !count || stopped;
  // One press for every line with its own press, from two lines on.
  const open = items.filter(pressed).length;
  const ways = [
    ...(open > 1
      ? [
          press("doall", dmId(guildId, `${row.id}-all`, "list-all"), {
            label: open === 2 ? "Do both" : `Do all ${open}`,
            look: "main",
          }),
        ]
      : []),
    ...(lined ? [] : waiting.slice(0, 2).map(stop)),
    // Not twice: a line may be the way to the lineup itself.
    items.some((item) => item.label === "Lineup")
      ? press("opensharpen", webUrl("/", guildId))
      : press("lines", link(game)),
  ] as unknown as Buttons;
  const said = [
    ...notes,
    ...(lined
      ? []
      : waiting.map(
          (one) =>
            `${one.who} ${one.many ? "are" : "is"} asked${one.until ? `, ${one.until}` : ""}`,
        )),
  ];
  const note = said.length
    ? `${textEmoji("complete")} ${said.join(". ")}`
    : undefined;
  const lines = linesOf(items, lined ? waiting.slice(0, 8) : []);
  // The one row would say the first line again: its button moves under it.
  const lone =
    lines.length === 1 &&
    items[0]?.say.toLowerCase() === items[0]?.head.toLowerCase() &&
    row.kind !== "day"
      ? lines[0]
      : undefined;
  const message = lone
    ? sentence({
        say,
        note: [note, lone.note].filter(Boolean).join("\n") || undefined,
        buttons: [lone.button, ...ways] as unknown as Buttons,
      })
    : lines.length
      ? jobs({ say, note, items: lines, buttons: ways })
      : sentence({ mark: "complete", say, note, buttons: ways });
  return { message, keys: items.map((item) => item.key), items };
}

/** The hour a list of `kind` is due for a team on `date`, or undefined when it has none that day. */
function dueOn(
  core: Core,
  teamId: string,
  kind: Kind,
  date: Temporal.PlainDate,
  zone: string,
) {
  if (kind === "week" && date.dayOfWeek !== 1) return;
  if (kind === "new" && date.dayOfWeek !== 2) return;
  const at =
    date.toZonedDateTime({ timeZone: zone, plainTime: HOURS[kind] })
      .epochMilliseconds / 1000;
  if (
    kind === "day" &&
    !upcoming(core, teamId, at).some((game) =>
      zoned(game.starts_at, game.time_zone).toPlainDate().equals(date),
    )
  )
    return;
  return at;
}

/** Every team with games, its Captain (or else its Alternates) and its clock. */
function* captains(core: Core) {
  for (const team of core.storage.sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray()) {
    const ranked = currentCa(core, team.id);
    const captain = ranked.filter((one) => one.rank === "captain");
    // Whoever has the team for these days gets the Captain's lists. Both are queued:
    // who reads one is decided when it is sent.
    const heard = new Set(
      (captain.length ? captain : ranked).flatMap((one) => [
        one,
        standIn(core.storage.sql, team.id, one, ranked, nowSeconds()),
      ]),
    );
    for (const one of heard) yield { team, one };
  }
}

function send(core: Core, row: Row, discordId: string) {
  enqueueNotice(core.storage, {
    id: `${captainDayPrefix}${row.id}`,
    userId: discordId,
    ring: troubled(row.kind)
      ? "captain.dropout"
      : row.kind === "week"
        ? "captain.week"
        : "captain.today",
    startsAt: troubled(row.kind)
      ? (core.storage.sql
          .exec<{ starts_at: number }>(
            "SELECT starts_at FROM games WHERE id = ?",
            row.game_id,
          )
          .toArray()[0]?.starts_at ?? null)
      : null,
    module: "team",
    replace: true,
    at: Date.now(),
    message: {} as Message,
  });
}

/** Their direct messages are closed to Sharpen. */
const closed = (sql: Core["storage"]["sql"], discordId: string) =>
  sql
    .exec(
      "SELECT 1 FROM dm_channels WHERE user_id = ? AND blocked_at IS NOT NULL",
      discordId,
    )
    .toArray().length > 0;

/** The games somebody dropped out of, with the newest drop: each is asked about once. */
function* troubles(core: Core, now: number) {
  const { sql } = core.storage;
  for (const team of sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray())
    for (const game of upcoming(core, team.id, now)) {
      for (const kind of ["goalie", "skater", "moved", "short"] as const) {
        // A move is asked about however far off the game is.
        if (kind !== "moved" && game.starts_at > now + 3 * DAY) continue;
        const dropped = trouble(core, game, kind, now);
        if (dropped) yield { team, game, kind, dropped };
      }
    }
}

/**
 * The Captain first, and the other one after ten minutes with nobody asked. Each has one question a
 * game and kind: a later drop out edits it, and rings only for another player, an hour on at the earliest.
 */
function askCaptain(core: Core, now: number) {
  const { sql } = core.storage;
  for (const { team, game, kind, dropped } of troubles(core, now)) {
    // A sub ask already out says nothing about who waits for the place.
    if (
      asking(core, game.id).some((one) => one.kind === askKind(kind)) &&
      !(kind === "skater" && waitingFor(sql, game.id, { kind: "skater" })[0])
    )
      continue;
    const ranked = currentCa(core, team.id).sort(
      (a, b) => Number(b.rank === "captain") - Number(a.rank === "captain"),
    );
    // Nobody holds the letters, or none of them can be written to: the waitlist fills the place.
    if (kind === "skater" && ranked.every((one) => closed(sql, one.discordId)))
      core.storage.transactionSync(() => settleSeats(sql, game.id, now, true));
    // Who has the team first, then as before; never somebody first about their own dropping out.
    const order = new Set([
      ...ranked.map((one) =>
        standIn(sql, team.id, one, ranked, now, [dropped.person_id]),
      ),
      ...ranked,
    ]);
    for (const one of [...order].slice(0, 2)) {
      const before = sql
        .exec<Row>(
          "SELECT * FROM captain_lists WHERE game_id = ? AND person_id = ? AND kind = ? ORDER BY made_at DESC LIMIT 1",
          game.id,
          one.personId,
          kind,
        )
        .toArray()[0];
      const told = JSON.parse(before?.seen ?? "[]") as string[];
      if (
        before &&
        (told.includes(dropped.person_id) || now < before.made_at + AGAIN)
      ) {
        if (now < before.made_at + SECOND) break;
        continue;
      }
      // A new message: an edit would not ring.
      const row: Row = {
        id: before?.id ?? short(`${game.id}|${one.personId}|${kind}`),
        team_id: team.id,
        person_id: one.personId,
        kind,
        day: "",
        game_id: game.id,
        made_at: now,
        seen: JSON.stringify([...told, dropped.person_id]),
        channel_id: null,
        message_id: null,
        shown: "",
      };
      sql.exec(
        `INSERT INTO captain_lists (id, team_id, person_id, kind, day, game_id, made_at, seen) VALUES (?, ?, ?, ?, '', ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET made_at = excluded.made_at, seen = excluded.seen, channel_id = NULL, message_id = NULL, shown = ''`,
        row.id,
        team.id,
        one.personId,
        kind,
        game.id,
        now,
        row.seen,
      );
      send(core, row, one.discordId);
      break;
    }
  }
}

/** When the next game that was moved is due to be asked about. */
const movedDue = (core: Core, now: number) =>
  core.storage.sql
    .exec<{ at: number | null }>(
      "SELECT MIN(moved_at) + ?1 AS at FROM games WHERE moved_at + ?1 > ?2 AND starts_at > ?2",
      MOVED_WAIT,
      now,
    )
    .one().at;

/** When the second Captain is due, in epoch seconds. */
const seconds = (core: Core, now: number) =>
  core.storage.sql
    .exec<{ at: number | null }>(
      "SELECT MIN(made_at) + ?1 AS at FROM captain_lists WHERE kind IN ('goalie', 'skater', 'moved', 'short') AND made_at + ?1 > ?2",
      SECOND,
      now,
    )
    .one().at;

/** Run by the alarm: what is due goes out once, and what is out is brought up to date. */
export function sweepCaptainDay(core: Core, now: number) {
  const { sql } = core.storage;
  const quiet = quietTimes(core);
  if (!quiet || !installed(sql)) return;
  const zone = quiet.timeZone;
  const today = zoned(now, zone).toPlainDate();
  for (const { id } of sql
    .exec<{ id: string }>(
      "DELETE FROM captain_lists WHERE made_at < ? RETURNING id",
      now - 8 * DAY,
    )
    .toArray())
    core.storage.kv.delete(allBy(id));
  askCaptain(core, now);
  for (const { team, one } of captains(core))
    for (const kind of Object.keys(HOURS) as Kind[]) {
      const at = dueOn(core, team.id, kind, today, zone);
      if (at === undefined || now < at || now > at + LATE) continue;
      const row: Row = {
        id: short(`${team.id}|${one.personId}|${kind}|${today}`),
        team_id: team.id,
        person_id: one.personId,
        kind,
        day: today.toString(),
        game_id: null,
        made_at: now,
        seen: "[]",
        channel_id: null,
        message_id: null,
        shown: "",
      };
      if (rowOf(core, row.id)) continue;
      const drawn = view(core, row, now);
      sql.exec(
        "INSERT INTO captain_lists (id, team_id, person_id, kind, day, made_at, seen) VALUES (?, ?, ?, ?, ?, ?, ?)",
        row.id,
        row.team_id,
        row.person_id,
        row.kind,
        row.day,
        row.made_at,
        JSON.stringify(drawn?.keys ?? []),
      );
      // Nothing open, no message.
      if (drawn?.keys.length) send(core, row, one.discordId);
    }
  for (const row of sql
    .exec<Row>(
      "SELECT * FROM captain_lists WHERE message_id IS NOT NULL AND made_at > ?",
      now - 7 * DAY,
    )
    .toArray()) {
    const drawn = view(core, row, now);
    const discordId = discordOf(core, row.person_id);
    if (drawn && discordId && JSON.stringify(drawn.message) !== row.shown)
      send(core, row, discordId);
  }
}

/** The next hour a list is due, in epoch milliseconds. */
export function captainDayWakes(core: Core, now: number): number[] {
  const quiet = quietTimes(core);
  if (!quiet || !installed(core.storage.sql)) return [];
  const zone = quiet.timeZone;
  const today = zoned(now, zone).toPlainDate();
  const times: number[] = [];
  for (const { team } of captains(core))
    for (const kind of Object.keys(HOURS) as Kind[])
      for (let ahead = 0; ahead <= 7; ahead++) {
        const at = dueOn(core, team.id, kind, today.add({ days: ahead }), zone);
        if (at === undefined || at <= now) continue;
        times.push(at * 1000);
        break;
      }
  const second = seconds(core, now);
  if (second) times.push(second * 1000);
  const moved = movedDue(core, now);
  if (moved) times.push(moved * 1000);
  return times.length ? [Math.min(...times)] : [];
}

const othersOf = (core: Core, row: Row, now: number) =>
  core.storage.sql
    .exec<Row>(
      "SELECT * FROM captain_lists WHERE team_id = ? AND person_id <> ? AND message_id IS NOT NULL AND made_at > ?",
      row.team_id,
      row.person_id,
      now - 7 * DAY,
    )
    .toArray();

/** What another Captain was sent about the same team, brought up to date at once. */
function redrawOthers(core: Core, row: Row, now: number) {
  for (const other of othersOf(core, row, now)) {
    const drawn = view(core, other, now);
    const discordId = discordOf(core, other.person_id);
    if (drawn && discordId && JSON.stringify(drawn.message) !== other.shown)
      send(core, other, discordId);
  }
}

const rowIn = (core: Core, noticeId: string) =>
  rowOf(core, noticeId.slice(captainDayPrefix.length));

/** A list of somebody who has handed over waits for the one who has the team: never nobody. */
function keptFor(core: Core, row: Row, noticeId: string) {
  const { sql } = core.storage;
  const now = Date.now();
  const seats = currentCa(core, row.team_id);
  const me = seats.find((seat) => seat.personId === row.person_id);
  if (!me) return;
  const to = standIn(sql, row.team_id, me, seats, Math.floor(now / 1000));
  if (to === me) return;
  const id = short(`${row.team_id}|${to.personId}|${row.kind}|${row.day}`);
  if (
    sql
      .exec(
        "SELECT 1 FROM captain_lists WHERE id = ? AND message_id IS NOT NULL",
        id,
      )
      .toArray()[0]
  )
    return "drop";
  const theirs = sql
    .exec<{ at: number }>(
      "SELECT next_attempt AS at FROM notices WHERE id = ?",
      `${captainDayPrefix}${id}`,
    )
    .toArray()[0];
  if (!theirs) return;
  sql.exec(
    "UPDATE notices SET next_attempt = ? WHERE id = ?",
    Math.max(theirs.at, now) + 60_000,
    noticeId,
  );
  return "wait";
}

export function captainDayReady(
  core: Core,
  noticeId: string,
): "send" | "drop" | "wait" {
  const row = rowIn(core, noticeId);
  const drawn = row && view(core, row, nowSeconds());
  if (!row || !drawn) return "drop";
  const kept =
    !row.message_id && !troubled(row.kind) && keptFor(core, row, noticeId);
  if (kept) return kept;
  const message = JSON.stringify(drawn.message);
  core.storage.sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    message,
    noticeId,
  );
  core.storage.sql.exec(
    "UPDATE captain_lists SET shown = ? WHERE id = ?",
    message,
    row.id,
  );
  return "send";
}

export function captainDaySent(
  core: Core,
  noticeId: string,
  sent?: { channelId: string; messageId: string },
) {
  if (!sent) return;
  core.storage.sql.exec(
    "UPDATE captain_lists SET channel_id = ?, message_id = ? WHERE id = ?",
    sent.channelId,
    sent.messageId,
    noticeId.slice(captainDayPrefix.length),
  );
}

export function captainDayEdit(core: Core, noticeId: string) {
  if (!noticeId.startsWith(captainDayPrefix)) return undefined;
  const row = rowIn(core, noticeId);
  return row?.channel_id && row.message_id
    ? { channelId: row.channel_id, messageId: row.message_id }
    : undefined;
}

const privately = (say: string) => ({
  type: 4,
  data: only(
    sentence({
      say,
      buttons: [press("opensharpen", webUrl("/"))],
    }),
  ),
});

/** What a line's own button does, by the same rules as anywhere else. False when nobody could be reached. */
function run(core: Core, me: Who, item: Item, now: number) {
  const { sql } = core.storage;
  const quiet = quietTimes(core);
  const gameId = item.game.id;
  if (item.action === "ask" && quiet)
    startAsk(
      sql,
      me,
      gameId,
      {
        kind: item.key.startsWith("goalie") ? "goalie" : "skater",
        mode: (item.people?.length ?? 0) > 1 ? "all" : "order",
        personIds: item.people ?? [],
        places: item.places,
      },
      now,
      quiet,
    );
  else if (item.action === "remind")
    return queueNudge(core, gameId, me.personId, item.people, now).queued;
  else if (item.action === "up")
    moveIn(sql, me, gameId, item.people?.[0] as string, now);
  else if (item.action === "give" && item.duty)
    setDuty(sql, me, gameId, item.duty, item.people?.[0] ?? null, now);
  return true;
}

/** The message as it stands after a press, with the other Captain's brought up to date. */
function afterPress(
  { core, i }: Parameters<TeamHandler>[0],
  row: Row,
  now: number,
) {
  const after = view(core, row, now);
  if (!after) return privately("This request is out of date");
  core.storage.sql.exec(
    "UPDATE captain_lists SET shown = ? WHERE id = ?",
    JSON.stringify(after.message),
    row.id,
  );
  redrawOthers(core, row, now);
  return { type: 7, data: redrawn(after.message, i.message) };
}

/** A press on a line. Who may is asked again every time, and a line that is settled says so. */
const line =
  (action: "ask" | "remind" | "give" | "stop" | "up"): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    const sql = core.storage.sql;
    // A line is `<list>-<line>`, a stop is `<ask>.<list>`: the two shapes a direct message's subject may have.
    const [rowId = "", ref = ""] =
      action === "stop"
        ? target.subject.split(".").reverse()
        : target.subject.split("-");
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const row = rowOf(core, rowId);
      const personId = personOf(sql, context.actor.id);
      if (!row || row.person_id !== personId || !stillCaptain(core, row))
        return privately("This request is out of date");
      const now = nowSeconds();
      const drawn = view(core, row, now);
      const item = drawn?.items.find((one) => mark(one) === ref);
      /** The list names something else by now: it is drawn again. */
      const settled = () => {
        const discordId = discordOf(core, row.person_id);
        if (row.message_id && discordId) send(core, row, discordId);
        return privately("That is already settled");
      };
      const gameId =
        item?.game.id ??
        sql
          .exec<{ game_id: string }>(
            "SELECT game_id FROM sub_asks WHERE id = ?",
            ref,
          )
          .toArray()[0]?.game_id;
      const found = gameId ? allowed(context, gameId) : undefined;
      if (!gameId || !found) return settled();
      if ("error" in found) return found.error;
      if (found.game.team_id !== row.team_id)
        return privately("This request is out of date");
      const me = {
        personId,
        rank: (team: string) => found.seat.who.rank(team),
      };
      try {
        if (action === "stop") stopAsk(sql, me, ref, now);
        else if (!item || item.action !== action) return settled();
        else if (!run(core, me, item, now))
          return privately("Nobody could be reminded");
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return privately(error.message);
      }
      return afterPress(context, row, now);
    });
  };

/** Every open line at once. Each is read again before its turn, so what somebody else settled stays as it is. */
const all: TeamHandler = (context) => {
  const { core, i, target } = context;
  const [rowId = ""] = target.subject.split("-");
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const row = rowOf(core, rowId);
    const personId = personOf(core.storage.sql, context.actor.id);
    if (!row || row.person_id !== personId || !stillCaptain(core, row))
      return privately("This request is out of date");
    const now = nowSeconds();
    let done = 0;
    for (const { key } of view(core, row, now)?.items.filter(pressed) ?? []) {
      const item = view(core, row, now)?.items.find((one) => one.key === key);
      const found = item && allowed(context, item.game.id);
      if (!item || !found || "error" in found) continue;
      if (found.game.team_id !== row.team_id) continue;
      const me = {
        personId,
        rank: (team: string) => found.seat.who.rank(team),
      };
      try {
        // A line that is refused leaves nothing half done and stays open.
        if (core.storage.transactionSync(() => run(core, me, item, now)))
          done++;
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
      }
    }
    if (done > 1)
      for (const other of othersOf(core, row, now))
        core.storage.kv.put(allBy(other.id), {
          by: first(core, personId),
          n: done,
        });
    return afterPress(context, row, now);
  });
};

const show: TeamHandler = (context) => {
  const { core, i, target } = context;
  const [rowId = ""] = target.subject.split("-");
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const row = rowOf(core, rowId);
    const personId = personOf(core.storage.sql, context.actor.id);
    if (!row || row.person_id !== personId || !stillCaptain(core, row))
      return privately("This request is out of date");
    core.storage.kv.delete(allBy(row.id));
    return afterPress(context, row, nowSeconds());
  });
};

// A question follows its game.
onGameMerged(
  "captain_lists",
  (sql, from, to) =>
    sql.exec(
      "UPDATE captain_lists SET game_id = ? WHERE game_id = ?",
      to,
      from,
    ),
  { tables: ["captain_lists"] },
);

export const DM_DAY_HANDLERS: Partial<Record<string, TeamHandler>> = {
  "list-ask": line("ask"),
  "list-remind": line("remind"),
  "list-give": line("give"),
  "list-up": line("up"),
  "list-stop": line("stop"),
  "list-all": all,
  "list-show": show,
};
