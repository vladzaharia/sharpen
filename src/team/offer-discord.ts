import { HOLLOW_CHANGE_ORDER, HOLLOW_CHANGE_RULE } from "../copy";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { freeSlots, offersOn } from "../core/offers";
import { DiscordError, discordRequest } from "../discord";
import { COMPONENTS_V2, escapeMarkdown, richMessage } from "../discord-layout";
import { privateMessage } from "../discord-ui";
import { componentEmoji, hollowWords, textEmoji } from "../emojis";
import { cancelButton } from "../model";
import type { Message, MessageRows } from "../protocol";
import { reservationArrival } from "../session-state";
import type { TeamContext } from "./discord";
import { dmRows } from "./dm";
import {
  declineOffer,
  offerFor,
  offerShownInDm,
  pendingEdits,
  pendingTokenEdits,
  recordOfferMessage,
  recordOfferToken,
  type ShownOffer,
  sessionConfig,
} from "./offer-store";

const GREY = 0x747f8d;
type Sql = Pick<SqlStorage, "exec">;
type Component = { type: number; components?: unknown[] };

const mentions = (component: unknown, sessionId: string) =>
  JSON.stringify(component).includes(`${sessionId}:no-thanks"`);
/** The offer's own container among a message's components. */
export const hasOffer = (components: Component[], sessionId: string) =>
  components.some((c) => c.type === 17 && mentions(c, sessionId));

/** The reservation, in words, as the offer's replacement. */
function reservedContainer(
  sql: Sql,
  sessionId: string,
  userId: string,
  dm: boolean,
): Component {
  const config = sessionConfig(sql, sessionId);
  const booking = sql
    .exec<{ slot: number; hollow_id: string; hollow_change: number }>(
      "SELECT slot, hollow_id, hollow_change FROM reservations WHERE session_id = ? AND user_id = ?",
      sessionId,
      userId,
    )
    .toArray()[0];
  const lines: string[] = [];
  if (booking && config) {
    const at = reservationArrival(config.startsAt, booking, config.slotMinutes);
    const when = `<t:${at}:F> · <t:${at}:R>`;
    if (booking.hollow_change)
      lines.push(
        `Arrive ${when}`,
        `${textEmoji("hollow_change")} ${HOLLOW_CHANGE_RULE} · ${HOLLOW_CHANGE_ORDER}`,
      );
    else lines.push(when);
  }
  if (booking) lines.push(`Hollow · ${hollowWords(booking.hollow_id)}`);
  return richMessage(
    booking
      ? `Slot ${booking.slot + 1} · ${escapeMarkdown(config?.description ?? "")}`
      : escapeMarkdown(config?.description ?? "Your reservation"),
    lines,
    dm
      ? [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 2,
                label: "Cancel reservation",
                custom_id: `tm:dm:${config?.guildId}:${sessionId}:cancel`,
                emoji: componentEmoji("cancel"),
              },
            ],
          },
        ]
      : cancelButton(sessionId),
  ).components?.[0] as Component;
}

/** The DM's Reserved container swapped for the cancellation, the rest of the message kept. */
export function cancelledInDm(
  components: Component[],
  sql: Sql,
  sessionId: string,
): Component[] {
  const config = sessionConfig(sql, sessionId);
  const cancelled = richMessage(
    `${textEmoji("cancel")} Reservation cancelled`,
    [escapeMarkdown(config?.description ?? "")],
    dmRows(),
  ).components?.[0] as Component;
  return components.map((c) =>
    c.type === 17 && JSON.stringify(c).includes(`${sessionId}:cancel"`)
      ? cancelled
      : c,
  );
}

function endedContainer(
  sql: Sql,
  sessionId: string,
  userId: string,
  outcome: string,
  dm: boolean,
): Component {
  if (outcome === "reserved")
    return reservedContainer(sql, sessionId, userId, dm);
  const config = sessionConfig(sql, sessionId);
  const reason =
    {
      declined: "Offer declined",
      expired: "Offer expired",
      withdrawn: "Offer withdrawn",
      full: "Session full",
    }[outcome] ?? "Offer ended";
  const open = config ? freeSlots(sql, config) > 0 : false;
  const button = (label: string, custom_id: string, style: 1 | 2 = 2) =>
    ({ type: 2, style, label, custom_id }) as const;
  const rows: MessageRows = dm
    ? [
        {
          type: 1,
          components: [
            button("My games", `tm:dm:${config?.guildId}:-:my-games`),
            ...(dmRows()[0]?.components ?? []),
          ],
        },
      ]
    : [
        {
          type: 1,
          components: [
            ...(open
              ? [button("Reserve slot", `sharpen:reserve:${sessionId}`, 1)]
              : []),
            button("My games", "tm:me:-:my-games"),
          ],
        },
      ];
  return richMessage(reason, [], rows, [], GREY).components?.[0] as Component;
}

/** A message's components with the offer container gone, or swapped for the outcome when it was the only one or the outcome is a reservation. */
export function swapOffer(
  components: Component[],
  sql: Sql,
  sessionId: string,
  userId: string,
  outcome: string,
  dm: boolean,
): Component[] {
  const kept = components.filter(
    (c) => !(c.type === 17 && mentions(c, sessionId)),
  );
  const ended = () => endedContainer(sql, sessionId, userId, outcome, dm);
  if (outcome === "reserved") {
    const at = components.findIndex(
      (c) => c.type === 17 && mentions(c, sessionId),
    );
    return at === -1
      ? [...kept, ended()]
      : [...kept.slice(0, at), ended(), ...kept.slice(at)];
  }
  return kept.length ? kept : [ended()];
}

/** The reply to a press on an offer that is over, with a control that relates to it. */
export function offerEnded(
  sql: Sql,
  sessionId: string,
  userId: string,
  dm: boolean,
) {
  const reserved =
    sql
      .exec(
        "SELECT 1 FROM reservations WHERE session_id = ? AND user_id = ?",
        sessionId,
        userId,
      )
      .toArray().length > 0;
  const guildId = sessionConfig(sql, sessionId)?.guildId;
  const rows: MessageRows = dm
    ? [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 2,
              label: "My games",
              custom_id: `tm:dm:${guildId}:-:my-games`,
            },
            ...(dmRows()[0]?.components ?? []),
          ],
        },
      ]
    : reserved
      ? cancelButton(sessionId)
      : [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 1,
                label: "Reserve slot",
                custom_id: `sharpen:reserve:${sessionId}`,
              },
            ],
          },
        ];
  return privateMessage(
    richMessage(
      reserved ? "Already reserved" : "Offer ended",
      [],
      rows,
      [],
      GREY,
    ),
  );
}

/** No Thanks, in a server or a DM: declines the presser's own offer, once per delivery, and removes the offer from the message. */
export function noThanks(context: TeamContext) {
  const { core, i, actor, dm } = context;
  const sessionId = context.target.subject;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const sql = core.storage.sql;
    const now = Math.floor(Date.now() / 1000);
    if (dm && i.message?.id && i.channel_id)
      recordOfferMessage(sql, sessionId, actor.id, i.channel_id, i.message.id);
    // The offer is the presser's: a forwarded or guessed id finds no offer of theirs.
    if (!declineOffer(core.storage, sessionId, actor.id, now))
      return offerEnded(sql, sessionId, actor.id, dm);
    sql.exec(
      "UPDATE offer_messages SET edited_at = ? WHERE session_id = ? AND user_id = ?",
      now,
      sessionId,
      actor.id,
    );
    return {
      type: 7,
      data: {
        flags: ((i.message?.flags ?? 0) & ~64) | COMPONENTS_V2,
        components: swapOffer(
          i.message?.components ?? [],
          sql,
          sessionId,
          actor.id,
          "declined",
          dm,
        ),
      },
    };
  });
}

/**
 * Edits delivered offer DMs whose offer has ended: the offer container goes, or
 * becomes Reserved. A message that is gone or already clean is done; a failure
 * retries on the next tick, and five failures give up.
 */
export async function editEndedOffers(core: Core) {
  const token = core.env?.DISCORD_BOT_TOKEN;
  const sql = core.storage.sql;
  const done = (row: { session_id: string; user_id: string }) =>
    sql.exec(
      "UPDATE offer_messages SET edited_at = ? WHERE session_id = ? AND user_id = ?",
      Math.floor(Date.now() / 1000),
      row.session_id,
      row.user_id,
    );
  for (const row of pendingEdits(sql, 5)) {
    if ((core.storage.kv.get<number>("discord-hold") ?? 0) > Date.now()) return;
    try {
      const path = `/channels/${row.channel_id}/messages/${row.message_id}`;
      const current = await discordRequest<{ components?: Component[] }>(
        "GET",
        path,
        undefined,
        token,
      );
      const components = current?.components ?? [];
      if (hasOffer(components, row.session_id))
        await discordRequest(
          "PATCH",
          path,
          {
            flags: COMPONENTS_V2,
            components: swapOffer(
              components,
              sql,
              row.session_id,
              row.user_id,
              row.outcome,
              true,
            ),
          },
          token,
        );
      done(row);
    } catch (error) {
      if (error instanceof DiscordError && error.status === 429) return;
      if (
        (error instanceof DiscordError && [403, 404].includes(error.status)) ||
        row.attempts >= 4
      )
        done(row);
      else
        sql.exec(
          "UPDATE offer_messages SET attempts = attempts + 1 WHERE session_id = ? AND user_id = ?",
          row.session_id,
          row.user_id,
        );
    }
  }
}

/**
 * Edits the offer out of private confirmations through their interaction
 * token: when the offer ended, or at 13 minutes while it is still open (the
 * token dies at 15; the offer lives on as a DM or expires). A failure retries
 * on the next tick, and five failures give up.
 */
export async function editEphemeralOffers(core: Core) {
  const sql = core.storage.sql;
  const done = (row: { session_id: string; user_id: string }) =>
    sql.exec(
      "UPDATE offer_tokens SET edited_at = ? WHERE session_id = ? AND user_id = ?",
      Math.floor(Date.now() / 1000),
      row.session_id,
      row.user_id,
    );
  for (const row of pendingTokenEdits(sql, Math.floor(Date.now() / 1000), 5)) {
    if ((core.storage.kv.get<number>("discord-hold") ?? 0) > Date.now()) return;
    try {
      const path = `/webhooks/${row.application_id}/${row.token}/messages/@original`;
      const current = await discordRequest<{ components?: Component[] }>(
        "GET",
        path,
      );
      const components = current?.components ?? [];
      if (hasOffer(components, row.session_id))
        await discordRequest("PATCH", path, {
          flags: COMPONENTS_V2,
          components: swapOffer(
            components,
            sql,
            row.session_id,
            row.user_id,
            row.outcome ?? "expired",
            false,
          ),
        });
      done(row);
    } catch (error) {
      if (error instanceof DiscordError && error.status === 429) return;
      if (
        (error instanceof DiscordError &&
          [401, 403, 404].includes(error.status)) ||
        row.attempts >= 4
      )
        done(row);
      else
        sql.exec(
          "UPDATE offer_tokens SET attempts = attempts + 1 WHERE session_id = ? AND user_id = ?",
          row.session_id,
          row.user_id,
        );
    }
  }
}

/** Preserve the current offer or booking on the same player's original DM. */
export function keepDmOffer(
  message: Message,
  storage: DurableObjectStorage,
  guildId: string,
  userId: string,
  messageId: string,
) {
  if (!offersOn(storage)) return message;
  const prior = storage.sql
    .exec<{ session_id: string; outcome: string | null }>(
      `SELECT m.session_id, o.outcome FROM offer_messages m JOIN sharpen_offers o ON o.session_id = m.session_id AND o.user_id = m.user_id
       WHERE m.message_id = ? AND m.user_id = ? AND (o.outcome IS NULL OR (o.outcome = 'reserved' AND EXISTS (
         SELECT 1 FROM reservations r WHERE r.session_id=m.session_id AND r.user_id=m.user_id)))`,
      messageId,
      userId,
    )
    .toArray()[0];
  if (!prior) return message;
  const offer =
    prior.outcome === "reserved"
      ? reservedMessage(storage.sql, prior.session_id, userId, true)
      : offerFor(storage.sql, guildId, prior.session_id, userId);
  return appendOffer(message, offer);
}

function appendOffer(message: Message, offer: Message | null): Message {
  return offer
    ? {
        ...message,
        components: [
          ...(message.components ?? []),
          ...(offer.components ?? []),
        ],
      }
    : message;
}

/**
 * A message with the member's sharpening offer as its second container. A new offer
 * from this answer shows; in a DM, an offer already shown in this message stays
 * while it is open, so Running Late and Note keep it.
 */
export function withOffer(
  message: Message,
  context: TeamContext,
  shown: ShownOffer | null,
  now: number,
): Message {
  const { core, i, actor, dm } = context;
  const sql = core.storage.sql;
  const guildId = dm ? context.i.data?.custom_id?.split(":")[2] : undefined;
  const sessionId = shown?.sessionId;
  if (dm && shown) {
    offerShownInDm(core.storage, shown.sessionId, actor.id, now);
    if (i.message?.id && i.channel_id)
      recordOfferMessage(
        sql,
        shown.sessionId,
        actor.id,
        i.channel_id,
        i.message.id,
      );
  } else if (dm && i.message?.id && guildId)
    return keepDmOffer(message, core.storage, guildId, actor.id, i.message.id);
  if (!dm && shown && i.application_id && i.token)
    recordOfferToken(
      sql,
      shown.sessionId,
      actor.id,
      i.application_id,
      i.token,
      now,
    );
  const offer = sessionId ? offerFor(sql, guildId, sessionId, actor.id) : null;
  return appendOffer(message, offer);
}

/** The Reserved container as a whole message, for the card that confirmed it. */
export const reservedMessage = (
  sql: Sql,
  sessionId: string,
  userId: string,
  dm: boolean,
): Message =>
  ({
    flags: COMPONENTS_V2,
    components: [reservedContainer(sql, sessionId, userId, dm)],
    allowed_mentions: { parse: [] },
  }) as Message;
