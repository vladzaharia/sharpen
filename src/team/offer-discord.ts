import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { freeSlots, offersOn } from "../core/offers";
import { DiscordError, discordRequest } from "../discord";
import { line, press, row } from "../discord/parts";
import { COMPONENTS_V2 } from "../discord-layout";
import { privateMessage } from "../discord-ui";
import type { SessionConfig } from "../model";
import type { Message } from "../protocol";
import {
  cancelledTail,
  endedTail,
  overTail,
  reservedTail,
} from "../sharpening/discord-slot";
import type { TeamContext } from "./discord";
import {
  declineOffer,
  lastSlotEnd,
  offerFor,
  offerShownInDm,
  offerZone,
  pendingEdits,
  pendingTokenEdits,
  recordOfferMessage,
  recordOfferToken,
  type ShownOffer,
  sessionConfig,
  targetSession,
} from "./offer-store";

type Sql = Pick<SqlStorage, "exec">;
type Component = { type: number; components?: unknown[] };

/** Where the offer, or the reservation it became, stands among a message's components: its line, its words, its buttons. */
function span(
  components: Component[],
  sessionId: string,
  action: "no-thanks" | "cancel",
): [from: number, to: number] | undefined {
  const at = components.findIndex(
    // The container is how offers sent before looked.
    (c) =>
      (c.type === 1 || c.type === 17) &&
      new RegExp(
        `${sessionId}:${action}"${action === "cancel" ? `|sharpen:cancel:${sessionId}"` : ""}`,
      ).test(JSON.stringify(c)),
  );
  if (at < 0) return undefined;
  let from = at;
  if (components[at]?.type === 1 && components[from - 1]?.type === 10) from--;
  if (from < at && components[from - 1]?.type === 14) from--;
  return [from, at + 1];
}
/** Whether a message still carries the open offer. */
export const hasOffer = (components: Component[], sessionId: string) =>
  !!span(components, sessionId, "no-thanks");
/** The parts under what stands before them, with a line between. */
const under = (before: Component[], parts: Component[]) =>
  before.length && before.at(-1)?.type !== 14 ? [line, ...parts] : parts;

/** The reservation, in words, as the offer's replacement. */
function reservedParts(
  sql: Sql,
  sessionId: string,
  userId: string,
  dm: boolean,
): Component[] {
  const config = sessionConfig(sql, sessionId);
  const booking = sql
    .exec<{ slot: number; hollow_id: string; hollow_change: number }>(
      "SELECT slot, hollow_id, hollow_change FROM reservations WHERE session_id = ? AND user_id = ?",
      sessionId,
      userId,
    )
    .toArray()[0];
  return config && booking
    ? reservedTail(config, booking, offerZone(sql, sessionId), dm)
    : endedTail(config, false, dm);
}

/** The DM's reservation swapped for its cancellation, the rest of the message kept. */
export function cancelledInDm(
  components: Component[],
  sql: Sql,
  sessionId: string,
  booking: { slot: number; hollow_change?: number },
): Component[] {
  const config = sessionConfig(sql, sessionId);
  const at = span(components, sessionId, "cancel");
  if (!at || !config) return components;
  const before = components.slice(0, at[0]);
  return [
    ...before,
    ...under(before, cancelledTail(config, booking, offerZone(sql, sessionId))),
    ...components.slice(at[1]),
  ];
}

/** A message with its offer taken out, or swapped where there is something to say: a slot, a full or a cancelled session. */
export function swapOffer(
  components: Component[],
  sql: Sql,
  sessionId: string,
  userId: string,
  outcome: string,
  dm: boolean,
  guildId?: string,
): Component[] {
  const config = sessionConfig(sql, sessionId);
  const zone = offerZone(sql, sessionId);
  const [from, to] = span(components, sessionId, "no-thanks") ?? [
    components.length,
    components.length,
  ];
  const before = components.slice(0, from);
  const after = components.slice(to);
  const told =
    outcome === "reserved"
      ? reservedParts(sql, sessionId, userId, dm)
      : outcome === "full" && config
        ? overTail(config, "full", zone, dm)
        : outcome === "withdrawn" && config?.cancelled
          ? overTail(config, "cancelled", zone, dm)
          : [];
  if (!told.length && !before.length && !after.length)
    return endedTail(config, !!config && freeSlots(sql, config) > 0, dm);
  const kept = [
    ...before,
    ...(told.length ? under(before, told) : []),
    ...after,
  ];
  // The answer stood over the offer's two buttons alone: without them it still leads on.
  return /"type":2\b/.test(JSON.stringify(kept))
    ? kept
    : [
        ...kept,
        row([
          press(
            "next",
            dm && guildId ? `tm:dm:${guildId}:-:next` : "tm:me:-:next",
          ),
        ]),
      ];
}

/** The reply to a press on an offer that is over: the slot he has, or that he has none. */
export function offerEnded(
  sql: Sql,
  sessionId: string,
  userId: string,
  dm: boolean,
  guildId?: string,
) {
  const reserved =
    sql
      .exec(
        "SELECT 1 FROM reservations WHERE session_id = ? AND user_id = ?",
        sessionId,
        userId,
      )
      .toArray().length > 0;
  const config = sessionConfig(sql, sessionId);
  return privateMessage(
    whole(
      reserved
        ? reservedParts(sql, sessionId, userId, dm)
        : endedTail(
            config,
            !!config && freeSlots(sql, config) > 0,
            dm,
            guildId,
          ),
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
      return offerEnded(
        sql,
        sessionId,
        actor.id,
        dm,
        core.storage.kv.get<string>("guild-id"),
      );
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
          core.storage.kv.get<string>("guild-id"),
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
              core.storage.kv.get<string>("guild-id"),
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

/** The offer under a message; where the ways to the other pages stand last, it goes before them. */
function appendOffer(message: Message, offer: Message | null): Message {
  if (!offer) return message;
  const parts = message.components ?? [];
  const ways =
    parts.at(-2)?.type === 14 &&
    JSON.stringify(parts.at(-1)).includes('"label":"Calendar"')
      ? parts.length - 2
      : parts.length;
  const before = parts.slice(0, ways);
  return {
    ...message,
    components: [
      ...before,
      ...under(before, offer.components ?? []),
      ...parts.slice(ways),
    ] as Message["components"],
  };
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

type Night = { id: string; starts_at: number; time_zone: string };
/** What a game's sharpening still has to say to him: his slot, the open offer, or its cancellation. */
function standingParts(
  context: TeamContext,
  game: Night,
  now: number,
): Component[] | undefined {
  const { core, actor, dm } = context;
  const sql = core.storage.sql;
  const booked = sql
    .exec<{
      slot: number;
      hollow_id: string;
      hollow_change: number;
      config: string;
    }>(
      "SELECT r.slot, r.hollow_id, r.hollow_change, s.config FROM reservations r JOIN sessions s ON s.id = r.session_id WHERE r.user_id = ? AND r.completed_at IS NULL",
      actor.id,
    )
    .toArray()
    .map((row) => ({ row, config: JSON.parse(row.config) as SessionConfig }))
    .filter((one) => !one.config.cancelled && lastSlotEnd(one.config) > now);
  const before = targetSession(
    booked.map((one) => one.config),
    game,
  );
  const mine = booked.find((one) => one.config === before);
  if (mine) return reservedTail(mine.config, mine.row, game.time_zone, dm);
  const offer = sql
    .exec<{ session_id: string; outcome: string | null; expires_at: number }>(
      "SELECT session_id, outcome, expires_at FROM sharpen_offers WHERE user_id = ? AND game_id = ? ORDER BY outcome IS 'withdrawn', shown_at DESC",
      actor.id,
      game.id,
    )
    .toArray()[0];
  const config = offer && sessionConfig(sql, offer.session_id);
  if (!config || lastSlotEnd(config) <= now) return undefined;
  if (config.cancelled)
    return offer.outcome === "declined" || offer.outcome === "expired"
      ? undefined
      : overTail(config, "cancelled", game.time_zone, dm);
  if (offer.outcome || offer.expires_at <= now) return undefined;
  if (!freeSlots(sql, config))
    return overTail(config, "full", game.time_zone, dm);
  const guildId = dm ? core.storage.kv.get<string>("guild-id") : undefined;
  return offerFor(sql, guildId, offer.session_id, actor.id)?.components;
}

/**
 * A message about these games with their sharpening under it: the offer this
 * press made, or else what stands for the first of them that has any.
 */
export function withSharpening(
  message: Message,
  context: TeamContext,
  games: readonly (Night | undefined)[],
  fresh: ShownOffer | null,
  now: number,
): Message {
  if (!offersOn(context.core.storage)) return message;
  if (fresh) return withOffer(message, context, fresh, now);
  for (const game of games) {
    const parts = game && standingParts(context, game, now);
    if (parts) return appendOffer(message, whole(parts));
  }
  return message;
}

const whole = (components: Component[]) =>
  ({
    flags: COMPONENTS_V2,
    components,
    allowed_mentions: { parse: [] },
  }) as Message;
/** The reservation as a whole message, for the card that confirmed it. */
export const reservedMessage = (
  sql: Sql,
  sessionId: string,
  userId: string,
  dm: boolean,
): Message => whole(reservedParts(sql, sessionId, userId, dm));
