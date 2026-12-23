import { ButtonBuilder, StringSelectMenuBuilder } from "@discordjs/builders";
import {
  counted,
  GAME_STATS,
  LEADERS,
  LEADERS_EMPTY,
  LEADERS_SHOWN,
  MY_STATS,
  PLAYER_STATS,
} from "../copy";
import {
  fact,
  only,
  pick,
  press,
  row,
  sentence,
  text,
  view,
} from "../discord/parts";
import { says } from "../discord/refusals";
import {
  answerTo,
  clock,
  idOf,
  under,
  weekday,
} from "../discord/views/private";
import { escapeMarkdown, playerGameLink } from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import { textEmoji } from "../emojis";
import { teamClub } from "../pictures/club";
import type { Message, MessageRows } from "../protocol";
import { DEFAULT_TIMEZONE } from "../zones";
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
import { playerFilm } from "./film";
import { filmPlan } from "./film-plan";
import { gameWho } from "./games";
import { personOf } from "./positions";
import { settingsOf } from "./posts";
import { effectiveRank } from "./ranks";
import { reliability } from "./reliability";
import { lineupSettings } from "./smartmatch/method";
import {
  currentSeason,
  gameStats,
  goalAssists,
  leaders,
  type PlayedGame,
  playedGames,
  playerStats,
  type StatLine,
  savePct,
} from "./stats";

const statsButton = (label: string, customId: string) =>
  new ButtonBuilder()
    .setStyle(2)
    .setLabel(label)
    .setCustomId(customId)
    .toJSON();
export const myStatsButton = () => statsButton(MY_STATS, "tm:me:-:stats");
export const leadersButton = () => statsButton(LEADERS, "tm:me:-:leaders");
/** Another player's stats from their profile, private to whoever presses it. */
export const playerStatsButton = (personId: string) =>
  statsButton(PLAYER_STATS, `tm:me:${personId}:stats`);
/** The box score under a finished game. */
export const gameStatsButton = (gameId: string) =>
  statsButton(GAME_STATS, `tm:game:${gameId}:game-stats`);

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

const refuse = (title: string) => privateReply(title, [myGamesRow()]);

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
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
  }).format(at * 1000);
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

/** Before the sheet has a line of his: when it starts, and the answer if it is still owed. */
function noStats(context: TeamContext, viewer: string): Message {
  const sql = context.core.storage.sql;
  const game = nextGame(sql, teamsOf(context, viewer));
  const ways = under(context, "everything");
  const training = trainingTeams(context, viewer).length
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
  const { number = "" } =
    sql
      .exec<{ number: string | null }>(
        "SELECT number FROM people WHERE id = ?",
        viewer,
      )
      .toArray()[0] ?? {};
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
  const all = playedGames(sql, viewer);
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
    for (const a of goalAssists(sql, viewer))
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
      trainingTeams(context, viewer).length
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
    core.storage.sql,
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
  const { core, i, actor, target } = context;
  const sql = core.storage.sql;
  const viewer = personOf(sql, actor.id);
  if (!viewer || !onATeam(context, viewer)) return refuse("Not on a team");
  const subject =
    i.data?.values?.[0] ?? (target.subject === "-" ? viewer : target.subject);
  const named = people(sql).get(subject);
  if (!named) return refuse("Player not found");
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
  if (!viewer || !onATeam(context, viewer)) return refuse("Not on a team");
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
      `<t:${review.startsAt}:D> · ${review.role === "goalie" ? "Goalie" : "Skater"} #${review.number}`,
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
          "My review",
          `tm:me:${team.id}:train-review${review ? `:${keyOf(review.gameId)}` : ""}`,
        ),
        statsButton("Drill library", `tm:me:${team.id}:train-library`),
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
  const found = leaders(sql, team.id, season);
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
  return message ? show(context, message) : refuse("Not on a team");
}

/** `tm:me:-:leaders`: the leaders of one of his teams; a pick from the team select arrives as a value. */
export function leadersHandler(context: TeamContext) {
  const { i, target } = context;
  return showBoard(
    context,
    i.data?.values?.[0] ?? (target.subject === "-" ? "" : target.subject),
    "points",
  );
}

/** `tm:me:<teamId>:leaders-figure`: the same team, ranked by another figure. */
export function leadersFigure(context: TeamContext) {
  const value = context.i.data?.values?.[0];
  return showBoard(
    context,
    context.target.subject,
    FIGURES.find(([known]) => known === value)?.[0] ?? "points",
  );
}

/** `tm:game:<gameId>:game-stats`: the box score of a finished game, private to the reader. */
export function gameStatsHandler(context: TeamContext) {
  const { core, actor, target } = context;
  const sql = core.storage.sql;
  const game = sql
    .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, target.subject)
    .toArray()[0];
  if (!game) return refuse(says("game_gone", {}));
  const rank = gameWho(sql, rankRoles(core), context.access, actor).rank(
    game.team_id,
  );
  if (!rank) return refuse(`Not on ${escapeMarkdown(game.team_name)}`);
  // A player sees their own penalty minutes; the team's Captains and Alternates see everyone's.
  const sheet = gameStats(sql, game.id, {
    pim: rank === "captain" || rank === "alternate",
    ownPim: personOf(sql, actor.id) ?? undefined,
  });
  const rows: MessageRows = [];
  const open = playerGameLink(game.id, context.i.guild_id);
  const linked = [...sheet.goalies, ...sheet.skaters].filter(
    (row): row is typeof row & { personId: string } => row.personId !== null,
  );
  if (linked.length)
    rows.push({
      type: 1,
      components: [
        new StringSelectMenuBuilder()
          .setCustomId("tm:me:-:stats")
          .setPlaceholder(PLAYER_STATS)
          .addOptions(
            linked.slice(0, SELECT_MAX).map((row) => ({
              label: row.name.slice(0, 100),
              value: row.personId,
            })),
          )
          .toJSON(),
      ],
    });
  rows.push(myGamesRow());
  if (open && "url" in open)
    rows.push(row([press("open", open.url, { label: "Open Sharpen" })]));
  const count = sheet.goalies.length + sheet.skaters.length;
  const boxScore = (body: string) =>
    privateMessage(
      only(sentence({ say: gameName(game), note: body, more: rows })),
    );
  if (!count) return boxScore("No game sheet yet");
  const lines = [
    `**Who played · ${count}**`,
    ...sheet.goalies.map(
      (g) =>
        `${escapeMarkdown(g.name)} · ${textEmoji("stat_save")} ${counted(g.saves, "save")}${g.savePct ? ` · ${g.savePct}` : ""}`,
    ),
    ...sheet.skaters.map((s) =>
      [
        escapeMarkdown(s.name),
        s.p
          ? [
              s.g ? `${textEmoji("stat_goal")} ${counted(s.g, "goal")}` : "",
              s.a
                ? `${textEmoji("stat_assist")} ${counted(s.a, "assist")}`
                : "",
            ]
              .filter(Boolean)
              .join(" · ")
          : "No points",
        s.pim
          ? `${textEmoji("stat_penalty")} ${counted(s.pim, "penalty minute")}`
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
    ),
  ];
  return boxScore(lines.join("\n"));
}
