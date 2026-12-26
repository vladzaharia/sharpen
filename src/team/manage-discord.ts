import { ISSUES_CHANGED, ordinal, WAITLIST } from "../copy";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { press, row, rowsOfFour, sentence, text } from "../discord/parts";
import { refuse, refused, says } from "../discord/refusals";
import { escapeMarkdown, keepOrder, webUrl } from "../discord-layout";
import { modalValue, privateMessage, privateReply } from "../discord-ui";
import { textEmoji } from "../emojis";
import { InputError } from "../errors";
import type { Message, MessageRows } from "../protocol";
import { ANSWERS } from "./availability";
import { answerFor, playerView, remindAll, rollView } from "./captain/answers";
import { DUTY_HANDLERS, openDuties } from "./captain/duties";
import { calledOff, GAME_HANDLERS, gamePage } from "./captain/games";
import { lineHandlers, openLines } from "./captain/lineup";
import {
  allowed,
  allowedWriter,
  findCardGame,
  gid,
  namesIn,
  nowSeconds,
  partView,
  picked,
  show,
} from "./captain/part";
import { PLAYER_HANDLERS } from "./captain/players";
import { afterView, SCORE_HANDLERS } from "./captain/score";
import type { CardGame } from "./card";
import type { TeamContext, TeamHandler } from "./discord";
import { unknownControl } from "./discord-controls";
import { refusalRows } from "./dm";
import { DUTIES, type Duty } from "./duties";
import type { IssuesError } from "./eligibility";
import { captainSeat, standing } from "./game-discord";
import { restoreGame } from "./games";
import { ISSUE_EMOJI, issueLines } from "./issues-view";
import { openSubs } from "./subs-discord";
import {
  benchCount,
  moveIn,
  moveWaiter,
  seatFull,
  seatOf,
  toWaitlist,
  waitingFor,
} from "./waitlist";
import { whoIsIn } from "./whos-in";

type Sql = SqlStorage;
const MAX_OPTIONS = 25;

const update = (message: Message) => ({
  type: 7,
  data: { ...message, flags: (message.flags ?? 0) | 64 },
});

/** A refused gate in words: each hard issue, and the rows with the button that passes it. */
export function issuesPanel(
  core: Core,
  error: IssuesError,
  ask: string,
  rows: MessageRows,
): Message {
  const lines = issueLines(core.storage.sql, error.issues).map(
    ({ kind, text }) => {
      const emoji = ISSUE_EMOJI[kind];
      return emoji ? `${textEmoji(emoji)} ${text}` : text;
    },
  );
  return sentence({
    say: error.stale ? ISSUES_CHANGED : ask,
    note:
      (lines.length > 20
        ? [...lines.slice(0, 20), `… ${lines.length - 20} more`]
        : lines
      ).join("\n") || undefined,
    more: rowsOfFour(keepOrder(rows)),
  });
}

type Tab = "answers" | "game" | "after";

const standingOnTeam = (context: TeamContext, game: CardGame, id: string) =>
  standing(context, context.actor)?.who.onTeam(game.team_id, id) ?? false;

/** A custom id is never cut: a cut one would route to the wrong place. */
export function customId(id: string) {
  if (id.length > 100) throw new Error(`custom id too long: ${id.length}`);
  return id;
}

/** A game without lines shows its roll where its lines would be. */
const noLines = (context: TeamContext, game: CardGame) =>
  rollView(context, game, { seats: seatSelect });

const isFinished = (game: { status: string }) =>
  game.status === "final" || game.status === "forfeit";

// Waitlist and duties (P12). Move in, To waitlist, Move up, Move down and Set duty serve Captains and Alternates only.
/** The answer's version rides in each button, so a tap on a panel shown before the answer changed is told. */
const seatId = (
  gameId: string,
  action: string,
  personId: string,
  version: number,
) => customId(`tm:game:${gameId}:${action}:${personId}.${version}`);
const SEAT_CHANGED = "Answers changed";
const SEAT_NOUN = { skater: "skaters", goalie: "goalies" } as const;

type SeatRow = {
  status: string;
  wait_seq: number | null;
  guest: number;
  version: number;
};
const seatRow = (sql: Sql, gameId: string, personId: string) =>
  sql
    .exec<SeatRow>(
      "SELECT status, wait_seq, guest, version FROM availability WHERE game_id = ? AND person_id = ?",
      gameId,
      personId,
    )
    .toArray()[0];

/** The pick of the roll for the waitlist: a waiting player, or a player over the maximum. */
function seatSelect(context: TeamContext, game: CardGame) {
  if (!captainSeat(context, game.team_id)) return undefined;
  const sql = context.core.storage.sql;
  const players = whoIsIn(sql, game.id, "")
    .groups.filter((group) => !["maybe", "none", "out"].includes(group.key))
    .flatMap(({ key, rows }) =>
      key === "waitlist" || key === "goalieWaitlist"
        ? rows.map((row) => ({
            label: row.name.slice(0, 100),
            value: `p:${row.personId}`,
            description: `${ordinal(row.place ?? 0)} on the waitlist`,
          }))
        : overSeat(sql, game, rows[0]?.personId)
          ? rows.map((row) => ({
              label: row.name.slice(0, 100),
              value: `p:${row.personId}`,
              description: "In",
            }))
          : [],
    );
  if (!players.length) return undefined;
  return {
    type: 1 as const,
    components: [
      {
        type: 3 as const,
        custom_id: `tm:game:${game.id}:seat`,
        placeholder: WAITLIST,
        options: players.slice(0, MAX_OPTIONS),
      },
    ],
  };
}

/** Whether the seat of this player is over its maximum. */
function overSeat(sql: Sql, game: CardGame, personId: string | undefined) {
  if (!personId) return false;
  const count = benchCount(sql, game.id)[
    seatOf(sql, personId, game.team_id) === "goalie" ? "goalies" : "skaters"
  ];
  return count.max !== null && count.in > count.max;
}

/**
 * One player's place: Move in, Move up and Move down while they wait; To waitlist only over the maximum. `ask` is a
 * Move in that needs a second tap.
 */
function seatPanel(
  context: TeamContext,
  game: CardGame,
  personId: string,
  {
    notice,
    ask,
    mark,
  }: { notice?: string; ask?: string; mark?: "denied" } = {},
) {
  const sql = context.core.storage.sql;
  const found = seatRow(sql, game.id, personId);
  const name = namesIn(sql, game.team_id).written(personId);
  const page = (say: string, buttons: object[], done = notice) =>
    partView(context, game, "roll", {
      done,
      mark,
      body: [
        text(`### ${say}`),
        row(buttons as unknown as Parameters<typeof row>[0]),
      ],
    });
  const roll = press("back", gid(game.id, "back"), { label: "Who's in" });
  if (found?.status !== "in")
    return page(`${name} is not in anymore`, [roll], undefined);
  const id = (action: string) =>
    seatId(game.id, action, personId, found.version);
  if (ask)
    return page(ask, [
      press("moveup", id("move-in-yes"), {
        label: "Move in anyway",
        look: "main",
      }),
      press("keepit", gid(game.id, "back")),
    ]);
  if (found.wait_seq === null)
    return page(`${name} is in`, [
      ...(!found.guest && overSeat(sql, game, personId)
        ? [
            press("moveup", id("to-waitlist"), {
              label: "To waitlist",
              look: "plain",
            }),
          ]
        : []),
      roll,
    ]);
  const waiting = waitingFor(sql, game.id, {
    kind: seatOf(sql, personId, game.team_id),
  });
  const place = waiting.find((w) => w.personId === personId)?.place ?? 0;
  return page(`${name} is ${ordinal(place)} on the waitlist`, [
    press("moveup", id("move-in"), { label: "Move in", look: "main" }),
    {
      ...press("moveup", id("move-up"), { label: "Move up", look: "plain" }),
      disabled: place <= 1,
    },
    {
      ...press("moveup", id("move-down"), {
        label: "Move down",
        look: "plain",
      }),
      disabled: place >= waiting.length,
    },
    roll,
  ]);
}

const pickSeat: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const [value = ""] =
    (context.i.data as { values?: string[] } | undefined)?.values ?? [];
  if (
    value.startsWith("d:") &&
    (DUTIES as readonly string[]).includes(value.slice(2))
  )
    return openDuties(value.slice(2) as Duty)(context);
  if (value.startsWith("p:"))
    return update(seatPanel(context, checked.game, value.slice(2)));
  return update(rollView(context, checked.game, { seats: seatSelect }));
};

/** One write on a player's seat, once per interaction; a tap on a panel shown before the answer changed is told, never applied. `ask` gives the words of a confirmation the first tap needs. */
const seatWrite =
  (
    write: (
      context: TeamContext,
      game: CardGame,
      who: NonNullable<ReturnType<typeof standing>>["who"],
      personId: string,
      now: number,
    ) => string,
    ask?: (sql: Sql, game: CardGame, personId: string) => string | undefined,
  ): TeamHandler =>
  (context) =>
    runMutation(
      context.core.storage,
      "mutations",
      `tm-int:${context.i.id}`,
      () => {
        const checked = allowed(context, context.target.subject);
        if ("error" in checked) return checked.error;
        const { game, seat } = checked;
        const sql = context.core.storage.sql;
        const arg = context.target.arg ?? "";
        const at = arg.lastIndexOf(".");
        const personId = at < 0 ? arg : arg.slice(0, at);
        const row = seatRow(sql, game.id, personId);
        if (at < 0 || row?.version !== Number(arg.slice(at + 1)))
          return update(
            seatPanel(context, game, personId, {
              notice: SEAT_CHANGED,
              mark: "denied",
            }),
          );
        const warning = ask?.(sql, game, personId);
        if (warning)
          return update(seatPanel(context, game, personId, { ask: warning }));
        let notice: string;
        try {
          notice = write(context, game, seat.who, personId, nowSeconds());
        } catch (error) {
          if (!(error instanceof InputError)) throw error;
          return update(
            seatPanel(context, game, personId, {
              notice: escapeMarkdown(error.message),
              mark: "denied",
            }),
          );
        }
        return update(seatPanel(context, game, personId, { notice }));
      },
    );

const moveInNow = (
  context: TeamContext,
  game: CardGame,
  who: NonNullable<ReturnType<typeof standing>>["who"],
  personId: string,
  now: number,
) => {
  moveIn(context.core.storage.sql, who, game.id, personId, now);
  return "Moved in";
};
/** Move in past the maximum asks first, naming the count it would make. */
const moveInHandler = seatWrite(moveInNow, (sql, game, personId) => {
  const full = seatFull(sql, game, personId);
  return full
    ? `That makes ${full.in + 1} ${SEAT_NOUN[full.seat]} of ${full.max}. Move in anyway?`
    : undefined;
});
const moveInYesHandler = seatWrite(moveInNow);
const toWaitlistHandler = seatWrite((context, game, who, personId, now) => {
  toWaitlist(context.core.storage.sql, who, game.id, personId, now);
  return "Moved to the waitlist";
});
const moveWaiterHandler = (by: -1 | 1) =>
  seatWrite((context, game, who, personId, now) => {
    moveWaiter(context.core.storage.sql, who, game.id, personId, by, now);
    return by === -1 ? "Moved up" : "Moved down";
  });
const tabHandler =
  (tab: Tab): TeamHandler =>
  (context) => {
    const checked = allowedWriter(context, context.target.subject);
    if ("error" in checked) return checked.error;
    const { game } = checked;
    // The After tab is a Captain's or Alternate's; a manager without a seat keeps the Game tab.
    const seat = captainSeat(context, game.team_id);
    if (
      seat &&
      (isFinished(game) || (tab === "after" && game.status === "scheduled"))
    )
      return show(context, afterView(context, game));
    return show(
      context,
      tab === "answers" && seat && game.status === "scheduled"
        ? rollView(context, game, { seats: seatSelect })
        : gamePage(context, game),
    );
  };

const askRestore: TeamHandler = (context) => {
  const checked = allowedWriter(context, context.target.subject);
  if ("error" in checked) return checked.error;
  if (checked.game.status === "scheduled")
    return update(gameOpened(context, checked.game));
  return update(calledOff(context, checked.game, true));
};

const confirmRestore: TeamHandler = (context) => {
  const { core, i, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowedWriter(context, target.subject);
    if ("error" in checked) return checked.error;
    const { game, who } = checked;
    if (game.status === "scheduled") return update(gameOpened(context, game));
    try {
      restoreGame(core.storage.sql, who, nowSeconds(), game.id);
    } catch (error) {
      if (error instanceof InputError)
        return show(
          context,
          refused(error.message, [
            row([press("open", gid(game.id, "manage"))]),
          ]),
        );
      throw error;
    }
    const restored = findCardGame(core.storage.sql, game.id);
    return restored
      ? update(gameOpened(context, restored))
      : privateReply(says("game_gone", {}), refusalRows(false));
  });
};
/** What a game opens on: Who's in for a Captain or Alternate, the game for a manager without a seat. */
const gameOpened = (context: TeamContext, game: CardGame) =>
  captainSeat(context, game.team_id)
    ? rollView(context, game, { seats: seatSelect })
    : gamePage(context, game);

/** The player picked under Answer for: the panel with the answer buttons. */
const pickPlayer: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const [personId] =
    (context.i.data as { values?: string[] } | undefined)?.values ?? [];
  if (!personId || !standingOnTeam(context, checked.game, personId))
    return update(rollView(context, checked.game, { seats: seatSelect }));
  return update(playerView(context, checked.game, personId));
};

/** An old Team settings button or form on a posted card: the settings are on the dashboard. */
const settingsMoved: TeamHandler = (context) =>
  privateMessage(
    refuse(
      "settings",
      {},
      {
        rows: [
          row([
            context.access.manager
              ? press("dashboard", webUrl("/teams"))
              : "error" in allowed(context, context.target.subject)
                ? press("next", "tm:me:-:next")
                : press("manage", `tm:game:${context.target.subject}:manage`),
          ]),
        ],
      },
    ),
  );

/** The roll with the next names in the list to answer for somebody. */
const moreNames: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  return update(
    rollView(context, checked.game, {
      seats: seatSelect,
      from: Number(context.target.arg) || 0,
    }),
  );
};

/** The answer a Captain read from a player's message; Late is In and arriving late. */
const takeSubmit: TeamHandler = (context) => {
  const picked = modalValue(context.i, "a")?.values?.[0];
  const status = picked === "late" ? "in" : ANSWERS.find((a) => a === picked);
  if (!status) throw unknownControl();
  // In, chosen beside Late, means on time.
  const late = status === "in" ? picked === "late" : undefined;
  return answerFor(status, seatSelect, false, late)(context);
};

/** `tm:game:<gameId>:<action>` of a Captain's pages, by action. */
export const MANAGE_HANDLERS: Partial<Record<string, TeamHandler>> = {
  names: moreNames,
  "take-submit": takeSubmit,
  manage: tabHandler("answers"),
  restore: askRestore,
  "restore-confirm": confirmRestore,
  answers: tabHandler("answers"),
  // Messages sent before the reminder became one button still carry the list.
  nudge: tabHandler("answers"),
  back: tabHandler("answers"),
  game: tabHandler("game"),
  ...GAME_HANDLERS,
  ...PLAYER_HANDLERS,
  after: tabHandler("after"),
  ...lineHandlers(noLines),
  part: (context) => {
    const chosen = picked(context);
    if (chosen === "duties") return openDuties()(context);
    if (chosen === "subs") return openSubs(context);
    return chosen === "lines"
      ? openLines(noLines)(context)
      : tabHandler(
          chosen === "after" || chosen === "game" ? chosen : "answers",
        )(context);
  },
  for: pickPlayer,
  "nudge-send": remindAll(seatSelect),
  seat: pickSeat,
  "move-in": moveInHandler,
  "move-in-yes": moveInYesHandler,
  "to-waitlist": toWaitlistHandler,
  "move-up": moveWaiterHandler(-1),
  "move-down": moveWaiterHandler(1),
  ...DUTY_HANDLERS,
  ...SCORE_HANDLERS,
  settings: settingsMoved,
  "settings-submit": settingsMoved,
};
/** The answer buttons of the Answer for panel carry the player after the action. */
export const ANSWER_FOR: Partial<Record<string, TeamHandler>> =
  Object.fromEntries([
    ...ANSWERS.map((status) => [status, answerFor(status, seatSelect)]),
    ["in-anyway", answerFor("in", seatSelect, true)],
    ["late-anyway", answerFor("in", seatSelect, true, true)],
  ]);
