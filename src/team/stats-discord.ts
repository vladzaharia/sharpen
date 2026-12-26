import { ButtonBuilder, StringSelectMenuBuilder } from "@discordjs/builders";
import {
  ALL_DRILLS,
  counted,
  LEADERS,
  LEADERS_EMPTY,
  LEADERS_SHOWN,
  MY_STATS,
  PLAYER_STATS,
} from "../copy";
import { dayLabel, monthDay } from "../core/game-clock";
import {
  type Buttons,
  type Fact,
  fact,
  names,
  only,
  pick,
  press,
  row,
  sentence,
  sheet as sheetMessage,
  text,
  view,
} from "../discord/parts";
import { says } from "../discord/refusals";
import {
  answerTo,
  clock,
  idOf,
  subjectOf,
  under,
  weekday,
} from "../discord/views/private";
import { escapeMarkdown, playerGameLink } from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import { componentEmoji, textEmoji } from "../emojis";
import { namesOf, numberOf } from "../people/facts";
import { besides, pictured } from "../pictures/attach";
import { teamClub } from "../pictures/club";
import { mvpPicture, nightPicture } from "../pictures/team";
import type { Message, MessageRows } from "../protocol";
import { DEFAULT_TIMEZONE } from "../zones";
import { mvpRow } from "./captain/score";
import {
  type CardGame,
  GAME_SQL,
  gameName,
  myGamesRow,
  people,
  rankRoles,
  versus,
} from "./card";
import { keyOf } from "./coaching/discord-controls";
import { discordFilmFacts } from "./coaching/discord-review";
import type { TeamContext } from "./discord";
import { dmRows } from "./dm";
import { playerFilm } from "./film";
import { filmPlan } from "./film-plan";
import { gameWho } from "./games";
import { joinUnder } from "./join-discord";
import { leagueOnly } from "./night-goals";
import { personOf } from "./positions";
import { settingsOf } from "./posts";
import { effectiveRank } from "./ranks";
import { reliability } from "./reliability";
import { resultGame, type Sheet, storedSheet } from "./result";
import { lineupSettings } from "./smartmatch/method";
import {
  currentSeason,
  goalAssists,
  leaders,
  myStats,
  type PlayedGame,
  playedGames,
  playerStats,
  type StatLine,
  savePct,
} from "./stats";
import { headline } from "./ticket/final";

const statsButton = (label: string, customId: string) =>
  new ButtonBuilder()
    .setStyle(2)
    .setLabel(label)
    .setCustomId(customId)
    .toJSON();
export const myStatsButton = () => {
  const button = statsButton(MY_STATS, "tm:me:-:stats");
  const emoji = componentEmoji("stats");
  return { ...button, ...(emoji && { emoji }) };
};
export const leadersButton = () => statsButton(LEADERS, "tm:me:-:leaders");
/** Another player's stats from their profile, private to whoever presses it. */
export const playerStatsButton = (personId: string) =>
  statsButton(PLAYER_STATS, `tm:me:${personId}:stats`);

const SELECT_MAX = 25;

/** The facts of a stat line, each a word with its emoji; penalty minutes only when the caller was allowed them. */
function lineFacts(line: Omit<StatLine, "pim"> & { pim?: number }): string[] {
  if (!line.games) return ["No games played yet"];
  const facts = [
    `${counted(line.games, "game")} played`,
    [
      `${textEmoji("stat_goal")} ${counted(line.goals, "goal")}`,
      `${textEmoji("stat_assist")} ${counted(line.assists, "assist")}`,
      counted(line.points, "point"),
    ].join(" · "),
  ];
  if (line.pim !== undefined)
    facts.push(
      `${textEmoji("stat_penalty")} ${counted(line.pim, "penalty minute")}`,
    );
  if (line.goalieGames)
    facts.push(
      [
        `${textEmoji("stat_save")} ${counted(line.saves, "save")}`,
        line.savePct,
        line.shutouts
          ? `${textEmoji("stat_shutout")} ${counted(line.shutouts, "shutout")}`
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
    );
  return facts;
}

const refuse = (title: string, context?: TeamContext) =>
  privateReply(title, context?.dm ? dmRows() : [myGamesRow()]);

/** Their own stats without a team: asking to join stands here. */
const noTeam = (context: TeamContext) => {
  const { say = "Not on a team", button } = joinUnder(context);
  return privateReply(say, [
    ...(button ? [{ type: 1 as const, components: [button] }] : []),
    ...(context.dm ? dmRows() : [myGamesRow()]),
  ]);
};

/** Whether the person is on any team: the guard on another player's stats. */
const onATeam = (context: TeamContext, personId: string) => {
  const sql = context.core.storage.sql;
  const roles = rankRoles(context.core);
  return sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray()
    .some(
      (team) =>
        effectiveRank(sql, roles, personId, team.id, context.actor.roles) !==
        null,
    );
};

const zoneOf = ({ core }: TeamContext) =>
  settingsOf(core)?.timeZone ?? DEFAULT_TIMEZONE;
const shortDate = (timeZone: string, at: number) =>
  monthDay(at, Date.now() / 1000, timeZone);
const ORDINALS = ["first", "second", "third", "fourth", "fifth"];
const place = (at: number) => ORDINALS[at] ?? `number ${at + 1}`;
const show = (context: TeamContext, message: Message) =>
  answerTo(context, message);

/** The teams he is on, by name. */
const teamsOf = ({ core, actor }: TeamContext, viewer: string) => {
  const sql = core.storage.sql;
  const roles = rankRoles(core);
  return sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams WHERE archived_at IS NULL ORDER BY name, id",
    )
    .toArray()
    .filter(
      (t) => effectiveRank(sql, roles, viewer, t.id, actor.roles) !== null,
    );
};

const nextGame = (sql: SqlStorage, teams: readonly { id: string }[]) =>
  sql
    .exec<CardGame>(
      `${GAME_SQL} WHERE games.team_id IN (SELECT value FROM json_each(?)) AND games.status = 'scheduled' AND games.starts_at > ? ORDER BY games.starts_at, games.id LIMIT 1`,
      JSON.stringify(teams.map((t) => t.id)),
      Math.floor(Date.now() / 1000),
    )
    .toArray()[0];

const hasTraining = (context: TeamContext, viewer: string) =>
  !context.dm && trainingTeams(context, viewer).length > 0;

/** Before the sheet has a line of his: when it starts, and the answer if it is still owed. */
function noStats(context: TeamContext, viewer: string): Message {
  const sql = context.core.storage.sql;
  const game = nextGame(sql, teamsOf(context, viewer));
  const ways = under(context, "everything");
  // Training is built on the server's own controls.
  const training = hasTraining(context, viewer)
    ? [row([press("training", idOf(context, "film"))])]
    : [];
  if (!game)
    return view({ body: [text("### No stats yet"), ...training], ways });
  const answered = sql
    .exec(
      "SELECT 1 FROM availability WHERE game_id = ? AND person_id = ?",
      game.id,
      viewer,
    )
    .toArray().length;
  const when = `${weekday(game)} ${clock(game)}`;
  if (answered)
    return view({
      body: [
        text(`### Your season starts ${when}`),
        text(
          fact(
            "rink",
            "",
            [
              escapeMarkdown(versus(game)),
              game.rink && escapeMarkdown(game.rink),
            ]
              .filter(Boolean)
              .join(", "),
          ),
        ),
        ...training,
      ],
      ways,
    });
  return view({
    body: [
      text(`### No stats yet. ${weekday(game)} is your first game`),
      text(
        [
          fact("stat_goal", "Counted", "goals, assists, penalties and saves"),
          fact("game_final", "From", "the league's sheet, the morning after"),
        ].join("\n"),
      ),
      row([
        press("in", idOf(context, "in", game.id), {
          label: `I'm in for ${weekday(game)}`,
          look: "yes",
        }),
      ]),
      ...training,
    ],
    ways,
  });
}

/** The season's picture: his sweater on his club's colour and a mark for every game. */
export function seasonPicture(
  context: TeamContext,
  viewer: string,
  games: PlayedGame[],
  figure: { big: string; word: string },
  term: string,
) {
  const sql = context.core.storage.sql;
  // The club he played this season's last game for, which may not be the first by name.
  const team = games.at(-1)?.teamId;
  const us = team && teamClub(context.core, team);
  if (!us) return;
  const who = people(sql).get(viewer);
  const number = numberOf(sql, viewer, team);
  // A goalie's marks are the goals against each night, never points; with no figure for them there are none.
  const inGoal = games.filter((g) => g.goalie);
  const marks =
    inGoal.length * 2 <= games.length
      ? games.map((g) => g.points)
      : inGoal.some((g) => g.saves || g.goalsAgainst)
        ? inGoal.map((g) => g.goalsAgainst)
        : [];
  const data = {
    us,
    who: who?.name ?? "",
    number: number ?? "",
    kit: "dark" as const,
    ...figure,
    games: marks,
    played: games.length,
    toCome: sql
      .exec<{ n: number }>(
        `SELECT COUNT(*) AS n FROM games WHERE team_id = ? AND status IN ('scheduled', 'postponed')
           AND archived_at IS NULL AND starts_at > ?
           AND COALESCE(provider || ':' || league_ref || ':' || season_ref, '') = ?`,
        team,
        Math.floor(Date.now() / 1000),
        games.at(-1)?.seasonId ?? "",
      )
      .one().n,
    season: term,
  };
  const alt = `${data.who}${data.number ? `, number ${data.number}` : ""}: ${figure.big} ${figure.word} in ${counted(games.length, "game")}, ${term}.`;
  return { face: "season" as const, alt, data };
}

/** His own season, or one he picked: the figure, what stands out, and the way to the leaders. */
function mySeason(
  context: TeamContext,
  viewer: string,
  picked?: string,
): Message {
  const sql = context.core.storage.sql;
  const all = playedGames(leagueOnly(sql), viewer);
  if (!all.length) return noStats(context, viewer);
  const named = sql
    .exec<{ id: string; name: string }>(
      "SELECT provider || ':' || league_ref || ':' || season_ref AS id, name FROM league_seasons",
    )
    .toArray();
  const label = (id: string) =>
    named.find((s) => s.id === id)?.name || "This season";
  // Newest first.
  const seasons = [...new Set(all.map((g) => g.seasonId).reverse())];
  // Games entered by hand have no season id, and a list takes no empty value.
  const listValue = (id: string) => id || "own";
  const term =
    picked === "all"
      ? picked
      : (seasons.find((id) => listValue(id) === picked) ??
        (seasons[0] as string));
  const games = term === "all" ? all : all.filter((g) => g.seasonId === term);
  const sum = (of: (g: PlayedGame) => number) =>
    games.reduce((total, g) => total + of(g), 0);
  const inGoal = games.filter((g) => g.goalie);
  const goalie = inGoal.length * 2 > games.length;
  const saves = sum((g) => (g.goalie ? g.saves : 0));
  const pct = savePct(
    saves,
    sum((g) => (g.goalie ? g.shotsAgainst : 0)),
  );
  const points = sum((g) => g.points);
  const termName = term === "all" ? "All seasons" : label(term);
  const figure =
    goalie && pct
      ? { big: pct, word: "saved" }
      : { big: String(points), word: points === 1 ? "point" : "points" };
  const facts: string[] = [];
  let head: string;
  if (goalie) {
    const shutouts = inGoal.filter((g) => g.goalsAgainst === 0 && g.saves);
    const tally = inGoal.every((g) => g.won !== undefined)
      ? `${counted(inGoal.filter((g) => g.won).length, "win")} in ${counted(games.length, "game")}`
      : `${counted(games.length, "game")} in goal`;
    head = `${tally}, ${counted(shutouts.length, "shutout")}`;
    const best = [...inGoal].sort((a, b) => b.saves - a.saves)[0];
    if (best?.saves)
      facts.push(
        fact(
          "stat_save",
          "Best night",
          `${best.saves} of ${best.shotsAgainst} vs ${escapeMarkdown(best.opponent)}, ${shortDate(zoneOf(context), best.startsAt)}`,
        ),
      );
    const last = shutouts.at(-1);
    if (last)
      facts.push(
        fact(
          "stat_shutout",
          "Shutout",
          `vs ${escapeMarkdown(last.opponent)}, ${shortDate(zoneOf(context), last.startsAt)}`,
        ),
      );
  } else {
    head = `${counted(
      sum((g) => g.goals),
      "goal",
    )} and ${counted(
      sum((g) => g.assists),
      "assist",
    )} in ${counted(games.length, "game")}`;
    const best = [...games].sort((a, b) => b.points - a.points)[0];
    if (best?.points)
      facts.push(
        fact(
          "stats",
          "Best night",
          `${counted(best.points, "point")} vs ${escapeMarkdown(best.opponent)}, ${shortDate(zoneOf(context), best.startsAt)}`,
        ),
      );
    const assists = new Map<string, number>();
    for (const a of goalAssists(leagueOnly(sql), viewer))
      if (term === "all" || a.season === term)
        assists.set(a.personId, (assists.get(a.personId) ?? 0) + 1);
    const [partner, shared = 0] =
      [...assists].sort((a, b) => b[1] - a[1])[0] ?? [];
    const partnerName = partner && people(sql).get(partner)?.name;
    if (partnerName && shared > 1)
      facts.push(
        fact(
          "people",
          "Most goals with",
          `${escapeMarkdown(partnerName)}, ${shared} of ${sum((g) => g.goals)}`,
        ),
      );
    const run = games.length - 1 - games.findLastIndex((g) => !g.points);
    if (run > 1)
      facts.push(fact("calendar", "Now", `${run} games in a row with a point`));
  }
  const pim = sum((g) => g.pim);
  if (pim)
    facts.push(fact("stat_penalty", "Penalties", counted(pim, "minute")));
  const answered = reliability(sql, viewer);
  if (answered.of)
    facts.push(
      fact(
        "people",
        "Answered",
        `${answered.answered} of ${answered.of}, no-shows ${answered.noShows} of ${answered.played}`,
      ),
    );
  const picture = seasonPicture(context, viewer, games, figure, termName);
  const count = (id: string) =>
    counted(
      id === "all" ? all.length : all.filter((g) => g.seasonId === id).length,
      "game",
    );
  return view({
    ...(picture && { picture }),
    body: [
      text(`### ${head}`),
      ...(facts.length ? [text(facts.join("\n"))] : []),
      ...(seasons.length > 1
        ? [
            pick(
              idOf(context, "season-term"),
              termName,
              [...seasons, "all"].map((id) => ({
                label: id === "all" ? "All seasons" : label(id),
                note: count(id),
                value: listValue(id),
              })),
              listValue(term),
            ),
          ]
        : []),
      hasTraining(context, viewer)
        ? row([
            press("board", idOf(context, "leaders")),
            press("training", idOf(context, "film")),
          ])
        : row([press("board", idOf(context, "leaders"))]),
    ],
    ways: under(context, "everything"),
  });
}

/** Another player's figures, for whoever may read them. */
function theirStats(
  context: TeamContext,
  viewer: string,
  subject: string,
  name: string,
): Message {
  const { core } = context;
  const { teams } = playerStats(
    leagueOnly(core.storage.sql),
    viewer,
    subject,
    {},
    rankRoles(core),
  );
  const lines = teams.flatMap((team) => [
    `**${escapeMarkdown(team.teamName)}**`,
    ...lineFacts(team.line),
    ...(team.reliability?.of
      ? [
          `Answered ${team.reliability.answered} of ${team.reliability.of} · No-shows ${team.reliability.noShows} of ${team.reliability.played}`,
        ]
      : []),
  ]);
  return view({
    body: [
      text(`### ${escapeMarkdown(name)}`),
      text(lines.length ? lines.join("\n") : "No games played yet"),
      row([press("board", idOf(context, "leaders"), { label: "Leaders" })]),
    ],
    ways: under(context, "everything"),
  });
}

/** `tm:me:-:stats` (My season) and `tm:me:<personId>:stats` (Player stats); a pick from Game stats arrives as a value. */
export function statsHandler(context: TeamContext) {
  const { core, i, actor } = context;
  const sql = core.storage.sql;
  const viewer = personOf(sql, actor.id);
  if (!viewer || !onATeam(context, viewer)) return noTeam(context);
  const asked = subjectOf(context);
  const subject = i.data?.values?.[0] ?? (asked === "-" ? viewer : asked);
  const named = people(sql).get(subject);
  if (!named) return refuse("Player not found", context);
  return show(
    context,
    subject === viewer
      ? mySeason(context, viewer)
      : theirStats(context, viewer, subject, named.name),
  );
}

/** `tm:me:-:season-term`: the same season, another term. */
export function seasonTerm(context: TeamContext) {
  const viewer = personOf(context.core.storage.sql, context.actor.id);
  if (!viewer || !onATeam(context, viewer)) return noTeam(context);
  return show(context, mySeason(context, viewer, context.i.data?.values?.[0]));
}

/** Player access follows current membership and both Hone switches on every click. */
function trainingTeams({ core, actor }: TeamContext, viewer: string) {
  const sql = core.storage.sql;
  const roles = rankRoles(core);
  return sql
    .exec<{ id: string; name: string }>(
      "SELECT t.id, t.name FROM teams t JOIN team_hone h ON h.team_id = t.id WHERE t.archived_at IS NULL AND h.plus_enabled = 1 AND h.plus_granted = 1 ORDER BY t.name, t.id",
    )
    .toArray()
    .filter(
      (t) =>
        lineupSettings(sql, t.id).honePlusEnabled &&
        effectiveRank(sql, roles, viewer, t.id, actor.roles) !== null,
    );
}

export function filmHandler(context: TeamContext) {
  const { core, actor, i, target } = context;
  const sql = core.storage.sql;
  const viewer = personOf(sql, actor.id);
  if (!viewer) return refuse("Not on a team");
  const teams = trainingTeams(context, viewer);
  const wanted = i.data?.values?.[0] ?? target.subject;
  const team = wanted === "-" ? teams[0] : teams.find((t) => t.id === wanted);
  if (!team) return refuse("Training unavailable");
  const history = playerFilm(
    sql,
    team.id,
    viewer,
    Math.floor(Date.now() / 1000),
  );
  const index = Number(target.arg ?? 0);
  const review = history[index];
  const facts = review && discordFilmFacts(review);
  const buttons = [myStatsButton()];
  const rows: MessageRows = [];
  if (teams.length > 1)
    rows.push({
      type: 1,
      components: [
        new StringSelectMenuBuilder()
          .setCustomId("tm:me:-:film")
          .setPlaceholder("Training by team")
          .addOptions(
            teams.slice(0, SELECT_MAX).map((t) => ({
              label: t.name.slice(0, 100),
              value: t.id,
              default: t.id === team.id,
            })),
          )
          .toJSON(),
      ],
    });
  const lines: string[] = [];
  if (review && facts) {
    const plan = filmPlan(history.slice(index));
    lines.push(
      `${dayLabel(review.startsAt, Date.now() / 1000, zoneOf(context))} · ${review.role === "goalie" ? "Goalie" : "Skater"} #${review.number}`,
      ...facts.lines,
      `On ice · ${review.goalsFor} for · ${review.goalsAgainst} against`,
      plan.strength,
      `**Before** ${escapeMarkdown(plan.before)}`,
      `**During** ${plan.during}`,
      `**After** ${plan.after}`,
      `**Stick and puck** ${plan.drill}`,
      `**Track** ${plan.measure}`,
    );
    if (facts.chart) buttons.push(facts.chart);
    if (index > 0)
      buttons.push(
        statsButton("Newer review", `tm:me:${team.id}:film:${index - 1}`),
      );
    if (index + 1 < history.length)
      buttons.push(
        statsButton("Older review", `tm:me:${team.id}:film:${index + 1}`),
      );
  } else lines.push(history.length ? "Review unavailable" : "No reviews yet");
  rows.push(
    { type: 1, components: buttons },
    {
      type: 1,
      components: [
        statsButton(
          "Reviews",
          `tm:me:${team.id}:train-review${review ? `:${keyOf(review.gameId)}` : ""}`,
        ),
        statsButton(ALL_DRILLS, `tm:me:${team.id}:train-library`),
      ],
    },
  );
  const message = only(
    sentence({
      say: `${escapeMarkdown(team.name)} training`,
      note: lines.filter(Boolean).join("\n"),
      more: rows,
    }),
  );
  message.flags = (message.flags ?? 0) | (facts?.flags ?? 0);
  return privateMessage(message, i);
}

const FIGURES = [
  ["points", "Points"],
  ["goals", "Goals"],
  ["assists", "Assists"],
  ["goalies", "Goalies"],
] as const;
type Figure = (typeof FIGURES)[number][0];

/** The leaders of one of his teams by one figure; penalty minutes are never ranked. */
function board(
  context: TeamContext,
  viewer: string,
  wanted: string,
  figure: Figure,
): Message | undefined {
  const sql = context.core.storage.sql;
  const teams = teamsOf(context, viewer);
  const team = teams.find((t) => t.id === wanted) ?? teams[0];
  if (!team) return;
  const season = currentSeason(sql, team.id);
  const found = leaders(leagueOnly(sql), team.id, season);
  const rows =
    figure === "goalies"
      ? found.goalies.map((g) => ({
          personId: g.personId,
          name: g.name,
          value: g.games,
          words: [
            counted(g.games, "game"),
            g.savePct && `${g.savePct} saved`,
            g.shutouts ? counted(g.shutouts, "shutout") : "",
          ]
            .filter(Boolean)
            .join(", "),
        }))
      : [...found.points]
          .sort((a, b) => b[figure] - a[figure])
          .map((p) => ({
            personId: p.personId,
            name: p.name,
            value: p[figure],
            words:
              figure === "points"
                ? `${counted(p.points, "point")}, ${counted(p.goals, "goal")}`
                : counted(p[figure], figure.slice(0, -1)),
          }));
  const at = rows.findIndex((r) => r.personId === viewer);
  const mine = rows[at];
  const first = rows[0];
  const head = !first
    ? LEADERS_EMPTY
    : !mine || figure === "goalies"
      ? `${escapeMarkdown(first.name)} leads the ${escapeMarkdown(team.name)}`
      : at === 0
        ? `You are first in ${figure}${rows[1]?.value === mine.value ? `, tied with ${escapeMarkdown(rows[1].name)}` : ""}`
        : `You are ${place(at)} in ${figure}, ${first.value === mine.value ? "tied with" : `${first.value - mine.value} behind`} ${escapeMarkdown(first.name)}`;
  const lines = rows
    .slice(0, LEADERS_SHOWN)
    .map((r, n) => `**${n + 1}** ${escapeMarkdown(r.name)}, ${r.words}`);
  if (rows.length > LEADERS_SHOWN)
    lines.push(`… ${rows.length - LEADERS_SHOWN} more`);
  return view({
    body: [
      text(`### ${head}`),
      ...(lines.length ? [text(lines.join("\n"))] : []),
      pick(
        idOf(context, "leaders-figure", team.id),
        "Figure",
        FIGURES.map(([value, label]) => ({ value, label })),
        figure,
      ),
      ...(teams.length > 1
        ? [
            pick(
              idOf(context, "leaders"),
              "Team",
              teams.map((t) => ({ value: t.id, label: t.name })),
              team.id,
            ),
          ]
        : []),
      row([press("season", idOf(context, "stats"))]),
    ],
    ways: under(context, "everything"),
  });
}

function showBoard(context: TeamContext, team: string, figure: Figure) {
  const viewer = personOf(context.core.storage.sql, context.actor.id);
  const message =
    viewer && onATeam(context, viewer)
      ? board(context, viewer, team, figure)
      : undefined;
  return message ? show(context, message) : refuse("Not on a team", context);
}

/** `tm:me:-:leaders`: the leaders of one of his teams; a pick from the team select arrives as a value. */
export function leadersHandler(context: TeamContext) {
  const asked = subjectOf(context);
  return showBoard(
    context,
    context.i.data?.values?.[0] ?? (asked === "-" ? "" : asked),
    "points",
  );
}

/** `tm:me:<teamId>:leaders-figure`: the same team, ranked by another figure. */
export function leadersFigure(context: TeamContext) {
  const value = context.i.data?.values?.[0];
  return showBoard(
    context,
    subjectOf(context),
    FIGURES.find(([known]) => known === value)?.[0] ?? "points",
  );
}

/** The pressed game and whether the presser may read it, or the refusal. */
function sheetAsked({ core, actor, target, access }: TeamContext) {
  const sql = core.storage.sql;
  const game = resultGame(sql, target.subject);
  if (!game) return { error: refuse(says("game_gone", {})) };
  const rank = gameWho(sql, rankRoles(core), access, actor).rank(game.team_id);
  return rank
    ? { game, rank }
    : { error: refuse(`Not on ${escapeMarkdown(game.team_name)}`) };
}

type Result = NonNullable<ReturnType<typeof resultGame>>;
type SheetPlayer = Sheet["players"] extends Map<string, infer P> ? P : never;

const outcome = ({ goals_for: ours, goals_against: theirs }: Result) =>
  ours === null || theirs === null
    ? null
    : {
        word: ours === theirs ? "Tied" : ours > theirs ? "Won" : "Lost",
        noun: ours === theirs ? "tie" : ours > theirs ? "win" : "loss",
        score: `${ours}–${theirs}`,
      };

const PERIOD: Record<string, string> = {
  "1": "first",
  "2": "second",
  "3": "third",
  OT: "overtime",
};
const whenScored = (goal: Sheet["goals"][number], first: boolean) => {
  const word = PERIOD[goal.period];
  return [
    word && (first && goal.period !== "OT" ? `${word} period` : word),
    goal.clock,
  ]
    .filter(Boolean)
    .join(", ");
};

const savedOf = ({ saves, goalsAgainst }: SheetPlayer) =>
  saves === null || goalsAgainst === null
    ? ""
    : `${saves} of ${saves + goalsAgainst} saved`;

const andList = (words: readonly string[]) =>
  words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** `tm:game:<gameId>:my-stats`: what the presser did in that game, then their season, private to them. */
export function myGameStatsHandler(context: TeamContext) {
  const asked = sheetAsked(context);
  if (asked.error) return asked.error;
  const { game } = asked;
  const sql = context.core.storage.sql;
  const me = personOf(sql, context.actor.id);
  const sheet = storedSheet(sql, game);
  const mine = [...(sheet?.players ?? [])].filter(
    ([, player]) => player.ours && me !== null && player.personId === me,
  );
  const refs = new Set(mine.map(([ref]) => ref));
  const called = (ref: string) => {
    const player = sheet?.players.get(ref);
    return player ? escapeMarkdown(player.name) : "";
  };
  const total = (of: "goals" | "assists" | "pim") =>
    mine.reduce((sum, [, player]) => sum + (player[of] ?? 0), 0);
  const goals = total("goals");
  const assists = total("assists");
  const keeper = mine.find(([, player]) => player.goalie && savedOf(player));
  const did = [
    keeper && savedOf(keeper[1]),
    goals && counted(goals, "goal"),
    assists && counted(assists, "assist"),
  ].filter((word): word is string => !!word);
  const result = outcome(game);
  const inGame = result
    ? `the ${result.score} ${result.noun} ${escapeMarkdown(versus(game))}`
    : `the game ${escapeMarkdown(versus(game))}`;
  const scored = sheet?.goals.filter((g) => g.scorer && refs.has(g.scorer));
  const helpers = (scored ?? []).map((g) =>
    andList(g.assists.map(called).filter(Boolean)),
  );
  const same = helpers.length > 1 && new Set(helpers).size === 1;
  const setUp = same
    ? helpers[0] &&
      `${helpers[0]}, ${helpers.length === 2 ? "both times" : "every time"}`
    : [...new Set(helpers.filter(Boolean))].join(", ");
  const helped = (sheet?.goals ?? [])
    .filter((g) => g.scorer && g.assists.some((ref) => refs.has(ref)))
    .map((g) => called(g.scorer as string))
    .filter(Boolean);
  const facts: Fact[] = [];
  const times = (scored ?? [])
    .map((g, i) => whenScored(g, i === 0))
    .filter(Boolean);
  if (times.length)
    facts.push([
      "stat_goal",
      times.length > 1 ? "Goals" : "Goal",
      times.join(", and "),
    ]);
  if (setUp) facts.push(["stat_assist", "Set up by", setUp]);
  if (helped.length)
    facts.push(["stat_assist", "Set up", andList([...new Set(helped)])]);
  if (total("pim"))
    facts.push(["stat_penalty", "Penalties", counted(total("pim"), "minute")]);
  const season = me
    ? myStats(leagueOnly(sql), me, {
        teamId: game.team_id,
        seasonId: currentSeason(sql, game.team_id),
      })
    : null;
  const played = season && season.games + season.goalieGames;
  const points = goals + assists;
  const saves = keeper?.[1].saves;
  const face =
    me && mine.length
      ? nightPicture(context.core, game, me, {
          big: String(saves ?? points),
          word:
            saves === undefined || saves === null
              ? points === 1
                ? "point"
                : "points"
              : saves === 1
                ? "save"
                : "saves",
          ...(result && { ended: `${result.word} ${result.score}` }),
        })
      : undefined;
  const shown = only(
    pictured(
      sheetMessage({
        say: did.length
          ? `${andList(did)} in ${inGame}`
          : mine.length
            ? `No points in ${inGame}`
            : `Not on the sheet for ${inGame}`,
        groups: [
          ...(facts.length ? [{ facts }] : []),
          ...(season && played
            ? [
                {
                  say: "Season",
                  facts: [
                    [
                      "stats",
                      "",
                      `${counted(season.goals, "goal")} and ${counted(season.assists, "assist")} in ${counted(played, "game")}`,
                    ] as Fact,
                  ],
                },
              ]
            : []),
        ],
        buttons: [press("next", "tm:me:-:next")] as unknown as Buttons,
      }),
      face,
    ),
  );
  return face && context.core.respond
    ? context.core.respond(shown)
    : privateMessage(shown);
}

/** `tm:game:<gameId>:game-stats`: the box score of a finished game, private to the reader. */
export function gameStatsHandler(context: TeamContext) {
  const asked = sheetAsked(context);
  if (asked.error) return asked.error;
  const { game, rank } = asked;
  const sql = context.core.storage.sql;
  const open = playerGameLink(game.id, context.i.guild_id);
  const buttons = [
    press("mine", `tm:game:${game.id}:my-stats`),
    ...myGamesRow().components,
    ...(open && "url" in open ? [press("opensharpen", open.url)] : []),
  ] as unknown as Buttons;
  const sheet = storedSheet(sql, game);
  const all = [...(sheet?.players.values() ?? [])];
  const ours = all.filter((player) => player.ours);
  if (!sheet || (!ours.length && !sheet.goals.some((goal) => goal.ours)))
    return privateMessage(
      only(
        sentence({
          say: gameName(game),
          note: "No game sheet yet",
          buttons,
        }),
      ),
    );
  const called = (player: SheetPlayer) => escapeMarkdown(player.name);
  const byRef = (ref: string) => {
    const player = sheet.players.get(ref);
    return player ? called(player) : "";
  };
  const result = outcome(game);
  // A side's shots are what the other side's goalies faced.
  const faced = (side: boolean) => {
    const keepers = all.filter((p) => p.ours === side && savedOf(p));
    return keepers.length
      ? keepers.reduce(
          (sum, p) => sum + (p.saves ?? 0) + (p.goalsAgainst ?? 0),
          0,
        )
      : null;
  };
  const [taken, given] = [faced(false), faced(true)];
  const say = [
    result ? headline(game) : gameName(game),
    taken !== null && given !== null && `${taken} shots to ${given}`,
  ]
    .filter(Boolean)
    .join(": ");
  const scored = sheet.goals
    .filter((goal) => goal.ours && goal.scorer && byRef(goal.scorer))
    .map((goal) => {
      const help = andList(goal.assists.map(byRef).filter(Boolean));
      return `${goal.clock ? `${goal.clock} ` : ""}${byRef(goal.scorer as string)}, ${help ? `from ${help}` : "alone"}`;
    });
  // One message has room for so many: a longer night is told player by player.
  const lines = scored.length <= 20 ? scored : [];
  const tally = (of: "goals" | "assists") =>
    ours
      .filter((p) => (p[of] ?? 0) > 0)
      .sort((a, b) => (b[of] ?? 0) - (a[of] ?? 0))
      .map((p) => ((p[of] ?? 0) > 1 ? `${called(p)} ${p[of]}` : called(p)))
      .join(", ");
  // Without the goals one by one, the sheet's totals.
  const totals: Fact[] = lines.length
    ? []
    : (["goals", "assists"] as const).flatMap((of) =>
        tally(of)
          ? [
              [
                of === "goals" ? "stat_goal" : "stat_assist",
                of === "goals" ? "Goals" : "Assists",
                tally(of),
              ] as Fact,
            ]
          : [],
      );
  // A player sees their own penalty minutes; the team's Captains and Alternates see everyone's.
  const me = personOf(sql, context.actor.id);
  const boxed = ours.filter(
    (p) =>
      (p.pim ?? 0) > 0 &&
      (rank === "captain" ||
        rank === "alternate" ||
        (me !== null && p.personId === me)),
  );
  const minutes = boxed.reduce((sum, p) => sum + (p.pim ?? 0), 0);
  const mvp = mvpRow(context.core, game.id)?.person_id;
  const best = mvp ? namesOf(sql, [mvp]).get(mvp) : undefined;
  const groups = [
    ...(lines.length ? [{ say: "Goals", facts: lines as Fact[] }] : []),
    ...(totals.length ? [{ facts: totals }] : []),
    {
      say: "In goal",
      facts: ours
        .filter((p) => p.goalie && savedOf(p))
        .map((p) => ["stat_save", called(p), savedOf(p)] as Fact),
    },
    {
      say: "Penalties",
      facts: minutes
        ? [
            [
              "stat_penalty",
              counted(minutes, "minute"),
              boxed
                .sort((a, b) => (b.pim ?? 0) - (a.pim ?? 0))
                .map((p) => `${called(p)} ${p.pim}`)
                .join(", "),
            ] as Fact,
          ]
        : [],
    },
    {
      say: "Played",
      facts: ours.length ? [names(ours.map((p) => p.name))] : [],
    },
  ].filter((group) => group.facts.length);
  // Our linked players, each once: their figures are one choice away.
  const linked = new Map(
    ours.flatMap((p) => (p.personId ? [[p.personId, p.name] as const] : [])),
  );
  const picks = linked.size
    ? [
        pick(
          "tm:me:-:stats",
          PLAYER_STATS,
          [...linked].map(([value, label]) => ({ value, label })),
        ),
      ]
    : [];
  const face = best ? mvpPicture(context.core, game.team_id, mvp) : undefined;
  const shown = only(
    besides(
      sheetMessage({
        say: best ? `${say}\n${fact("mvp", "MVP", escapeMarkdown(best))}` : say,
        groups,
        picks,
        buttons,
      }),
      face,
    ),
  );
  return face && context.core.respond
    ? context.core.respond(shown)
    : privateMessage(shown);
}
