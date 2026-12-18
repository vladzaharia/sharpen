import { ButtonBuilder, StringSelectMenuBuilder } from "@discordjs/builders";
import {
  counted,
  GAME_STATS,
  LEADERS,
  LEADERS_EMPTY,
  LEADERS_GOALIES,
  LEADERS_SAVE_PCT,
  LEADERS_SHOWN,
  LEADERS_SKATERS,
  MY_STATS,
  PLAYER_STATS,
} from "../copy";
import { escapeMarkdown, playerGameLink, richMessage } from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import { textEmoji } from "../emojis";
import type { Message, MessageRows } from "../protocol";
import {
  type CardGame,
  GAME_SQL,
  gameName,
  myGamesRow,
  people,
  rankRoles,
} from "./card";
import { keyOf } from "./coaching/discord-controls";
import type { TeamContext } from "./discord";
import { playerFilm } from "./film";
import { filmPlan } from "./film-plan";
import { gameWho } from "./games";
import { personOf } from "./positions";
import { effectiveRank } from "./ranks";
import { reliability } from "./reliability";
import { lineupSettings } from "./smartmatch/method";
import {
  currentSeason,
  gameStats,
  leaders,
  myStats,
  playerStats,
  type StatLine,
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

const reliabilityLine = (
  sql: SqlStorage,
  personId: string,
  teamId?: string,
) => {
  const r = reliability(sql, personId, teamId);
  return r.of
    ? [
        `Answered ${r.answered} of ${r.of} · No-shows ${r.noShows} of ${r.played}`,
      ]
    : [];
};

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

/** `tm:me:-:stats` (My stats) and `tm:me:<personId>:stats` (Player stats); a pick from Game stats arrives as a value and replaces that message. */
export function statsHandler(context: TeamContext) {
  const { core, i, actor, target } = context;
  const sql = core.storage.sql;
  const viewer = personOf(sql, actor.id);
  if (!viewer || !onATeam(context, viewer)) return refuse("Not on a team");
  const picked = (i.data as { values?: string[] } | undefined)?.values?.[0];
  const subject = picked ?? (target.subject === "-" ? viewer : target.subject);
  const named = people(sql).get(subject);
  if (!named) return refuse("Player not found");
  let message: Message;
  if (subject === viewer) {
    const line = myStats(sql, viewer);
    message = richMessage(
      MY_STATS,
      [...lineFacts(line), ...reliabilityLine(sql, viewer)],
      [
        {
          type: 1,
          components: [
            myGamesRow().components[0] as never,
            ...(trainingTeams(context, viewer).length
              ? [statsButton("My training", "tm:me:-:film")]
              : []),
          ],
        },
      ],
    );
  } else {
    const { teams } = playerStats(sql, viewer, subject, {}, rankRoles(core));
    const lines = teams.length
      ? teams.flatMap((team) => [
          `**${escapeMarkdown(team.teamName)}**`,
          ...lineFacts(team.line),
          ...(team.reliability?.of
            ? [
                `Answered ${team.reliability.answered} of ${team.reliability.of} · No-shows ${team.reliability.noShows} of ${team.reliability.played}`,
              ]
            : []),
        ])
      : ["No games played yet"];
    message = richMessage(escapeMarkdown(named.name), lines, [
      { type: 1, components: [myStatsButton()] },
    ]);
  }
  return picked ? { type: 7, data: message } : privateMessage(message);
}

/** Player access follows current membership and both Hone switches on every click. */
function trainingTeams({ core, actor }: TeamContext, viewer: string) {
  const sql = core.storage.sql;
  const roles = rankRoles(core);
  return sql
    .exec<{ id: string; name: string }>(
      "SELECT t.id, t.name FROM teams t JOIN team_hone h ON h.team_id = t.id WHERE t.archived_at IS NULL AND h.plus_enabled = 1 ORDER BY t.name, t.id",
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
  if (review) {
    const plan = filmPlan(history.slice(index));
    lines.push(
      `<t:${review.startsAt}:D> · ${review.role === "goalie" ? "Goalie" : "Skater"} #${review.number}`,
      review.role === "skater"
        ? `${counted(review.shifts, "shift")} · ${Number((review.seconds / 60).toFixed(1))} min on ice`
        : "",
      `On ice · ${review.goalsFor} for · ${review.goalsAgainst} against`,
      plan.strength,
      `**Before** ${escapeMarkdown(plan.before)}`,
      `**During** ${plan.during}`,
      `**After** ${plan.after}`,
      `**Stick and puck** ${plan.drill}`,
      `**Track** ${plan.measure}`,
    );
    if (review.url)
      buttons.push(
        new ButtonBuilder()
          .setStyle(5)
          .setLabel("Shift chart")
          .setURL(review.url)
          .toJSON(),
      );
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
  const message = richMessage(
    `${escapeMarkdown(team.name)} training`,
    lines.filter(Boolean),
    rows,
  );
  return (i.message?.flags ?? 0) & 64
    ? { type: 7, data: message }
    : privateMessage(message);
}

/** `tm:me:-:leaders`: the leaders of one of the viewer's teams, the Player app's read, private to the reader; a pick from the team select replaces that message. */
export function leadersHandler(context: TeamContext) {
  const { core, i, actor, target } = context;
  const sql = core.storage.sql;
  const viewer = personOf(sql, actor.id);
  if (!viewer || !onATeam(context, viewer)) return refuse("Not on a team");
  const roles = rankRoles(core);
  const teams = sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams WHERE archived_at IS NULL ORDER BY name",
    )
    .toArray()
    .filter(
      (t) => effectiveRank(sql, roles, viewer, t.id, actor.roles) !== null,
    );
  const picked = (i.data as { values?: string[] } | undefined)?.values?.[0];
  const wanted = picked ?? (target.subject === "-" ? "" : target.subject);
  const team = teams.find((t) => t.id === wanted) ?? teams[0];
  if (!team) return refuse("Not on a team");
  const found = leaders(sql, team.id, currentSeason(sql, team.id));
  const lines: string[] = [];
  if (!found.points.length && !found.goalies.length) lines.push(LEADERS_EMPTY);
  const more = (shown: number, total: number) => {
    if (total > shown) lines.push(`… ${total - shown} more`);
  };
  if (found.points.length) {
    lines.push(`**${LEADERS_SKATERS}**`);
    for (const line of found.points.slice(0, LEADERS_SHOWN))
      lines.push(
        [
          escapeMarkdown(line.name),
          counted(line.games, "game"),
          `${textEmoji("stat_goal")} ${counted(line.goals, "goal")}`,
          `${textEmoji("stat_assist")} ${counted(line.assists, "assist")}`,
          counted(line.points, "point"),
        ].join(" · "),
      );
    more(LEADERS_SHOWN, found.points.length);
  }
  if (found.goalies.length) {
    lines.push(`**${LEADERS_GOALIES}**`);
    for (const line of found.goalies.slice(0, LEADERS_SHOWN))
      lines.push(
        [
          escapeMarkdown(line.name),
          counted(line.games, "game"),
          line.savePct ? `${line.savePct} ${LEADERS_SAVE_PCT}` : "",
          line.shutouts
            ? `${textEmoji("stat_shutout")} ${counted(line.shutouts, "shutout")}`
            : "",
        ]
          .filter(Boolean)
          .join(" · "),
      );
    more(LEADERS_SHOWN, found.goalies.length);
  }
  const rows: MessageRows = [];
  if (teams.length > 1)
    rows.push({
      type: 1,
      components: [
        new StringSelectMenuBuilder()
          .setCustomId("tm:me:-:leaders")
          .setPlaceholder("Team")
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
  rows.push({
    type: 1,
    components: [myStatsButton(), myGamesRow().components[0] as never],
  });
  const message = richMessage(
    teams.length > 1 ? `${LEADERS} · ${escapeMarkdown(team.name)}` : LEADERS,
    lines,
    rows,
  );
  return picked ? { type: 7, data: message } : privateMessage(message);
}

/** `tm:game:<gameId>:game-stats`: the box score of a finished game, private to the reader. */
export function gameStatsHandler(context: TeamContext) {
  const { core, actor, target } = context;
  const sql = core.storage.sql;
  const game = sql
    .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, target.subject)
    .toArray()[0];
  if (!game) return refuse("Game not found");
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
  if (open) rows.push({ type: 1, components: [open] });
  const count = sheet.goalies.length + sheet.skaters.length;
  if (!count)
    return privateMessage(
      richMessage(gameName(game), ["No game sheet yet"], rows),
    );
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
  return privateMessage(richMessage(gameName(game), lines, rows));
}
