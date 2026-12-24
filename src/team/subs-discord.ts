import {
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
} from "@discordjs/builders";
import { Temporal } from "@js-temporal/polyfill";
import {
  ASK_AWAY,
  askAvailable,
  CA_ONLY,
  POSITION_NAMES,
  SPOT_TAKEN,
  SUB_ASK_ENDED,
  SUB_ASK_GONE,
  SUB_LIST,
  SUB_REQUESTS,
  subUntil,
  TEAMS_UNAVAILABLE,
  WAITLIST,
  WRITE_REFUSAL,
} from "../copy";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { says } from "../discord/refusals";
import { escapeMarkdown, richMessage } from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import { textEmoji } from "../emojis";
import { InputError } from "../errors";
import type { Message, MessageRows } from "../protocol";
import { changeBlock } from "./blocks";
import { type CardGame, GAME_SQL, gameName, people, rankRoles } from "./card";
import { contactLimits } from "./contact";
import type { TeamContext, TeamHandler } from "./discord";
import { dmRows, refusalRows } from "./dm";
import { type Standing, standing } from "./game-discord";
import { gameWho, mayWrite } from "./games";
import { personOf } from "./positions";
import { quietTimes } from "./posts";
import { dmBlocked } from "./profile";
import { levelSends, reminderLevel } from "./reminders";
import { usesPositions } from "./smartmatch/method";
import {
  type AskMode,
  askStatus,
  replyAsk,
  startAsk,
  stopAsk,
} from "./sub-asks";
import {
  saveTeamSubs,
  subCandidates,
  teamSubs,
  withoutSub,
  withSub,
} from "./subs";

type Sql = SqlStorage;
type Entry = { personId: string; position: string };

const GREY = 0x747f8d;
const nowSeconds = () => Math.floor(Date.now() / 1000);

/** The spot an ask is for, as a short code in a custom id: any skater, a position, or goalie. */
const CODES = ["s", "c", "w", "d", "g"] as const;
type Code = (typeof CODES)[number];
const codeOf = (value: string | undefined): Code =>
  CODES.find((code) => code === value) ?? "s";
const codeFor = (kind: string, position: string | null): Code =>
  kind === "goalie" ? "g" : codeOf(position?.toLowerCase());
const positionOf = (code: Code) =>
  code === "s" || code === "g" ? undefined : code.toUpperCase();
const seatWord = (kind: string, position: string | null) =>
  position
    ? (POSITION_NAMES[position as keyof typeof POSITION_NAMES] ?? position)
    : kind === "goalie"
      ? "Goalie"
      : "Skater";

const refuse = (title: string) => privateReply(title, refusalRows(false));
const update = (message: Message) => ({
  type: 7,
  data: { ...message, flags: (message.flags ?? 0) | 64 },
});
/** A control pressed in a private message edits it in place; anywhere else it opens a private one. */
const show = (context: TeamContext, message: Message) =>
  (context.i.message?.flags ?? 0) & 64 || context.i.type === 3
    ? update(message)
    : privateMessage(message);
const denied = (error: unknown) => {
  if (!(error instanceof InputError)) throw error;
  return `${textEmoji("denied")} ${error.message}`;
};
const values = (context: TeamContext) =>
  (context.i.data as { values?: string[] } | undefined)?.values ?? [];

const findGame = (sql: Sql, gameId: string) =>
  sql.exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, gameId).toArray()[0];

type Allowed = { game: CardGame; seat: Standing } | { error: object };
/** The game and the caller when they are a Captain or Alternate of its team; otherwise the refusal. */
function allowed(context: TeamContext, gameId: string): Allowed {
  const { core, access, actor } = context;
  const sql = core.storage.sql;
  const game = findGame(sql, gameId);
  if (!game) return { error: refuse(says("game_gone", {})) };
  const who = gameWho(sql, rankRoles(core), access, actor);
  if (!mayWrite(who, game.team_id)) return { error: refuse(WRITE_REFUSAL) };
  const seat = standing(context, actor);
  const rank = seat?.who.rank(game.team_id);
  if (!seat || (rank !== "captain" && rank !== "alternate"))
    return { error: refuse(CA_ONLY) };
  return { game, seat };
}

/** Whom to ask: the engine's order, without anyone already asked for this game. */
function askable(
  sql: Sql,
  game: CardGame,
  code: Code,
  now: number,
  actorId: string,
) {
  const asked = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT p.person_id FROM sub_ask_people p JOIN sub_asks a ON a.id = p.ask_id WHERE a.game_id = ?",
        game.id,
      )
      .toArray()
      .map((row) => row.person_id),
  );
  const limited = contactLimits(sql, actorId).people;
  return subCandidates(
    sql,
    game.id,
    { kind: code === "g" ? "goalie" : "skater", position: positionOf(code) },
    now,
  ).filter(
    (candidate) =>
      !asked.has(candidate.personId) && !limited.has(candidate.personId),
  );
}

/** Somebody no direct message reaches: blocked, or on a level that sends no requests. */
const noDirect = (sql: Sql, personId: string) =>
  dmBlocked(sql, personId) || !levelSends(reminderLevel(sql, personId), "sub")
    ? ` ${textEmoji("dm_blocked")} no DMs`
    : "";

const button = (customId: string, label: string, disabled = false) =>
  ({
    type: 2,
    style: 2,
    label,
    custom_id: customId,
    ...(disabled ? { disabled: true } : {}),
  }) as const;
const gameId = (id: string, action: string, arg?: string) =>
  `tm:game:${id}:${action}${arg ? `:${arg}` : ""}`;

const SOURCES = {
  waitlist: WAITLIST,
  team: SUB_LIST,
  server: SUB_REQUESTS.any,
} as const;
const ENDED = { asking: "", ...SUB_ASK_ENDED } as const;

/** Find sub and Find goalie: who can be asked, the asks under way, and the controls that follow. */
function findPanel(
  context: TeamContext,
  game: CardGame,
  code: Code,
  notice?: string,
): Message {
  const sql = context.core.storage.sql;
  const now = nowSeconds();
  const named = people(sql);
  const name = (id: string) => escapeMarkdown(named.get(id)?.name ?? "Player");
  const matched = usesPositions(sql, game.team_id);
  if (!matched && code !== "g") code = "s";
  const kind = code === "g" ? "goalie" : "skater";
  const lines = [`${gameName(game)} · <t:${game.starts_at}:f>`];
  if (notice) lines.push(notice);
  const open: { askId: string; word: string }[] = [];
  for (const ask of askStatus(sql, game.id).filter((a) => a.kind === kind)) {
    const word = seatWord(ask.kind, ask.position);
    if (ask.state === "asking") {
      open.push({ askId: ask.askId, word });
      lines.push(
        `${word} · Asking ${ask.asked} of ${ask.of}${ask.current ? ` · ${name(ask.current.personId)}${noDirect(sql, ask.current.personId)} until <t:${ask.current.until}:t>` : ""}`,
      );
    } else lines.push(`${word} · ${ENDED[ask.state]}`);
  }
  const candidates = askable(sql, game, code, now, context.actor.id);
  const reachable = candidates.filter(
    (candidate) => !candidate.off && !candidate.out,
  );
  for (const candidate of candidates.slice(0, 12))
    lines.push(
      [
        `${name(candidate.personId)}${noDirect(sql, candidate.personId)}`,
        matched || kind === "goalie" ? seatWord(kind, candidate.position) : "",
        SOURCES[candidate.source],
        candidate.availableUntil
          ? subUntil(`<t:${candidate.availableUntil}:t>`)
          : "",
        candidate.clash ? "Same day" : "",
        candidate.out ? ASK_AWAY : "",
        candidate.off ? "Sub requests off" : "",
      ]
        .filter(Boolean)
        .join(" · "),
    );
  if (candidates.length > 12) lines.push(`… ${candidates.length - 12} more`);
  if (!candidates.length) lines.push("Nobody to ask");
  const rows: MessageRows = [];
  if (matched && code !== "g")
    rows.push({
      type: 1,
      components: [
        new StringSelectMenuBuilder()
          .setCustomId(gameId(game.id, "find-sub"))
          .setPlaceholder("Position")
          .addOptions(
            [
              ["s", "Any position"],
              ...(["C", "W", "D"] as const).map(
                (p) => [p.toLowerCase(), POSITION_NAMES[p]] as const,
              ),
            ].map(([value, label]) => ({
              label: label as string,
              value: value as string,
              default: value === code,
            })),
          )
          .toJSON(),
      ],
    });
  const available = reachable.filter(
    (candidate) => candidate.availableUntil,
  ).length;
  rows.push({
    type: 1,
    components: [
      button(gameId(game.id, "ask-all", code), "Ask all", !reachable.length),
      ...(available && open.length < 2
        ? [
            button(
              gameId(game.id, "ask-available", code),
              askAvailable(available),
            ),
          ]
        : []),
      button(
        gameId(game.id, "ask-order", code),
        "Ask in order",
        !reachable.length,
      ),
      ...open
        .slice(0, 2)
        .map((ask) =>
          button(
            gameId(game.id, "stop-asking", ask.askId),
            open.length === 1 ? "Cancel ask" : `Cancel ${ask.word} ask`,
          ),
        ),
      button(gameId(game.id, "sub-list"), SUB_LIST),
    ],
  });
  return richMessage(code === "g" ? "Find goalie" : "Find sub", lines, rows);
}

/** The Captain's row on the game they manage: Find sub, Find goalie and the sub list. */
export const subsRow = (id: string) => ({
  type: 1 as const,
  components: [
    button(gameId(id, "find-sub"), "Find sub"),
    button(gameId(id, "find-goalie"), "Find goalie"),
    button(gameId(id, "sub-list"), SUB_LIST),
  ],
});

const find =
  (goalie: boolean): TeamHandler =>
  (context) => {
    const checked = allowed(context, context.target.subject);
    if ("error" in checked) return checked.error;
    const picked = codeOf(values(context)[0]);
    const code = goalie ? "g" : picked === "g" ? "s" : picked;
    return show(context, findPanel(context, checked.game, code));
  };

const ask =
  (mode: AskMode, availableOnly = false): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    const sql = core.storage.sql;
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const checked = allowed(context, target.subject);
      if ("error" in checked) return checked.error;
      const { game, seat } = checked;
      const code = codeOf(target.arg);
      const now = nowSeconds();
      let notice: string | undefined;
      try {
        const quiet = quietTimes(core);
        if (!quiet) throw new InputError(TEAMS_UNAVAILABLE);
        startAsk(
          sql,
          seat.who,
          game.id,
          {
            kind: code === "g" ? "goalie" : "skater",
            position: positionOf(code),
            mode,
            availableOnly,
            personIds: askable(sql, game, code, now, context.actor.id)
              .filter((candidate) => !candidate.off && !candidate.out)
              .map((candidate) => candidate.personId),
          },
          now,
          quiet,
        );
      } catch (error) {
        notice = denied(error);
      }
      return update(findPanel(context, game, code, notice));
    });
  };

const stop: TeamHandler = (context) => {
  const { core, i, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const { game, seat } = checked;
    const row = sql
      .exec<{ kind: string; position: string | null }>(
        "SELECT kind, position FROM sub_asks WHERE id = ? AND game_id = ?",
        target.arg ?? "",
        game.id,
      )
      .toArray()[0];
    let notice: string | undefined;
    try {
      if (!row) throw new InputError("This request is out of date");
      stopAsk(sql, seat.who, target.arg ?? "", nowSeconds());
    } catch (error) {
      notice = denied(error);
    }
    return update(
      findPanel(
        context,
        game,
        row ? codeFor(row.kind, row.position) : "s",
        notice,
      ),
    );
  });
};

/** The team's sub list in its order, with the controls that add, move and remove subs. */
function listPanel(
  context: TeamContext,
  game: CardGame,
  state: { pos?: string; picked?: string; notice?: string },
): Message {
  const sql = context.core.storage.sql;
  const named = people(sql);
  const name = (id: string) => escapeMarkdown(named.get(id)?.name ?? "Player");
  const subs = teamSubs(sql, game.team_id);
  const pos = ["c", "w", "d", "g"].includes(state.pos ?? "")
    ? (state.pos as string)
    : "w";
  const picked = subs.find((sub) => sub.personId === state.picked);
  const label = (sub: (typeof subs)[number]) =>
    `${name(sub.personId)} · ${POSITION_NAMES[sub.position as keyof typeof POSITION_NAMES] ?? sub.position} ${sub.place}`;
  const lines = [
    ...(state.notice ? [state.notice] : []),
    ...(subs.length ? subs.map(label) : ["No subs yet"]),
  ];
  const rows: MessageRows = [
    {
      type: 1,
      components: [
        new StringSelectMenuBuilder()
          .setCustomId(gameId(game.id, "sub-pos"))
          .setPlaceholder("Position")
          .addOptions(
            (["C", "W", "D", "G"] as const).map((p) => ({
              label: POSITION_NAMES[p],
              value: p.toLowerCase(),
              default: p.toLowerCase() === pos,
            })),
          )
          .toJSON(),
      ],
    },
    {
      type: 1,
      components: [
        new UserSelectMenuBuilder()
          .setCustomId(gameId(game.id, "sub-add", pos))
          .setPlaceholder("Add a sub")
          .setMinValues(1)
          .setMaxValues(1)
          .toJSON(),
      ],
    },
  ];
  if (subs.length)
    rows.push({
      type: 1,
      components: [
        new StringSelectMenuBuilder()
          .setCustomId(gameId(game.id, "sub-pick"))
          .setPlaceholder("Move or remove")
          .addOptions(
            subs.slice(0, 25).map((sub) => ({
              label: label(sub)
                .replace(/\\/g, "")
                .slice(0, 100)
                .replace(/ · (\w+)/, (m) => m.toLowerCase()),
              value: sub.personId,
              default: sub.personId === picked?.personId,
            })),
          )
          .toJSON(),
      ],
    });
  rows.push({
    type: 1,
    components: [
      ...(picked
        ? [
            button(gameId(game.id, "sub-up", picked.personId), "Move up"),
            button(gameId(game.id, "sub-down", picked.personId), "Move down"),
            button(gameId(game.id, "sub-remove", picked.personId), "Remove"),
          ]
        : []),
      button(gameId(game.id, "find-sub"), "Find sub"),
    ],
  });
  return richMessage(SUB_LIST, lines, rows);
}

type Edit = { list: Entry[]; pos?: string; picked?: string };
/** A change to the sub list: saved through the engine, once per interaction, and the list shown again. */
const listWrite =
  (edit: (list: Entry[], context: TeamContext) => Edit): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    const sql = core.storage.sql;
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const checked = allowed(context, target.subject);
      if ("error" in checked) return checked.error;
      const { game, seat } = checked;
      const current = teamSubs(sql, game.team_id).map(
        ({ personId, position }) => ({ personId, position }),
      );
      let state: { pos?: string; picked?: string; notice?: string } = {};
      try {
        const next = edit(current, context);
        saveTeamSubs(sql, seat.who, game.team_id, next.list, nowSeconds());
        state = { pos: next.pos, picked: next.picked };
      } catch (error) {
        state = { notice: denied(error) };
      }
      return update(listPanel(context, game, state));
    });
  };

/** Swaps a sub with its neighbour of the same position. */
function swap(list: Entry[], personId: string, step: 1 | -1): Entry[] {
  const at = list.findIndex((entry) => entry.personId === personId);
  const position = list[at]?.position;
  let to = at + step;
  while (list[to] && list[to]?.position !== position) to += step;
  const copy = [...list];
  if (at >= 0 && list[to]) {
    copy[at] = list[to] as Entry;
    copy[to] = list[at] as Entry;
  }
  return copy;
}

const openList: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  return show(context, listPanel(context, checked.game, {}));
};
const pickState =
  (key: "pos" | "picked"): TeamHandler =>
  (context) => {
    const checked = allowed(context, context.target.subject);
    if ("error" in checked) return checked.error;
    return update(
      listPanel(context, checked.game, { [key]: values(context)[0] }),
    );
  };

/** Subs, `tm:game:<gameId>:<action>`: Find sub and the sub list, for Captains and Alternates. */
export const SUB_HANDLERS: Partial<Record<string, TeamHandler>> = {
  "find-sub": find(false),
  "find-goalie": find(true),
  "ask-all": ask("all"),
  "ask-available": ask("all", true),
  "ask-order": ask("order"),
  "stop-asking": stop,
  "sub-list": openList,
  "sub-pos": pickState("pos"),
  "sub-pick": pickState("picked"),
  "sub-add": listWrite((list, context) => {
    const sql = context.core.storage.sql;
    const personId = personOf(sql, values(context)[0] ?? "");
    if (!personId) throw new InputError("No profile for that player");
    const position = (context.target.arg ?? "w").toUpperCase();
    return {
      list: withSub(list, personId, position),
      pos: context.target.arg,
      picked: personId,
    };
  }),
  "sub-up": listWrite((list, { target }) => ({
    list: swap(list, target.arg ?? "", -1),
    picked: target.arg,
  })),
  "sub-down": listWrite((list, { target }) => ({
    list: swap(list, target.arg ?? "", 1),
    picked: target.arg,
  })),
  "sub-remove": listWrite((list, { target }) => ({
    list: withoutSub(list, target.arg ?? ""),
  })),
};

const dmId = (guildId: string, askId: string, action: string) =>
  `tm:dm:${guildId}:${askId}:${action}`;

type AskGame = {
  starts_at: number;
  zone: string;
  state: string;
  team: string;
  kind: string;
  position: string | null;
};
const askGame = (sql: Sql, askId: string) =>
  sql
    .exec<AskGame>(
      "SELECT games.starts_at, games.time_zone AS zone, sub_asks.state, teams.name AS team, sub_asks.kind, sub_asks.position FROM sub_asks JOIN games ON games.id = sub_asks.game_id JOIN teams ON teams.id = games.team_id WHERE sub_asks.id = ?",
      askId,
    )
    .toArray()[0];

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
/** "Fri 9:00 PM": the game's day and time in the team's zone. */
export function localWhen(startsAt: number, zone: string) {
  const at = Temporal.Instant.fromEpochMilliseconds(
    startsAt * 1000,
  ).toZonedDateTimeISO(zone);
  const hour = at.hour % 12 || 12;
  const minute = String(at.minute).padStart(2, "0");
  return `${DAYS[at.dayOfWeek - 1]} ${hour}:${minute} ${at.hour < 12 ? "AM" : "PM"}`;
}

/** The DM that asks one person: "Wing for the Owls, Fri 9:00 PM?" with I'm in and Can't. */
export function askMessage(guildId: string, askId: string, ask: AskGame) {
  return richMessage(
    `${seatWord(ask.kind, ask.position)} for ${escapeMarkdown(ask.team)}, ${localWhen(ask.starts_at, ask.zone)}?`,
    [],
    [
      {
        type: 1,
        components: [
          button(dmId(guildId, askId, "sub-accept"), "I'm in"),
          button(dmId(guildId, askId, "sub-decline"), "Can't"),
          button(dmId(guildId, askId, "sub-block"), "Block sender"),
        ],
      },
    ],
  );
}

/**
 * Before a sub-ask DM goes out: dropped when the ask has closed or the person has been passed over,
 * otherwise written with its answer buttons. The engine decides who is asked and when.
 */
export function subNoticeReady(core: Core, noticeId: string): "send" | "drop" {
  const match = /^sub:([0-9a-f-]{36}):(\d{17,20})(?::\d+)?$/.exec(noticeId);
  if (!match) return "send";
  const [, askId = "", discordId = ""] = match;
  const sql = core.storage.sql;
  const live = sql
    .exec(
      "SELECT a.started_by FROM sub_asks a JOIN sub_ask_people p ON p.ask_id = a.id JOIN profiles ON profiles.person_id = p.person_id WHERE a.id = ? AND profiles.discord_id = ? AND a.state = 'asking' AND p.state = 'asked'",
      askId,
      discordId,
    )
    .toArray()[0]?.started_by;
  const guildId = core.storage.kv.get<string>("guild-id");
  const game = askGame(sql, askId);
  if (
    typeof live !== "string" ||
    !guildId ||
    !game ||
    contactLimits(sql, discordId).people.has(live)
  )
    return "drop";
  sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(askMessage(guildId, askId, game)),
    noticeId,
  );
  return "send";
}

const closed = (ask: AskGame | undefined, title: string, emoji: string) =>
  ({
    type: 7,
    data: richMessage(
      `${emoji} ${title}`,
      ask ? [`${escapeMarkdown(ask.team)} · <t:${ask.starts_at}:F>`] : [],
      dmRows(),
      [],
      GREY,
    ),
  }) as const;

/** I'm in and Can't: the DM edits in place to the outcome, so a late tap never leaves a live button. */
const reply =
  (answer: "accept" | "decline"): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    const sql = core.storage.sql;
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const askId = target.subject;
      const ask = askGame(sql, askId);
      const seat = standing(context, context.actor);
      const gone = () => closed(ask, SUB_ASK_GONE, textEmoji("denied"));
      if (!ask || !seat) return gone();
      const outcome = () =>
        closed(
          ask,
          SUB_ASK_ENDED[ask.state as keyof typeof SUB_ASK_ENDED] ??
            SUB_ASK_GONE,
          textEmoji("denied"),
        );
      const row = sql
        .exec<{ state: string; answered_by: string | null }>(
          "SELECT state, answered_by FROM sub_ask_people WHERE ask_id = ? AND person_id = ?",
          askId,
          seat.personId,
        )
        .toArray()[0];
      const before = row?.state;
      // What a Captain or Alternate said for them gives way to their own word.
      const noted = !!row?.answered_by;
      // Someone who passed stays passed while the ask goes on.
      if (
        answer === "accept" &&
        ask.state === "asking" &&
        before === "declined" &&
        !noted
      )
        return closed(ask, "Passed", textEmoji("answer_out"));
      const quiet = quietTimes(core);
      if (!quiet) return gone();
      try {
        const { state } = replyAsk(
          sql,
          askId,
          seat.personId,
          answer,
          nowSeconds(),
          quiet,
        );
        if (state === "subbing")
          return closed(ask, "You're in", textEmoji("answer_in"));
        if (state === "passed")
          return closed(
            ask,
            before === "accepted" ? "You're out" : "Passed",
            textEmoji("answer_out"),
          );
        if (state === "taken")
          return closed(ask, SPOT_TAKEN, textEmoji("denied"));
        return before ? outcome() : gone();
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return gone();
      }
    });
  };

/** The invited player's private DM. Undo is keyed to this block, so an old
 * button can't remove a newer decision or another player's block. */
const senderChoice: TeamHandler = (context) => {
  const { core, i, actor, target, access } = context;
  const { storage } = core;
  const guild = storage.kv.get<string>("guild-id");
  if (!context.dm || !guild || i.user?.id !== actor.id)
    return privateReply(SUB_ASK_GONE, dmRows());
  try {
    return runMutation(storage, "mutations", `tm-int:${i.id}`, () => {
      const undo = target.action === "sub-unblock";
      const id = changeBlock(
        storage.sql,
        gameWho(storage.sql, rankRoles(core), access, actor),
        undo
          ? { action: "unblock", id: target.subject }
          : { action: "block", source: "ask", askId: target.subject },
        nowSeconds(),
        quietTimes(core),
      );
      return {
        type: 7,
        data: richMessage(
          undo ? "Sender unblocked" : "Sender blocked",
          [],
          id
            ? [
                {
                  type: 1,
                  components: [
                    button(dmId(guild, id, "sub-unblock"), "Unblock sender"),
                  ],
                },
              ]
            : dmRows(),
        ),
      };
    });
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return privateReply(SUB_ASK_GONE, dmRows());
  }
};

/** `tm:dm:<guildId>:<askId>:<action>` in the sub-ask DM; the person answers only for themself. */
export const DM_SUB_HANDLERS: Partial<Record<string, TeamHandler>> = {
  "sub-accept": reply("accept"),
  "sub-decline": reply("decline"),
  "sub-block": senderChoice,
  "sub-unblock": senderChoice,
};
