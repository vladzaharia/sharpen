import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import { ANSWERS_CLOSED, CA_ONLY, counted } from "../copy";
import { runMutation } from "../core/ledger";
import {
  escapeMarkdown,
  keepOrder,
  richMessage,
  webUrl,
} from "../discord-layout";
import { modalValue, privateMessage, privateReply } from "../discord-ui";
import { numberEmoji, textEmoji } from "../emojis";
import { InputError } from "../errors";
import type { Message, MessageRows } from "../protocol";
import {
  ANSWERS,
  type Answer,
  answer,
  answerCounts,
  answersFor,
  noReply,
} from "./availability";
import {
  type CardGame,
  GAME_SQL,
  gameName,
  lineupState,
  people,
  teamLogo,
  teamMemberIds,
} from "./card";
import type { TeamContext, TeamHandler } from "./discord";
import { refusalRows } from "./dm";
import { standing } from "./game-discord";
import { effectiveScope } from "./league/jobs";
import { lastNudges, nudgeable, queueAnsweredFor, queueNudge } from "./nudges";
import { cardPostId, gameSeasonStarted } from "./posts";
import { gameSettings, saveGameSettings } from "./settings";

type Sql = SqlStorage;
const MAX_OPTIONS = 25;
const GREY = 0x747f8d;
const STATUS_WORD = { none: "No reply", in: "In", maybe: "Maybe", out: "Out" };

const find = (sql: Sql, gameId: string) =>
  sql.exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, gameId).toArray()[0];
const button = (gameId: string, action: string, label: string, style = 2) =>
  ({
    type: 2,
    style,
    label,
    custom_id: `tm:game:${gameId}:${action}`,
  }) as const;
const SEASON_NOT_STARTED = "Season not started";
const refuse = (title: string) => privateReply(title, refusalRows(false));
/** A refusal from inside a game's panel: the way back is the panel. */
const refuseGame = (title: string, gameId: string) =>
  privateReply(title, [
    { type: 1, components: [button(gameId, "manage", "Manage Game")] },
  ]);
const update = (message: Message) => ({
  type: 7,
  data: privateMessage(message).data,
});

type Tab = "answers" | "game";
type Name = { label: string; mark: string; account: boolean };

type Allowed =
  | { game: CardGame; seat: NonNullable<ReturnType<typeof standing>> }
  | { error: object };
/** The game and the caller when they are a Captain or Alternate of its team; otherwise the card that says why not. */
function allowed(context: TeamContext, gameId: string): Allowed {
  const game = find(context.core.storage.sql, gameId);
  if (!game) return { error: refuse("Game not found") };
  const seat = standing(context, context.actor);
  const rank = seat?.who.rank(game.team_id);
  if (!seat || !rank)
    return { error: refuse(`Not on ${escapeMarkdown(game.team_name)}`) };
  if (rank !== "captain" && rank !== "alternate")
    return { error: refuse(CA_ONLY) };
  return { game, seat };
}

function names(sql: Sql, ids: string[]) {
  const named = people(sql);
  const accounts = new Map(
    sql
      .exec<{ person_id: string; blocked_at: number | null }>(
        "SELECT profiles.person_id, dm_channels.blocked_at FROM profiles LEFT JOIN dm_channels ON dm_channels.user_id = profiles.discord_id",
      )
      .toArray()
      .map((row) => [row.person_id, row.blocked_at]),
  );
  const result = new Map<string, Name>();
  for (const id of ids) {
    const person = named.get(id);
    const account = accounts.has(id);
    result.set(id, {
      account,
      label: person?.name ?? "Player",
      mark: [
        person?.number ? numberEmoji(person.number) : "",
        escapeMarkdown(person?.name ?? "Player"),
        !account ? "(no Discord)" : "",
        account && accounts.get(id) ? `${textEmoji("dm_blocked")} no DMs` : "",
      ]
        .filter(Boolean)
        .join(" "),
    });
  }
  return result;
}

const ago = (seconds: number) =>
  seconds < 3600
    ? counted(Math.max(1, Math.floor(seconds / 60)), "minute")
    : counted(Math.floor(seconds / 3600), "hour");

const header = (core: TeamContext["core"], game: CardGame, open = true) => {
  const sql = core.storage.sql;
  const rows = answersFor(sql, game.id);
  const counts = answerCounts(sql, game.id);
  const silent = noReply(sql, game.id, teamMemberIds(sql, game.team_id)).length;
  const state = lineupState(
    core,
    game,
    rows.filter((row) => row.status === "in"),
  );
  return {
    title: `${teamLogo(game)} ${gameName(game)} · <t:${game.starts_at}:f>`,
    status: [
      counts.in ? `${textEmoji("answer_in")} In ${counts.in}` : "",
      state.text,
      silent ? `${textEmoji("answer_none")} No reply ${silent}` : "",
      open ? "" : `${textEmoji("denied")} ${ANSWERS_CLOSED}`,
    ]
      .filter(Boolean)
      .join(" · "),
  };
};

/** The tabs in a fixed order; the open one is primary. */
const tabs = (gameId: string, active: Tab): MessageRows[number] => ({
  type: 1,
  components: [
    button(gameId, "answers", "Answers", active === "answers" ? 1 : 2),
    button(gameId, "game", "Game", active === "game" ? 1 : 2),
  ],
});

const nowSeconds = () => Math.floor(Date.now() / 1000);

type Panel = { notice?: string };

const isOpen = (game: CardGame, now: number) =>
  game.status === "scheduled" && now < game.starts_at;

/** The players a nudge can reach: not the Captain or Alternate who is sending it. */
const reachableFor = (context: TeamContext, game: CardGame) => {
  const self = standing(context, context.actor)?.personId;
  return nudgeable(context.core.storage.sql, game.id, game.team_id)
    .filter((id) => id !== self)
    .slice(0, MAX_OPTIONS);
};

/** The Answers tab: who has answered what, the nudge, and Answer for. */
function answersTab(
  context: TeamContext,
  game: CardGame,
  now: number,
  panel: Panel = {},
) {
  const { core, actor } = context;
  const sql = core.storage.sql;
  const open = isOpen(game, now);
  const { title, status } = header(core, game, open);
  const rows = answersFor(sql, game.id);
  const members = teamMemberIds(sql, game.team_id);
  const everyone = [...new Set([...members, ...rows.map((r) => r.person_id)])];
  const label = names(sql, everyone);
  const list = (ids: string[]) =>
    ids.map((id) => label.get(id)?.mark ?? "Player").join(" · ");
  const withStatus = (s: Answer) =>
    rows.filter((row) => row.status === s).map((row) => row.person_id);
  const silent = noReply(sql, game.id, members);
  const lines = [status];
  if (panel.notice) lines.push(panel.notice);
  const group = (emoji: string, word: string, ids: string[]) => {
    if (ids.length)
      lines.push(`**${emoji} ${word} ${ids.length}** · ${list(ids)}`);
  };
  group(textEmoji("answer_none"), "No reply", silent);
  group(textEmoji("answer_maybe"), "Maybe", withStatus("maybe"));
  group(textEmoji("answer_out"), "Out", withStatus("out"));
  group(textEmoji("answer_in"), "In", withStatus("in"));
  if (!rows.length && !silent.length) lines.push("No answers yet");

  const started = gameSeasonStarted(sql, game.id);
  if (open && !started) lines.push(SEASON_NOT_STARTED);
  const out: MessageRows = [tabs(game.id, "answers")];
  const reachable = reachableFor(context, game);
  const last = lastNudges(sql, game.id);
  const ready = (id: string) => !last.has(id);
  const waiting = [...silent, ...withStatus("maybe")];
  if (open && reachable.length) {
    const stored = core.storage.kv.get<string[]>(
      `tm-pick:${game.id}:${actor.id}`,
    );
    const chosen = reachable.filter((id) =>
      stored ? stored.includes(id) && ready(id) : ready(id),
    );
    if (!reachable.some(ready)) lines.push("Already nudged");
    out.push({
      type: 1,
      components: [
        {
          type: 3,
          custom_id: `tm:game:${game.id}:nudge`,
          placeholder: "Nudge",
          min_values: 0,
          max_values: reachable.length,
          options: reachable.map((id) => {
            const at = last.get(id);
            const answered = rows.find((r) => r.person_id === id);
            return {
              label: (label.get(id)?.label ?? "Player").slice(0, 100),
              value: id,
              description:
                at !== undefined && !ready(id)
                  ? `Nudged ${ago(now - at)} ago`
                  : answered
                    ? "Maybe"
                    : "No reply",
              default: chosen.includes(id),
            };
          }),
        },
      ],
    });
    out.push({
      type: 1,
      components: [
        {
          ...button(game.id, "nudge-send", "Send Nudge"),
          disabled: chosen.length === 0 || !started,
        },
      ],
    });
  } else if (open && !waiting.length) lines.push("Everyone answered");
  else if (open) {
    const none = waiting.filter((id) => label.get(id)?.account === false);
    if (none.length)
      lines.push(
        `${counted(none.length, "player")} ${none.length === 1 ? "has" : "have"} no Discord`,
      );
  }
  if (open) {
    const pickable = members
      .filter((id) => standingOnTeam(context, game, id))
      .sort(
        (a, b) =>
          rank(rows, a) - rank(rows, b) ||
          (label.get(a)?.label ?? "").localeCompare(label.get(b)?.label ?? ""),
      )
      .slice(0, MAX_OPTIONS);
    if (pickable.length)
      out.push({
        type: 1,
        components: [
          {
            type: 3,
            custom_id: `tm:game:${game.id}:for`,
            placeholder: "Answer for",
            options: pickable.map((id) => ({
              label: (label.get(id)?.label ?? "Player").slice(0, 100),
              value: id,
              description:
                STATUS_WORD[
                  rows.find((r) => r.person_id === id)?.status ?? "none"
                ],
            })),
          },
        ],
      });
  }
  return richMessage(title, lines, keepOrder(out), [], GREY);
}

const standingOnTeam = (context: TeamContext, game: CardGame, id: string) =>
  standing(context, context.actor)?.who.onTeam(game.team_id, id) ?? false;
const rank = (rows: { person_id: string; status: Answer }[], id: string) =>
  ({ none: 0, maybe: 1, out: 2, in: 3 })[
    rows.find((r) => r.person_id === id)?.status ?? "none"
  ] ?? 0;

/** A custom id is never cut: a cut one would route to the wrong place. */
export function customId(id: string) {
  if (id.length > 100) throw new Error(`custom id too long: ${id.length}`);
  return id;
}

/** One player's answer, with the buttons that answer for them. */
function answerForPanel(
  context: TeamContext,
  game: CardGame,
  personId: string,
) {
  const sql = context.core.storage.sql;
  const { title } = header(context.core, game, isOpen(game, nowSeconds()));
  const who = names(sql, [personId]).get(personId);
  const current = answersFor(sql, game.id).find(
    (r) => r.person_id === personId,
  );
  const word = { in: "In", maybe: "Maybe", out: "Out" }[
    current?.status ?? "in"
  ];
  const lines = [`${who?.mark ?? "Player"} · ${current ? word : "No reply"}`];
  const choose = (action: Answer, text: string) => ({
    type: 2 as const,
    style: current?.status === action ? (1 as const) : (2 as const),
    label: text,
    custom_id: customId(`tm:game:${game.id}:${action}:${personId}`),
  });
  return richMessage(
    title,
    lines,
    keepOrder([
      {
        type: 1,
        components: [
          choose("in", "In"),
          choose("maybe", "Maybe"),
          choose("out", "Out"),
          button(game.id, "back", "Back"),
        ],
      },
    ]),
    [],
    GREY,
  );
}

const SETTING_WORD = {
  gameday: { noon: "at noon", "3h": "3 hours before", off: "off" },
} as const;

/** Sync Now is offered for a team linked to the league while fetching is on. */
const syncable = (core: TeamContext["core"], teamId: string) =>
  effectiveScope(core, core.league?.fetch ?? "full") !== "off" &&
  core.storage.sql
    .exec(
      "SELECT 1 FROM team_league_links WHERE team_id = ? AND conflict IS NULL LIMIT 1",
      teamId,
    )
    .toArray().length > 0;

/** The Game tab: the team's game settings in words, and the way to change them. */
function gameTab(context: TeamContext, game: CardGame, panel: Panel = {}) {
  const sql = context.core.storage.sql;
  const { title, status } = header(
    context.core,
    game,
    isOpen(game, nowSeconds()),
  );
  const settings = gameSettings(sql, game.team_id);
  const lines = [status];
  if (panel.notice) lines.push(panel.notice);
  lines.push(
    `Who's in opens ${settings.open_days} days before`,
    `Nudge ${settings.nudge ? "on" : "off"} · Game day ${SETTING_WORD.gameday[settings.gameday]}`,
    `${settings.max_lines} forward ${settings.max_lines === 1 ? "line" : "lines"} · ${settings.max_pairs} defense pairs`,
  );
  return richMessage(
    title,
    lines,
    keepOrder([
      tabs(game.id, "game"),
      {
        type: 1,
        components: [
          ...(syncable(context.core, game.team_id)
            ? [button(game.id, "sync", "Sync Now")]
            : []),
          button(game.id, "settings", "Team Settings"),
        ],
      },
    ]),
    [],
    GREY,
  );
}

const tabHandler =
  (tab: Tab): TeamHandler =>
  (context) => {
    const checked = allowed(context, context.target.subject);
    if ("error" in checked) return checked.error;
    const { game } = checked;
    return update(
      tab === "answers"
        ? answersTab(context, game, nowSeconds())
        : gameTab(context, game),
    );
  };

/** The player picked under Answer for: the panel with the answer buttons. */
const pickPlayer: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const [personId] =
    (context.i.data as { values?: string[] } | undefined)?.values ?? [];
  if (!personId || !standingOnTeam(context, checked.game, personId))
    return update(answersTab(context, checked.game, nowSeconds()));
  return update(answerForPanel(context, checked.game, personId));
};

/** In, Maybe or Out for a player, from the panel `pickPlayer` opened: `tm:game:<id>:<answer>:<personId>`. */
export const answerForHandler =
  (status: Answer): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    const sql = core.storage.sql;
    // A redelivered interaction replays its first reply and writes nothing more.
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const checked = allowed(context, target.subject);
      if ("error" in checked) return checked.error;
      const { game, seat } = checked;
      const now = nowSeconds();
      let notice = "";
      try {
        const result = answer(sql, seat.who, now, {
          gameId: game.id,
          personId: target.arg,
          status,
        });
        if (result.changed && target.arg) {
          queueAnsweredFor(
            core,
            game.id,
            target.arg,
            status,
            {
              name:
                names(sql, [seat.personId]).get(seat.personId)?.label ??
                "A captain",
              rank:
                seat.who.rank(game.team_id) === "captain"
                  ? "captain"
                  : "alternate",
            },
            now,
          );
          sql.exec(
            "UPDATE posts SET revision = revision + 1 WHERE id = ?",
            cardPostId(game.id),
          );
        }
        const who = target.arg
          ? (names(sql, [target.arg]).get(target.arg)?.mark ?? "Player")
          : "Player";
        const word = { in: "In", maybe: "Maybe", out: "Out" }[status];
        notice = `${who} ${result.changed ? "marked" : "is already"} ${word}`;
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return refuseGame(error.message, game.id);
      }
      return update(answersTab(context, game, now, { notice }));
    });
  };

/** The multi-select of Nudge: keeps the pick and shows the tab again. */
const pickNudges: TeamHandler = (context) => {
  const { core, i, actor, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const values = (i.data as { values?: string[] } | undefined)?.values ?? [];
    const reachable = new Set(reachableFor(context, checked.game));
    core.storage.kv.put(
      `tm-pick:${checked.game.id}:${actor.id}`,
      values.filter((id) => reachable.has(id)),
    );
    return update(answersTab(context, checked.game, nowSeconds()));
  });
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Send Nudge: records it, enforces the cooldown per player, and queues the DMs through `queueNudge`. */
const sendNudge: TeamHandler = (context) => {
  const { core, i, actor, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const { game, seat } = checked;
    const now = nowSeconds();
    if (!isOpen(game, now)) return refuseGame(ANSWERS_CLOSED, game.id);
    const key = `tm-pick:${game.id}:${actor.id}`;
    const stored = core.storage.kv.get<string[]>(key);
    const last = lastNudges(sql, game.id);
    const picked = reachableFor(context, game).filter(
      (id) => !last.has(id) && (!stored || stored.includes(id)),
    );
    const result = queueNudge(core, game.id, seat.personId, picked, now);
    if (result.season) {
      const season = `/league/seasons/${encodeURIComponent(game.season_ref ?? "")}`;
      return privateReply(SEASON_NOT_STARTED, [
        {
          type: 1,
          components: [
            button(game.id, "manage", "Manage Game"),
            ...(context.access.manager && game.season_ref
              ? [
                  {
                    type: 2 as const,
                    style: 5 as const,
                    label: "Open Season",
                    url: webUrl(season),
                  },
                ]
              : []),
          ],
        },
      ]);
    }
    core.storage.kv.delete(key);
    const held = result.at > now;
    return update(
      answersTab(context, game, now, {
        notice: `${textEmoji("reminder")} ${
          result.quiet
            ? "Not sent. Quiet hours, and the game is too close to wait"
            : !result.queued
              ? last.size &&
                !reachableFor(context, game).some((id) => !last.has(id))
                ? "Already nudged"
                : "Nobody to nudge"
              : held
                ? `${plural(result.queued, "nudge")} held until <t:${result.at}:t>`
                : `Nudged ${plural(result.queued, "player")}`
        }`,
      }),
    );
  });
};

const select = (
  id: string,
  label: string,
  options: [string, string, string?][],
  chosen: string,
) =>
  new LabelBuilder().setLabel(label).setStringSelectMenuComponent(
    new StringSelectMenuBuilder()
      .setCustomId(id)
      .setRequired(true)
      .addOptions(
        options.map(([value, text, description]) => ({
          label: text,
          value,
          ...(description ? { description } : {}),
          default: value === chosen,
        })),
      ),
  );

/** Team settings (design 8.8): the first five. Lineup publish stays with the Lineup tab (T17): a modal holds five fields. */
function settingsModal(sql: Sql, game: CardGame) {
  const settings = gameSettings(sql, game.team_id);
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(`tm:game:${game.id}:settings-submit`)
      .setTitle("Team settings")
      .addLabelComponents(
        select(
          "open_days",
          "Who's in",
          [7, 6, 5, 3].map((n) => [String(n), `${n} days before`]),
          String(settings.open_days),
        ),
        select(
          "nudge",
          "Nudge",
          [
            ["1", "On"],
            ["0", "Off"],
          ],
          settings.nudge ? "1" : "0",
        ),
        select(
          "gameday",
          "Game day",
          [
            ["noon", "Noon", "Players who are In get a message at noon"],
            [
              "3h",
              "3 hours before",
              "Players who are In get a message 3 hours before",
            ],
            ["off", "Off", "No game day message"],
          ],
          settings.gameday,
        ),
        select(
          "max_lines",
          "Forward lines",
          [1, 2, 3, 4].map((n) => [String(n), String(n)]),
          String(settings.max_lines),
        ),
        select(
          "max_pairs",
          "Defense pairs",
          [2, 3].map((n) => [String(n), String(n)]),
          String(settings.max_pairs),
        ),
      )
      .toJSON(),
  };
}

const openSettings: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  return settingsModal(context.core.storage.sql, checked.game);
};

const COLUMNS = ["open_days", "nudge", "gameday", "max_lines", "max_pairs"];

/** Saves only what changed, so a team keeps inheriting the server defaults for the rest. */
const saveSettings: TeamHandler = (context) => {
  const { core, i, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const { game } = checked;
    const current = gameSettings(sql, game.team_id) as unknown as Record<
      string,
      unknown
    >;
    const patch: Record<string, unknown> = {};
    for (const column of COLUMNS) {
      const raw = modalValue(i, column)?.values?.[0];
      if (raw === undefined) continue;
      const value = column === "gameday" ? raw : Number(raw);
      const before =
        column === "nudge" ? Number(current[column]) : current[column];
      if (value !== before) patch[column] = value;
    }
    try {
      if (Object.keys(patch).length) {
        saveGameSettings(sql, game.team_id, patch);
        sql.exec(
          "UPDATE posts SET revision = revision + 1 WHERE id = ?",
          cardPostId(game.id),
        );
      }
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return refuseGame(error.message, game.id);
    }
    return update(gameTab(context, game));
  });
};

/** `tm:game:<gameId>:<action>` of Manage Game, by action. */
export const MANAGE_HANDLERS: Partial<Record<string, TeamHandler>> = {
  manage: tabHandler("answers"),
  answers: tabHandler("answers"),
  back: tabHandler("answers"),
  game: tabHandler("game"),
  for: pickPlayer,
  nudge: pickNudges,
  "nudge-send": sendNudge,
  settings: openSettings,
  "settings-submit": saveSettings,
};
/** The answer buttons of the Answer for panel carry the player after the action. */
export const ANSWER_FOR: Partial<Record<string, TeamHandler>> =
  Object.fromEntries(
    ANSWERS.map((status) => [status, answerForHandler(status)]),
  );
