import {
  APPEAL_RECORD,
  APPEAL_RECORD_CONFIRM,
  appealBy,
  appealDeadlinePassed,
  appealSent,
  gamesLeft,
} from "../copy";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { escapeMarkdown, richMessage } from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import { InputError } from "../errors";
import { DEFAULT_TIMEZONE } from "../zones";
import { rankRoles } from "./card";
import { todayIn } from "./discipline";
import {
  type OwnSuspension,
  ownDiscipline,
  recordOwnAppeal,
} from "./discipline-own";
import type { TeamContext, TeamHandler } from "./discord";
import { refusalRows } from "./dm";
import { standing } from "./game-discord";
import { gameWho } from "./games";
import { settingsOf } from "./posts";

/**
 * The player's own appeal on Discord: Record appeal on their suspension, then a confirm. The write is `recordOwnAppeal`,
 * the one the Player app calls, so only the player's own suspension is ever recorded here.
 */

const nowSeconds = () => Math.floor(Date.now() / 1000);

const zoneOf = (core: Core) => settingsOf(core)?.timeZone ?? DEFAULT_TIMEZONE;

/** The date as the web shows it: "Dec 12". */
const dateLabel = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

/** Whether the appeal can still be recorded: not sent, long enough to appeal and not past its deadline. */
function open(row: OwnSuspension, today: string) {
  return (
    row.appealable &&
    !row.appealSentOn &&
    !(row.appealDeadline !== null && row.appealDeadline < today)
  );
}

/** The person's open suspension, if any, for the profile's Record appeal button. */
export function appealButton(core: Core, personId: string) {
  const now = nowSeconds();
  const zone = zoneOf(core);
  const today = todayIn(now, zone).toString();
  const row = ownDiscipline(
    core.storage.sql,
    personId,
    now,
    zone,
  )?.suspensions.find((suspension) => open(suspension, today));
  return row
    ? [
        {
          type: 2 as const,
          style: 2 as const,
          label: APPEAL_RECORD,
          custom_id: `tm:me:${row.id}:appeal`,
        },
      ]
    : [];
}

const refuse = (context: TeamContext, title: string) =>
  privateReply(title, refusalRows(context.dm));

/** The suspension and what is said about its appeal; Record only while it can still be recorded. */
function view(row: OwnSuspension, title: string, today: string, note?: string) {
  const status = row.appealSentOn
    ? appealSent(dateLabel(row.appealSentOn))
    : row.appealDeadline === null
      ? null
      : row.appealDeadline < today
        ? appealDeadlinePassed(dateLabel(row.appealDeadline))
        : appealBy(dateLabel(row.appealDeadline));
  return richMessage(
    title,
    [
      ...(note ? [note] : []),
      `${row.teamName ? `${escapeMarkdown(row.teamName)} · ` : ""}${gamesLeft(row.left)}`,
      ...(status ? [status] : []),
    ],
    open(row, today)
      ? [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 1,
                label: APPEAL_RECORD_CONFIRM,
                custom_id: `tm:me:${row.id}:appeal-confirm:${row.version}`,
              },
            ],
          },
        ]
      : [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 2,
                label: "My profile",
                custom_id: "profile:view",
              },
            ],
          },
        ],
  );
}

/** The player's own suspensions now. */
function mine(context: TeamContext) {
  const seat = standing(context, context.actor);
  if (!seat) return null;
  const now = nowSeconds();
  const zone = zoneOf(context.core);
  return {
    seat,
    now,
    zone,
    today: todayIn(now, zone).toString(),
    rows:
      ownDiscipline(context.core.storage.sql, seat.personId, now, zone)
        ?.suspensions ?? [],
  };
}

const NOT_OWN =
  "Only the player, a Captain, an Alternate or a manager can record this.";

/** `<suspensionId>:appeal` asks the player to confirm the appeal of their own suspension. */
function openAppeal(context: TeamContext) {
  const own = mine(context);
  const row = own?.rows.find((r) => r.id === context.target.subject);
  if (!own || !row) return refuse(context, NOT_OWN.replace(/\.$/, ""));
  return privateMessage(view(row, APPEAL_RECORD, own.today));
}

/** `<suspensionId>:appeal-confirm:<version>` records it; a changed suspension shows how it stands now instead. */
function confirmAppeal(context: TeamContext) {
  const { core, i, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const own = mine(context);
    if (!own) return refuse(context, "Profile not found");
    const version = Number(target.arg);
    const row = own.rows.find((r) => r.id === target.subject);
    if (row) {
      if (row.version !== version)
        return {
          type: 7,
          data: view(row, APPEAL_RECORD, own.today, "This suspension changed."),
        };
      if (row.appealDeadline !== null && row.appealDeadline < own.today)
        return {
          type: 7,
          data: view(row, APPEAL_RECORD, own.today),
        };
    }
    try {
      recordOwnAppeal(
        {
          sql: core.storage.sql,
          who: gameWho(
            core.storage.sql,
            rankRoles(core),
            context.access,
            context.actor,
          ),
          personId: own.seat.personId,
          now: own.now,
          zone: own.zone,
        },
        target.subject,
        version,
      );
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return refuse(context, error.message.replace(/\.$/, ""));
    }
    const after = mine(context)?.rows.find((r) => r.id === target.subject);
    if (!after) return refuse(context, "Appeal recorded");
    return {
      type: 7,
      data: view(after, "Appeal recorded", own.today),
    };
  });
}

export const APPEAL_HANDLERS: Partial<Record<string, TeamHandler>> = {
  appeal: openAppeal,
  "appeal-confirm": confirmAppeal,
};
