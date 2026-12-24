import {
  counted,
  FORFEIT_MARK,
  OUTCOME_WORDS,
  RESULT_SCORE_RANGE,
  UNOFFICIAL,
} from "../copy";
import { runModuleStep } from "../core/delivery";
import type { Core, PostKind } from "../core/module";
import { outcomeWord, resultWords } from "../core/results";
import { teamPostChannel, verifiedChannels } from "../core/slots";
import { escapeMarkdown, richMessage } from "../discord-layout";
import { jerseyEmoji, textEmoji } from "../emojis";
import { InputError } from "../errors";
import { nameOf, namesOf, numberOf, spellingsOf } from "../people/facts";
import type { AllowedMentions, Message, MessageRows } from "../protocol";
import { type CardGame, GAME_SQL, gameExtrasRows, gameName } from "./card";
import {
  applyGamedayOp,
  type GamedayCaller,
  GamedayRefusal,
  opGame,
  touchGame,
} from "./gameday";
import { type GameRow, onChanged } from "./games";
import { effectiveScope } from "./league/jobs";
import { sheetKeyOf } from "./league/sheet-key";
import { gameSeasonStarted, quietTimes } from "./posts";
import {
  type GoalAgainst,
  type GoalRow,
  goalsAgainst,
  teamGoals,
} from "./scoring";
import { gameStats } from "./stats";
import { gameStatsButton, myStatsButton } from "./stats-discord";
import { quietAdjust } from "./timing";

type Sql = Pick<SqlStorage, "exec">;
const GREEN = 0x28a07c;
const HOUR = 3600;
/** The result post waits for the first sheet attempt, never longer than this (8.3). */
export const RESULT_WAIT = 3 * HOUR;
/** Components V2 allow 4000 characters of text; the post keeps under this (8.5). */
const TEXT_CAP = 3700;
const KIND = "game-result";
const SEVEN_DAYS_MS = 7 * 86400_000;
/** A result post is planned only within a day of the game becoming final (8.3). */
const POST_WINDOW = 24 * HOUR;

export const resultPostId = (gameId: string) => `game:${gameId}:result`;

type ResultGame = CardGame & {
  goals_for: number | null;
  goals_against: number | null;
  decided_in: string | null;
  result: string | null;
  result_source: string | null;
  game_ref: string | null;
  updated_at: number;
  final_at: number | null;
};

const isFinal = (game: Pick<CardGame, "status">) =>
  game.status === "final" || game.status === "forfeit";

export const resultGame = (sql: Sql, gameId: string) =>
  sql.exec<ResultGame>(`${GAME_SQL} WHERE games.id = ?`, gameId).toArray()[0];

/** One goal line's people, as league player refs. */
type Goal = {
  ours: boolean;
  period: string;
  clock: string;
  scorer: string | null;
  assists: string[];
};
type Player = {
  personId: string | null;
  name: string;
  number: string;
  goalie: boolean;
  goals: number | null;
  assists: number | null;
  pim: number | null;
  saves: number | null;
  goalsAgainst: number | null;
  ours: boolean;
};
export type Sheet = { goals: Goal[]; players: Map<string, Player> };

/** The game's stored sheet (league or upload), or null while none is in. */
export function sheetOf(sql: Sql, game: ResultGame): Sheet | null {
  const [provider, leagueRef, gameRef] = sheetKeyOf(game);
  const ours = game.provider
    ? sql
        .exec<{ ref: string }>(
          "SELECT league_team_ref AS ref FROM team_league_links WHERE team_id = ? AND provider = ? AND league_ref = ? AND conflict IS NULL ORDER BY season_ref = ? DESC, confirmed_at DESC LIMIT 1",
          game.team_id,
          game.provider,
          game.league_ref,
          game.season_ref ?? "",
        )
        .toArray()[0]?.ref
    : game.team_id;
  const players = new Map<string, Player>();
  for (const row of sql
    .exec<{
      player_ref: string;
      linked_id: string | null;
      league_team_ref: string;
      sheet_name: string;
      sheet_number: string;
      goalie: number;
      goals: number | null;
      assists: number | null;
      pim: number | null;
      saves: number | null;
      goals_against: number | null;
    }>(
      `SELECT s.*, COALESCE(l.person_id, s.person_id) AS linked_id
       FROM game_player_stats s
       LEFT JOIN player_league_links l ON l.provider = s.provider AND l.league_ref = s.league_ref
         AND l.player_ref = s.player_ref AND l.conflict IS NULL
       WHERE s.provider = ? AND s.league_ref = ? AND s.game_ref = ? ORDER BY s.player_ref`,
      provider,
      leagueRef,
      gameRef,
    )
    .toArray())
    players.set(row.player_ref, {
      personId: row.linked_id,
      name: row.sheet_name,
      number: row.sheet_number,
      goalie: row.goalie === 1,
      goals: row.goals,
      assists: row.assists,
      pim: row.pim,
      saves: row.saves,
      goalsAgainst: row.goals_against,
      ours: row.league_team_ref === ours,
    });
  const known = spellingsOf(
    sql,
    [...players.values()].flatMap((player) => player.personId ?? []),
  );
  for (const player of players.values())
    player.name = known.get(player.personId ?? "")?.[0] ?? player.name;
  const goals = sql
    .exec<{
      league_team_ref: string;
      period: string;
      clock: string;
      scorer_ref: string | null;
      assist1_ref: string | null;
      assist2_ref: string | null;
    }>(
      "SELECT league_team_ref, period, clock, scorer_ref, assist1_ref, assist2_ref FROM game_goals WHERE provider = ? AND league_ref = ? AND game_ref = ? ORDER BY seq",
      provider,
      leagueRef,
      gameRef,
    )
    .toArray()
    .map((row) => ({
      ours: row.league_team_ref === ours,
      period: row.period,
      clock: row.clock,
      scorer: row.scorer_ref,
      assists: [row.assist1_ref, row.assist2_ref].filter(
        (ref): ref is string => ref !== null,
      ),
    }));
  return players.size || goals.length ? { goals, players } : null;
}

/** Who a league player is in Discord: a mention when linked to a person with an account still in the server, else the jersey and name. */
function namer(sql: Sql, game: ResultGame, sheet: Sheet | null) {
  const used = new Set<string>();
  const linked = new Map(
    sql
      .exec<{ player_ref: string; discord_id: string }>(
        "SELECT l.player_ref, p.discord_id FROM player_league_links l JOIN profiles p ON p.person_id = l.person_id WHERE l.provider = ? AND l.league_ref = ? AND l.conflict IS NULL AND p.discord_id NOT IN (SELECT id FROM members WHERE left_at IS NOT NULL)",
        game.provider ?? "",
        game.league_ref ?? "",
      )
      .toArray()
      .map((row) => [row.player_ref, row.discord_id]),
  );
  return {
    used,
    /** `mention` false names the player without notifying (the shared card). */
    who(ref: string | null, mention = true) {
      if (!ref) return "Unknown";
      const player = sheet?.players.get(ref);
      const id = linked.get(ref);
      if (id && mention) {
        used.add(id);
        return `<@${id}>`;
      }
      // A sheet name never renders as a mention.
      const name = escapeMarkdown(
        player?.name ?? ref.replace(/^name:/, "") ?? "Player",
      ).replace(/<@/g, "<\u200b@");
      return player?.number ? `${jerseyEmoji(player.number)} ${name}` : name;
    },
  };
}

const PERIOD_WORD: Record<string, string> = {
  "1": "1st period",
  "2": "2nd period",
  "3": "3rd period",
  OT: "Overtime",
};

type Scored = Pick<
  ResultGame,
  | "goals_for"
  | "goals_against"
  | "decided_in"
  | "status"
  | "result"
  | "result_source"
>;

/** Whether a score is a Captain's or Alternate's, not yet the league's: the one rule for Discord and the web. */
export const isUnofficial = (game: Pick<ResultGame, "result_source">) =>
  game.result_source === "ca";

/** The score in words, "Won 4–2 OT", or null while there is none: shared by Discord and the web. */
export function scoreWords(
  game: Scored,
  bold = false,
): { text: string; outcome: string; unofficial: boolean } | null {
  const { goals_for: gf, goals_against: ga } = game;
  if (gf === null || ga === null) return null;
  const word = outcomeWord(gf, ga, game.result);
  const words = resultWords(gf, ga, {
    status: game.status,
    result: game.result,
    decidedIn: game.decided_in,
  });
  const forfeit = game.status === "forfeit";
  return {
    text: bold ? words.replace(/\d+–\d+/, "**$&**") : words,
    // What the digits do not say: Won, Lost or Tied, and a forfeit.
    outcome: forfeit ? `${word}, ${FORFEIT_MARK}` : word,
    unofficial: isUnofficial(game),
  };
}

/** The outcome's emoji, then the score in words (8.5). */
export function scoreLine(game: ResultGame): string {
  const { goals_for: gf, goals_against: ga } = game;
  const words = scoreWords(game, true);
  if (gf === null || ga === null || !words)
    return `${textEmoji("game_final")} Final`;
  const forfeit = game.status === "forfeit";
  const word = outcomeWord(gf, ga, game.result);
  const win = word === OUTCOME_WORDS.won;
  const tie = word === OUTCOME_WORDS.tied;
  const emoji = forfeit
    ? "game_forfeit"
    : tie
      ? "result_tie"
      : game.decided_in && game.decided_in !== "REG"
        ? win
          ? "result_otw"
          : "result_otl"
        : win
          ? "result_win"
          : "result_loss";
  return `${textEmoji(emoji)} ${words.text}${words.unofficial ? ` · ${UNOFFICIAL}` : ""}`;
}

/** The score line of a finished game, or null while it has no result (the After tab). */
export function resultLineOf(sql: Sql, gameId: string): string | null {
  const game = resultGame(sql, gameId);
  return game && isFinal(game) ? scoreLine(game) : null;
}

const mvpOf = (sql: Sql, gameId: string) =>
  sql
    .exec<{ person_id: string | null }>(
      "SELECT person_id FROM game_awards WHERE game_id = ? AND award = 'mvp'",
      gameId,
    )
    .toArray()[0]?.person_id ?? null;

/** A person by their Discord mention when they have an account still in the server, else jersey and name. */
function person(sql: Sql, personId: string, teamId: string, mention: boolean) {
  const row = sql
    .exec<{ discord_id: string | null }>(
      "SELECT (SELECT discord_id FROM profiles WHERE person_id = people.id AND discord_id NOT IN (SELECT id FROM members WHERE left_at IS NOT NULL) LIMIT 1) AS discord_id FROM people WHERE people.id = ?",
      personId,
    )
    .toArray()[0];
  if (!row) return { text: "Player", id: null };
  if (row.discord_id && mention)
    return { text: `<@${row.discord_id}>`, id: row.discord_id };
  const name = escapeMarkdown(nameOf(sql, personId));
  const number = numberOf(sql, personId, teamId);
  return {
    text: number ? `${jerseyEmoji(number)} ${name}` : name,
    id: null,
  };
}

/** The game id when the game has sheet lines for Game stats to show, else undefined: no button for a box score that is not there. */
const withSheet = (sql: Sql, gameId: string) => {
  const sheet = gameStats(sql, gameId);
  return sheet.goalies.length + sheet.skaters.length ? gameId : undefined;
};

/** The one row under a finished game's card and result post: My stats and My games open the reader's own, privately. */
export function finishedRow(gameId?: string): MessageRows {
  return [
    {
      type: 1,
      components: [
        ...(gameId ? [gameStatsButton(gameId)] : []),
        myStatsButton(),
        { type: 2, style: 2, label: "My games", custom_id: "tm:me:-:my-games" },
      ],
    },
  ];
}

const countGoals = (goals: Goal[], period: string, ours: boolean) =>
  goals.filter((g) => g.period === period && g.ours === ours).length;

/** The goal lines of our team under period headers, in three steps by length (8.5). */
function goalLines(
  game: ResultGame,
  sheet: Sheet,
  who: (ref: string | null) => string,
): { lines: string[]; more: number } {
  const team = escapeMarkdown(game.team_name);
  const them = escapeMarkdown(game.opponent || "Opponent");
  const mine = sheet.goals.filter((g) => g.ours);
  const periods = [...new Set(sheet.goals.map((g) => g.period))].sort();
  const line = (g: Goal, withAssists: boolean) => {
    const assists =
      withAssists && g.assists.length
        ? ` · ${textEmoji("stat_assist")} ${g.assists.length > 1 ? "Assists" : "Assist"} ${g.assists.map((ref) => who(ref)).join(" ")}`
        : "";
    return `${textEmoji("stat_goal")} Goal ${g.clock ? `${g.clock} ` : ""}${who(g.scorer)}${assists}`;
  };
  const build = (withAssists: boolean, limit = Infinity) => {
    const out: string[] = [];
    let size = 0;
    let shown = 0;
    for (const period of periods) {
      const goals = mine.filter((g) => g.period === period);
      const header =
        period === ""
          ? ""
          : `**${PERIOD_WORD[period] ?? period}** · ${team} ${countGoals(sheet.goals, period, true)}, ${them} ${countGoals(sheet.goals, period, false)}`;
      const body = goals.map((g) => line(g, withAssists));
      for (const [i, text] of [header, ...body].entries()) {
        if (!text) continue;
        if (size + text.length > limit) return { out, shown };
        out.push(text);
        size += text.length + 1;
        if (i > 0) shown++;
      }
    }
    return { out, shown };
  };
  for (const withAssists of [true, false]) {
    const all = build(withAssists);
    if (all.out.join("\n").length <= TEXT_CAP)
      return { lines: all.out, more: 0 };
  }
  const cut = build(false, TEXT_CAP - 200);
  return { lines: cut.out, more: mine.length - cut.shown };
}

/** The shutout line: our only goalie with no goals against. */
function shutout(
  sheet: Sheet,
  who: (ref: string | null) => string,
): string | null {
  const goalies = [...sheet.players].filter(([, p]) => p.ours && p.goalie);
  const clean = goalies.filter(([, p]) => p.goalsAgainst === 0);
  if (goalies.length !== 1 || clean.length !== 1) return null;
  const [ref, goalie] = clean[0] as [string, Player];
  return `${textEmoji("stat_shutout")} Shutout · ${who(ref)}${goalie.saves ? `, ${goalie.saves} saves` : ""}`;
}

/** The result post (8.5) and the user ids it may notify. */
export function resultMessage(
  core: Core,
  gameId: string,
): { message: Message; users: string[] } | null {
  const sql = core.storage.sql;
  const game = resultGame(sql, gameId);
  if (!game || !isFinal(game)) return null;
  const sheet = sheetOf(sql, game);
  const names = namer(sql, game, sheet);
  const mvp = mvpOf(sql, game.id);
  const head = [
    scoreLine(game),
    ...(mvp
      ? [
          `${textEmoji("mvp")} MVP ${mention(person(sql, mvp, game.team_id, true), names.used)}`,
        ]
      : []),
  ].join(" · ");
  const lines = [head];
  if (sheet) {
    const goals = goalLines(game, sheet, (ref) => names.who(ref));
    lines.push(...goals.lines);
    if (goals.more)
      lines.push(
        `${textEmoji("stat_goal")} ${counted(goals.more, "more goal")}`,
      );
    const clean = shutout(sheet, (ref) => names.who(ref));
    if (clean) lines.push(clean);
  }
  const message = richMessage(
    gameName(game),
    lines,
    finishedRow(withSheet(sql, game.id)),
    [],
    GREEN,
  );
  // Only the people the final text names: a cut ladder step leaves none behind.
  const content = JSON.stringify(message);
  return {
    message,
    users: [...names.used].filter((id) => content.includes(`<@${id}>`)),
  };
}

const mention = (
  who: { text: string; id: string | null },
  used: Set<string>,
) => {
  if (who.id) used.add(who.id);
  return who.text;
};

/** The finished game's card (D25): the score, the MVP and the team's penalty minutes from the sheet. */
export function finalCard(core: Core, game: CardGame): Message | null {
  const sql = core.storage.sql;
  const full = resultGame(sql, game.id);
  if (!full || !isFinal(full)) return null;
  const sheet = sheetOf(sql, full);
  const mvp = mvpOf(sql, full.id);
  const head = [
    scoreLine(full),
    ...(mvp
      ? [
          `${textEmoji("mvp")} MVP ${person(sql, mvp, full.team_id, false).text}`,
        ]
      : []),
  ].join(" · ");
  const mine = sheet ? [...sheet.players.values()].filter((p) => p.ours) : [];
  const penalties = mine.reduce((sum, p) => sum + (p.pim ?? 0), 0);
  const tail = [
    mine.some((p) => p.pim !== null)
      ? `${textEmoji("stat_penalty")} Penalties ${penalties} min`
      : "",
    mine.length ? `${textEmoji("roll_here")} Played ${mine.length}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return richMessage(
    gameName(full),
    [head, ...(tail ? [tail] : [])],
    [...finishedRow(withSheet(sql, full.id)), ...gameExtrasRows(core, full.id)],
    [],
    GREEN,
  );
}

/** The MVP, by id and name, for each of these games that has one. */
export function mvpNames(sql: Sql, gameIds: readonly string[]) {
  if (gameIds.length === 0)
    return new Map<string, { personId: string; name: string }>();
  // One statement names everyone who typed a name or has a Discord one.
  const awards = sql
    .exec<{ game_id: string; person_id: string; name: string | null }>(
      `SELECT a.game_id, a.person_id, COALESCE(NULLIF(trim(p.name), ''),
         (SELECT NULLIF(trim(m.name), '') FROM profiles pr JOIN members m ON m.id = pr.discord_id
          WHERE pr.person_id = p.id AND trim(m.name) != '' LIMIT 1)) AS name
       FROM game_awards a JOIN people p ON p.id = a.person_id
       WHERE a.award = 'mvp' AND a.game_id IN (SELECT value FROM json_each(?)) ORDER BY a.rowid DESC`,
      JSON.stringify(gameIds),
    )
    .toArray();
  const unnamed = awards.flatMap((row) => (row.name ? [] : [row.person_id]));
  const called = unnamed.length ? namesOf(sql, unnamed) : undefined;
  return new Map(
    awards.flatMap((row) => {
      const name = row.name ?? called?.get(row.person_id);
      return name
        ? [[row.game_id, { personId: row.person_id, name }] as const]
        : [];
    }),
  );
}

/** What the Game page's Result panel lists beside the score: the MVP and our goals, in plain words (no mentions). */
export function resultSummary(sql: Sql, gameId: string, viewer?: string) {
  const game = resultGame(sql, gameId);
  if (!game)
    return {
      mvp: null,
      goals: [] as string[],
      goalRows: [] as GoalRow[],
      against: [] as GoalAgainst[],
      score: null as ReturnType<typeof scoreWords>,
    };
  const mvp = mvpOf(sql, gameId);
  const sheet = isFinal(game) ? sheetOf(sql, game) : null;
  const goalRows = teamGoals(sheet, viewer);
  return {
    score: scoreWords(game),
    mvp: mvp ? (namesOf(sql, [mvp]).get(mvp) ?? null) : null,
    goalRows,
    against: goalsAgainst(sheet),
    goals: goalRows.map((goal) => {
      const period = goal.overtime ? "OT" : (goal.period ?? "");
      return [
        PERIOD_WORD[period],
        goal.time,
        goal.scorer,
        goal.assists.length ? `(${goal.assists.join(", ")})` : "",
      ]
        .filter(Boolean)
        .join(" ");
    }),
  };
}

/** The post kind: one message per game, edited in place by every sheet, MVP or correction. */
export const gameResult: PostKind = {
  ring: "team.word",
  render(core, post) {
    return resultMessage(core, post.id.split(":")[1] ?? "")?.message ?? null;
  },
  phase: () => "final",
  edges: () => [],
  mentions(core, post): AllowedMentions {
    const users = resultMessage(core, post.id.split(":")[1] ?? "")?.users ?? [];
    return { parse: [], users };
  },
};

/** Whether the game's first round of sheet reads has ended, or sheets are not fetched at all (8.3). */
function sheetAttemptEnded(core: Core, game: ResultGame): boolean {
  if (effectiveScope(core, core.league?.fetch ?? "full") !== "full")
    return true;
  if (!game.provider || !game.game_ref) return true;
  const jobs = core.storage.sql
    .exec<{ state: string; attempts: number }>(
      "SELECT state, attempts FROM league_jobs WHERE substr(id, 1, length(?1)) = ?1",
      `game-sheet:${game.id}:h`,
    )
    .toArray();
  return jobs.length === 0
    ? // No job planned: not a linked game, or the team is not linked.
      !core.storage.sql
        .exec(
          "SELECT 1 FROM team_league_links WHERE team_id = ? AND conflict IS NULL LIMIT 1",
          game.team_id,
        )
        .toArray().length
    : // A failed first attempt has ended too; its retries do not hold the post (8.3).
      jobs.every(
        (job) =>
          ["done", "skipped", "failed"].includes(job.state) || job.attempts > 0,
      );
}

/**
 * Plans the result post of every final game with a confirmed channel and keeps its publish time (8.3): at most
 * 3 h after the game became final, at once once the first sheet attempt ended, deferred to the quiet end.
 */
export function planResultPosts(core: Core, now: number): number {
  const sql = core.storage.sql;
  const time = quietTimes(core);
  if (!time) return 0;
  const quiet = (at: number) =>
    quietAdjust(
      at,
      undefined,
      time.timeZone,
      time.team.quietStart,
      time.team.quietEnd,
    );
  const verified = verifiedChannels(core.storage);
  let planned = 0;
  const games = sql
    .exec<{
      id: string;
      team_id: string;
      final_at: number;
      message_id: string | null;
      channel_id: string | null;
      publish_at: number | null;
    }>(
      `SELECT g.id, g.team_id, g.final_at, p.message_id, p.channel_id, p.publish_at
     FROM games g JOIN teams t ON t.id = g.team_id LEFT JOIN posts p ON p.id = 'game:' || g.id || ':result'
     WHERE g.status IN ('final', 'forfeit') AND g.archived_at IS NULL AND t.archived_at IS NULL
       AND ((g.final_at > ? AND p.message_id IS NULL)
         OR (p.message_id IS NOT NULL AND p.active = 0 AND p.last_error IS NULL))`,
      now - POST_WINDOW,
    )
    .toArray();
  for (const row of games) {
    if (!gameSeasonStarted(sql, row.id)) continue;
    // A retired result Discord already has stays in its original channel, even after the first-post window.
    if (row.message_id !== null) {
      if (row.channel_id && verified.has(row.channel_id))
        sql.exec(
          "UPDATE posts SET active = 1, revision = revision + 1 WHERE id = ?",
          resultPostId(row.id),
        );
      continue;
    }
    const channel = teamPostChannel(core, row.team_id)?.channelId;
    if (!channel) continue;
    const game = resultGame(sql, row.id);
    if (!game) continue;
    // The wait for the first sheet attempt counts from when the game became final, not from this tick.
    const at = quiet(
      sheetAttemptEnded(core, game)
        ? now
        : Math.max(now, row.final_at + RESULT_WAIT),
    );
    if (row.publish_at === null) {
      sql.exec(
        "INSERT OR IGNORE INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject) VALUES (?, ?, ?, ?, ?, 0, 'team', ?)",
        resultPostId(row.id),
        KIND,
        channel,
        now * 1000 + SEVEN_DAYS_MS,
        at * 1000,
        row.id,
      );
      planned++;
    } else if (row.publish_at > at * 1000) {
      // The first sheet attempt ended before the 3 h deadline: publish now.
      sql.exec(
        "UPDATE posts SET publish_at = ? WHERE id = ? AND message_id IS NULL",
        at * 1000,
        resultPostId(row.id),
      );
    }
    // A team that had nowhere to post and has one again gets its stopped result post back.
    sql.exec(
      "UPDATE posts SET active = 1, channel_id = ?, revision = revision + 1 WHERE id = ? AND active = 0 AND message_id IS NULL AND last_error IS NULL",
      channel,
      resultPostId(row.id),
    );
  }
  return planned;
}

/** The tick step: plans the post after the league jobs ran. */
export const resultStep = (core: Core) =>
  runModuleStep(core.storage, "team", "tick:results", async () => {
    planResultPosts(core, Math.floor(Date.now() / 1000));
  });

export type ResultInput = {
  gameId: string;
  goalsFor: unknown;
  goalsAgainst: unknown;
  decidedIn?: unknown;
};

const SCORE = /^\d{1,2}$/;

/**
 * Enter Result: a Captain or Alternate of the game's team, or a manager acting for it on the dashboard, saves the score as Unofficial.
 * The league's own result is never replaced by hand; the same score again writes nothing.
 */
export function enterResult(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  input: ResultInput,
) {
  const game = (() => {
    try {
      return opGame(sql, caller, now, input.gameId);
    } catch (error) {
      if (error instanceof GamedayRefusal) throw new InputError(error.message);
      throw error;
    }
  })();
  if (game.starts_at > now) throw new InputError("The game hasn't started.");
  const [goalsFor, goalsAgainst] = [input.goalsFor, input.goalsAgainst].map(
    (value) => (SCORE.test(String(value).trim()) ? Number(value) : NaN),
  ) as [number, number];
  if (Number.isNaN(goalsFor))
    throw new InputError(RESULT_SCORE_RANGE, "goalsFor");
  if (Number.isNaN(goalsAgainst))
    throw new InputError(RESULT_SCORE_RANGE, "goalsAgainst");
  const decided =
    goalsFor === goalsAgainst
      ? "REG"
      : String(input.decidedIn ?? "REG").toUpperCase();
  if (!["REG", "OT", "SO"].includes(decided))
    throw new InputError("Pick how it ended.", "decidedIn");
  const before = sql
    .exec<{
      status: string;
      result_source: string | null;
      goals_for: number | null;
      goals_against: number | null;
      decided_in: string | null;
    }>(
      "SELECT status, result_source, goals_for, goals_against, decided_in FROM games WHERE id = ?",
      game.id,
    )
    .one();
  if (before.result_source === "league")
    throw new InputError("The league's result is in.");
  if (
    before.status === "final" &&
    before.goals_for === goalsFor &&
    before.goals_against === goalsAgainst &&
    before.decided_in === decided
  )
    return { changed: false };
  const result =
    goalsFor > goalsAgainst
      ? "W"
      : goalsFor === goalsAgainst
        ? "T"
        : decided === "OT"
          ? "OTL"
          : decided === "SO"
            ? "SOL"
            : "L";
  const old = sql
    .exec<GameRow>("SELECT * FROM games WHERE id = ?", game.id)
    .one();
  sql.exec(
    "UPDATE games SET status = 'final', goals_for = ?, goals_against = ?, decided_in = ?, result = ?, result_source = 'ca', result_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?",
    goalsFor,
    goalsAgainst,
    decided,
    result,
    caller.discordId,
    now,
    game.id,
  );
  sql.exec(
    "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) VALUES (?, ?, 'person', 'result', ?, ?, ?)",
    game.id,
    now,
    before.goals_for === null
      ? null
      : `${before.goals_for}-${before.goals_against}`,
    `${goalsFor}-${goalsAgainst}`,
    caller.discordId,
  );
  // A league result held against the old score now compares with the one just entered.
  const held = sql.exec(
    "UPDATE league_review SET detail = json_set(detail, '$.yours', json(?)), updated_at = ? WHERE kind = 'result' AND subject = ? AND decision IS NULL",
    JSON.stringify({
      for: goalsFor,
      against: goalsAgainst,
      decidedIn: decided,
      result,
    }),
    now,
    `game:${game.id}`,
  ).rowsWritten;
  if (held) touchGame(sql, game.id);
  onChanged(sql, game.id, old, now);
  return { changed: true };
}

/** Whether this caller may enter the score now: a Captain, an Alternate or a manager acting for the team, the game started and open, no league result. */
export function mayEnterResult(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  gameId: string,
): boolean {
  try {
    const game = opGame(sql, caller, now, gameId);
    if (game.starts_at > now) return false;
  } catch (error) {
    if (error instanceof GamedayRefusal) return false;
    throw error;
  }
  return (
    sql
      .exec<{ result_source: string | null }>(
        "SELECT result_source FROM games WHERE id = ?",
        gameId,
      )
      .toArray()[0]?.result_source !== "league"
  );
}

/** The MVP is the gameday op itself, so Discord and the app share one state, one check and one compare-and-set. */
export const setMvp = (
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  gameId: string,
  personId: string | null,
  expectedVersion: number | null,
) =>
  applyGamedayOp(sql, caller, now, {
    action: "mvp-set",
    gameId,
    personId,
    expectedVersion,
  });
