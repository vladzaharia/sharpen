import {
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
} from "@discordjs/builders";
import {
  ASK_AWAY,
  askAvailable,
  CA_ONLY,
  captainWords,
  POSITION_NAMES,
  REQUEST_OUT_OF_DATE,
  SUB_ASK_ENDED,
  SUB_ASK_GONE,
  SUB_REQUESTS,
  SUBS,
  subUntil,
  TEAMS_UNAVAILABLE,
  WAITLIST,
  WRITE_REFUSAL,
} from "../copy";
import { clock } from "../core/game-clock";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { fitted, rowsOfFour, sentence, text } from "../discord/parts";
import { says } from "../discord/refusals";
import { actionEmoji, escapeMarkdown } from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import { componentEmoji, positionEmoji, textEmoji } from "../emojis";
import { InputError } from "../errors";
import type { Message, MessageRows } from "../protocol";
import { changeBlock } from "./blocks";
import { partView, when } from "./captain/part";
import { type CardGame, GAME_SQL, people, rankRoles } from "./card";
import { clipSender } from "./coaching/clip-sends";
import { contactLimits } from "./contact";
import type { TeamContext, TeamHandler } from "./discord";
import { dmRows, refusalRows } from "./dm";
import { type Standing, standing } from "./game-discord";
import { gameWho, mayWrite } from "./games";
import { personOf } from "./positions";
import { quietTimes } from "./posts";
import { dmBlocked } from "./profile";
import { refusedPresses } from "./refused-presses";
import { levelSends, reminderLevel } from "./reminders";
import { usesPositions } from "./smartmatch/method";
import {
  type AskMode,
  askStatus,
  queueAskEdits,
  replyAsk,
  startAsk,
  stopAsk,
  undoDecline,
} from "./sub-asks";
import { askView, dmId } from "./sub-messages";
import {
  saveTeamSubs,
  subCandidates,
  teamSubs,
  withoutSub,
  withSub,
} from "./subs";
import { redrawn } from "./ticket/answers";

type Sql = SqlStorage;
type Entry = { personId: string; position: string };

const nowSeconds = () => Math.floor(Date.now() / 1000);

const seatMark = (position: string) =>
  textEmoji(position === "X" ? "people" : positionEmoji(position as never));

/** The spot an ask is for, as a short code in a custom id: any skater, a position, or goalie. */
const CODES = ["s", "c", "w", "d", "g"] as const;
type Code = (typeof CODES)[number];
const codeOf = (value: string | undefined): Code =>
  CODES.find((code) => code === value) ?? "s";
export const codeFor = (kind: string, position: string | null): Code =>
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
export const show = (context: TeamContext, message: Message) =>
  (context.i.message?.flags ?? 0) & 64 || context.i.type === 3
    ? update(message)
    : privateMessage(message);
const denied = (error: unknown) => {
  if (!(error instanceof InputError)) throw error;
  return error.message;
};
export const values = (context: TeamContext) =>
  (context.i.data as { values?: string[] } | undefined)?.values ?? [];

export const findGame = (sql: Sql, gameId: string) =>
  sql.exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, gameId).toArray()[0];

type Allowed = { game: CardGame; seat: Standing } | { error: object };
/** The game and the caller when they are a Captain or Alternate of its team; otherwise the refusal. */
export function allowed(context: TeamContext, gameId: string): Allowed {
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
export function askable(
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

const button = (customId: string, label: string, style: 1 | 2 = 2) => {
  const icon = actionEmoji(customId);
  const emoji = icon && componentEmoji(icon);
  return {
    type: 2 as const,
    style,
    label,
    custom_id: customId,
    ...(emoji && { emoji }),
  };
};
const gameId = (id: string, action: string, arg?: string) =>
  `tm:game:${id}:${action}${arg ? `:${arg}` : ""}`;

const SOURCES = {
  waitlist: WAITLIST,
  team: SUBS,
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
  const lines: string[] = [];
  const open: { askId: string; word: string }[] = [];
  for (const ask of askStatus(sql, game.id).filter((a) => a.kind === kind)) {
    const word = seatWord(ask.kind, ask.position);
    if (ask.state === "asking") {
      open.push({ askId: ask.askId, word });
      lines.push(
        `${textEmoji("roster_sub")} ${ask.current ? `${name(ask.current.personId)} is asked until ${clock(ask.current.until, game.time_zone)}${noDirect(sql, ask.current.personId)}, ` : `${word}: `}${ask.asked} of ${ask.of} asked`,
      );
    } else
      lines.push(`${textEmoji("roster_sub")} ${word}: ${ENDED[ask.state]}`);
  }
  const candidates = askable(sql, game, code, now, context.actor.id);
  const reachable = candidates.filter(
    (candidate) => !candidate.off && !candidate.out,
  );
  for (const candidate of candidates.slice(0, 12))
    lines.push(
      [
        `${seatMark(candidate.position)} ${name(candidate.personId)}${noDirect(sql, candidate.personId)}`,
        matched || kind === "goalie" ? seatWord(kind, candidate.position) : "",
        SOURCES[candidate.source],
        candidate.availableUntil
          ? subUntil(clock(candidate.availableUntil, game.time_zone))
          : "",
        candidate.clash ? "Same day" : "",
        candidate.out ? ASK_AWAY : "",
        candidate.off ? "Sub requests off" : "",
      ]
        .filter(Boolean)
        .join(", "),
    );
  if (candidates.length > 12) lines.push(`And ${candidates.length - 12} more`);
  if (!candidates.length) lines.push("Nobody on the list is free");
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
      ...(reachable.length
        ? [button(gameId(game.id, "ask-all", code), "Ask all", 1)]
        : []),
      ...(available && open.length < 2
        ? [
            button(
              gameId(game.id, "ask-available", code),
              askAvailable(available),
            ),
          ]
        : []),
      ...(reachable.length > 1
        ? [button(gameId(game.id, "ask-order", code), "Ask in order")]
        : []),
      ...open
        .slice(0, 2)
        .map((ask) =>
          button(
            gameId(game.id, "stop-asking", ask.askId),
            open.length === 1 ? "Stop asking" : `Stop asking: ${ask.word}`,
          ),
        ),
      button(gameId(game.id, "sub-list"), "Sub list"),
    ],
  });
  return partView(context, game, "subs", {
    ...(notice ? { done: notice, mark: "denied" as const } : {}),
    body: [
      text(`### ${code === "g" ? "A goalie" : "A sub"} for ${when(game)}`),
      text(fitted(lines).join("\n")),
      ...rowsOfFour(rows),
    ],
  });
}

/** The game's Subs part: the asks under way, then Find sub, Find goalie and the sub list. */
function subsPanel(context: TeamContext, game: CardGame): Message {
  const sql = context.core.storage.sql;
  const asks = askStatus(sql, game.id).map(
    (ask) =>
      `${seatWord(ask.kind, ask.position)}, ${ask.state === "asking" ? `Asking ${ask.asked} of ${ask.of}` : ENDED[ask.state]}`,
  );
  return partView(context, game, "subs", {
    body: [
      text(`### ${captainWords.subs(when(game))}`),
      ...(asks.length ? [text(asks.join("\n"))] : []),
      subsRow(game.id),
    ],
  });
}

export const openSubs: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  return show(context, subsPanel(context, checked.game));
};

const subsRow = (id: string) => ({
  type: 1 as const,
  components: [
    button(gameId(id, "find-sub"), "Find sub"),
    button(gameId(id, "find-goalie"), "Find goalie"),
    button(gameId(id, "sub-list"), "Sub list"),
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
    `${name(sub.personId)}, ${POSITION_NAMES[sub.position as keyof typeof POSITION_NAMES] ?? sub.position} ${sub.place}`;
  const lines = subs.map((sub) => `${seatMark(sub.position)} ${label(sub)}`);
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
                .replace(/, (\w+)(?!.*, )/, (m) => m.toLowerCase()),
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
  return partView(context, game, "subs", {
    ...(state.notice ? { done: state.notice, mark: "denied" as const } : {}),
    body: [
      text(`### ${lines.length ? "The sub list" : "No subs on the list yet"}`),
      ...(lines.length ? [text(fitted(lines).join("\n"))] : []),
      ...rowsOfFour(rows),
    ],
  });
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
  const person = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM profiles WHERE discord_id = ?",
      discordId,
    )
    .toArray()[0]?.person_id;
  const message = person && askView(core, askId, person);
  if (
    typeof live !== "string" ||
    !guildId ||
    !message ||
    contactLimits(sql, discordId).people.has(live)
  )
    return "drop";
  sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(message),
    noticeId,
  );
  return "send";
}

/** I'm in, Can't and Undo: the request edits in place to what now stands, so a late tap never leaves a live button. */
const reply =
  (answer: "accept" | "decline" | "undo"): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    const sql = core.storage.sql;
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const askId = target.subject;
      const seat = standing(context, context.actor);
      const shown = () => {
        const message = seat && askView(core, askId, seat.personId);
        if (!message)
          return {
            type: 7,
            data: sentence({ say: SUB_ASK_GONE, more: rowsOfFour(dmRows()) }),
          } as const;
        // No file goes with an answer to a press: a new picture follows as an edit.
        if (message.pictures) queueAskEdits(sql, askId, seat.personId);
        return { type: 7, data: redrawn(message, i.message) } as const;
      };
      const quiet = quietTimes(core);
      if (!seat || !quiet) return shown();
      try {
        if (answer === "undo") {
          if (
            !undoDecline(sql, askId, seat.personId, nowSeconds()) &&
            sql
              .exec(
                "SELECT 1 FROM sub_ask_people WHERE ask_id = ? AND person_id = ? AND state = 'declined'",
                askId,
                seat.personId,
              )
              .toArray().length
          ) {
            // The button leaves with this edit.
            queueAskEdits(sql, askId, seat.personId);
            return privateReply(REQUEST_OUT_OF_DATE, dmRows());
          }
        } else if (!(answer === "accept" && refusedPresses.has(i)))
          replyAsk(sql, askId, seat.personId, answer, nowSeconds(), quiet);
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
      }
      return shown();
    });
  };

/** The private DM of an invited player, or of one who was sent a clip. Undo is keyed to this block, so an old
 * button can't remove a newer decision or another player's block. */
const senderChoice: TeamHandler = (context) => {
  const { core, i, actor, target, access } = context;
  const { storage } = core;
  const guild = storage.kv.get<string>("guild-id");
  if (!context.dm || !guild || i.user?.id !== actor.id)
    return privateReply(SUB_ASK_GONE, dmRows());
  const clip = target.action === "clip-block";
  try {
    return runMutation(storage, "mutations", `tm-int:${i.id}`, () => {
      const undo = target.action === "sub-unblock";
      const id = changeBlock(
        storage.sql,
        gameWho(storage.sql, rankRoles(core), access, actor),
        undo
          ? { action: "unblock", id: target.subject }
          : clip
            ? {
                action: "block",
                ...clipSender(storage.sql, actor.id, target.subject),
              }
            : { action: "block", source: "ask", askId: target.subject },
        nowSeconds(),
        quietTimes(core),
      );
      return {
        type: 7,
        data: sentence({
          say: undo
            ? "They can ask you again"
            : "Blocked. They can’t ask you any more",
          more: rowsOfFour(
            id
              ? [
                  {
                    type: 1,
                    components: [
                      button(dmId(guild, id, "sub-unblock"), "Unblock"),
                    ],
                  },
                ]
              : dmRows(),
          ),
        }),
      };
    });
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return privateReply(clip ? error.message : SUB_ASK_GONE, dmRows());
  }
};

/** `tm:dm:<guildId>:<askId>:<action>` in the sub-ask DM; the person answers only for themself. */
export const DM_SUB_HANDLERS: Partial<Record<string, TeamHandler>> = {
  "sub-accept": reply("accept"),
  "sub-decline": reply("decline"),
  "sub-undo": reply("undo"),
  "sub-block": senderChoice,
  "sub-unblock": senderChoice,
  "clip-block": senderChoice,
};
