import {
  counted,
  HOLLOW_CHANGE_DETAIL,
  HOLLOW_CHANGE_ORDER,
  HOLLOW_CHANGE_RULE,
  NO_RESERVATION,
  SHARPENING_OFF,
} from "../copy";
import { runMutation } from "../core/ledger";
import type { Post } from "../core/module";
import { closeOfferOnReservation, endOffers } from "../core/offers";
import { says } from "../discord/refusals";
import { COMPONENTS_V2 } from "../discord-layout";
import { profileMessage, registrationModal } from "../discord-profiles";
import { requestsMessage } from "../discord-requests";
import {
  hollowModal,
  modalValue,
  privateMessage,
  privateReply,
  renderPanel,
  richMessage,
} from "../discord-ui";
import { hollowWords, textEmoji } from "../emojis";
import type { HollowStock } from "../hollows";
import { bookable, HOLLOW_CATALOG, hollowImage, hollowLabel } from "../hollows";
import {
  cancelButton,
  InputError,
  phase,
  type Reservation,
  renderSession,
  reservationCard,
  type SessionConfig,
} from "../model";
import type { Membership } from "../player/registration";
import type { Profiles } from "../profiles";
import type { Interaction, Message } from "../protocol";
import { sessionListed } from "../session-listing";
import { sessionStatus } from "../session-state";
import type { Settings } from "../settings";
import { type Actor, canSchedule, isOperator } from "../settings";
import { teamBroken, teamOn } from "../team/discord-controls";
import { DM_ID, dmRows } from "../team/dm";
import {
  cancelledInDm,
  hasOffer,
  offerEnded,
  reservedMessage,
  swapOffer,
} from "../team/offer-discord";
import { recordOfferMessage } from "../team/offer-store";

/** How long Discord accepts a reply to an interaction. */
export const TOKEN_MS = 14 * 60 * 1000;
function reportedCut(answer: string | undefined, requested: string) {
  if (answer === "same") return requested;
  if (answer === "change") return null;
  if (answer && HOLLOW_CATALOG.some((ring) => ring.id === answer))
    return answer;
  throw new InputError("Choose the hollow on your skates.");
}

export type RequestRow = {
  user_id: string;
  hollow_id: string;
  note: string;
  created_at: number;
  name: string;
};

export type PlayerHost = {
  storage: DurableObjectStorage;
  profiles: Profiles;
  viewable: ReadonlySet<string> | undefined;
  stock(): HollowStock[];
  settings(): Settings;
  config(id: string): SessionConfig | undefined;
  bookings(id: string): Reservation[];
  record(
    kind: string,
    config: SessionConfig,
    userId: string,
    hollow: string,
  ): void;
  dirty(id: string): void;
  respond(i: Interaction, response: Message): object;
  queue(i: Interaction, response: Message): object;
  escape(value: string): string;
  sharpeningOn(): boolean;
  serverIdOrNull(): string | null;
  operator(actor: Actor): void;
  requestRows(userId?: string): RequestRow[];
  requestHollow(
    userId: string,
    hollow: string | undefined,
    note: string,
  ): string;
  withdrawRequest(userId: string, hollow: string): void;
  registrationTeams(actor: Actor): Membership[];
  release(config: SessionConfig, booking: Reservation): void;
  postUrl(config: SessionConfig): string | undefined;
};

/**
 * What a player does with sharpening in Discord: see a session, reserve with
 * the hollow form, cancel, ask for a hollow, and answer an offer.
 */
export function playerRoute(
  h: PlayerHost,
  i: Interaction,
  actor: Actor,
): object | undefined {
  const custom = i.data?.custom_id ?? "";
  const pendingAction =
    /^sharpen:(confirm-hollow|revise-hollow):(\d{17,20})$/.exec(custom);
  if (i.type === 3 && pendingAction) {
    const pending = h.storage.sql
      .exec<{
        user_id: string;
        session_id: string;
        hollow_id: string;
        current_confirmation: string | null;
        expires_at: number;
      }>("SELECT * FROM pending_bookings WHERE id=?", pendingAction[2])
      .toArray()[0];
    if (
      !pending ||
      pending.user_id !== actor.id ||
      pending.expires_at <= Date.now()
    )
      throw new InputError(
        "That confirmation expired. Reserve again.",
        undefined,
        "Confirmation expired",
      );
    const config = h.config(pending.session_id);
    if (!config || config.guildId !== i.guild_id)
      throw new InputError("Session not found.");
    canBook(h, config, actor, true);
    const profile = h.profiles.read(actor.id);
    if (pendingAction[1] === "revise-hollow") {
      h.storage.sql.exec(
        "DELETE FROM pending_bookings WHERE id=?",
        pendingAction[2],
      );
      return hollowModal(
        `sharpen:book:${config.id}`,
        "Reserve slot",
        h.stock(),
        "book",
        profile.current_hollow ?? pending.hollow_id,
        profile.current_hollow,
      );
    }
    const message = reserve(
      h,
      config,
      actor,
      pending.hollow_id,
      pending.current_confirmation ?? undefined,
      true,
      true,
    );
    h.storage.sql.exec(
      "DELETE FROM pending_bookings WHERE id=?",
      pendingAction[2],
    );
    return h.respond(i, message);
  }
  if (i.type === 3 && custom === "profile:reservation") {
    const config = h.config(i.data?.values?.[0] ?? "");
    const own = config
      ? h.bookings(config.id).find((r) => r.user_id === actor.id)
      : undefined;
    if (!config || config.guildId !== i.guild_id || !own)
      throw new InputError(
        "You don’t have a reservation for this session.",
        undefined,
        "No reservation for this session",
      );
    const card = reservationCard(config, own, h.postUrl(config));
    return privateMessage(card, i);
  }
  const requestStart = i.type === 3 && custom === "hollows:request";
  if (requestStart && !h.profiles.read(actor.id).registered_at)
    return registrationModal(
      h.profiles.read(actor.id),
      "request",
      h.profiles.teams(),
      h.registrationTeams(actor),
    );
  if (
    i.type === 3 &&
    ["hollows:my-request", "hollows:review"].includes(custom)
  ) {
    const review = custom === "hollows:review";
    if (review) h.operator(actor);
    const message = requestsMessage(
      h.requestRows(review ? undefined : actor.id),
      review,
      i.data?.values?.[0],
    );
    return privateMessage(message, i);
  }
  const requestPage = /^hollows:review-page:([a-z0-9_-]+):(\d{1,3})$/.exec(
    custom,
  );
  if (i.type === 3 && requestPage) {
    h.operator(actor);
    const message = requestsMessage(
      h.requestRows(),
      true,
      requestPage[1],
      Number(requestPage[2]),
    );
    return privateMessage(message, i);
  }
  const withdraw = /^hollows:withdraw:([a-z0-9_-]+)$/.exec(custom);
  if (i.type === 3 && withdraw) {
    h.withdrawRequest(actor.id, withdraw[1] ?? "");
    return h.queue(i, requestsMessage(h.requestRows(actor.id)));
  }
  if (i.type === 3 && custom === "sharpen:upcoming") {
    const sessions = h.storage.sql
      .exec<{ config: string; message_id: string | null; active: number }>(
        "SELECT config, message_id, posts.active FROM sessions JOIN posts ON sessions.id = posts.id WHERE posts.active = 1 AND json_extract(config, '$.startsAt') > ? AND COALESCE(json_extract(config, '$.cancelled'), 0) = 0 ORDER BY json_extract(config, '$.startsAt')",
        Math.floor(Date.now() / 1000),
      )
      .toArray()
      .filter((s) => h.viewable?.has(JSON.parse(s.config).channelId))
      .slice(0, 10);
    const choices = sessions.filter((s) =>
      sessionListed(s, JSON.parse(s.config).channelId, h.viewable ?? new Set()),
    );
    const components: import("../protocol").MessageRows = [];
    if (choices.length)
      components.push({
        type: 1,
        components: [
          {
            type: 3,
            custom_id: "sharpen:choose-session",
            placeholder: "Choose a session",
            options: choices.map((s) => {
              const config: SessionConfig = JSON.parse(s.config);
              return {
                label: config.description.slice(0, 100),
                value: config.id,
                description: new Date(config.startsAt * 1000).toLocaleString(
                  "en-US",
                  {
                    timeZone: h.settings().timeZone,
                    dateStyle: "short",
                    timeStyle: "short",
                  },
                ),
              };
            }),
          },
        ],
      });
    components.push({
      type: 1,
      components: canSchedule(actor, h.settings(), h.sharpeningOn())
        ? [
            {
              type: 2,
              style: 1,
              label: "Create session",
              custom_id: "sharpen:new",
            },
          ]
        : [
            {
              type: 2,
              style: 2,
              label: "My profile",
              custom_id: "profile:view",
            },
          ],
    });
    return privateMessage(
      richMessage(
        "Upcoming sessions",
        sessions.length
          ? sessions.map((s) => {
              const config: SessionConfig = JSON.parse(s.config);
              return `${s.message_id ? `[${h.escape(config.description)}](https://discord.com/channels/${config.guildId}/${config.channelId}/${s.message_id})` : h.escape(config.description)} · Starts <t:${config.startsAt}:f>${s.message_id ? ` · ${counted(config.capacity - h.bookings(config.id).length, "slot")} left` : config.publishAt ? ` · Posts <t:${config.publishAt}:R>` : ""}`;
            })
          : ["No upcoming sessions"],
        components,
      ),
    );
  }
  if (i.type === 3 && custom === "sharpen:choose-session") {
    const id = i.data?.values?.[0];
    const post = h.storage.sql
      .exec<Post>(
        "SELECT * FROM posts WHERE id = ? AND message_id IS NOT NULL AND active = 1",
        id ?? "",
      )
      .toArray()[0];
    const listed = post && h.config(post.id);
    if (
      !post ||
      !listed ||
      !sessionListed(post, listed.channelId, h.viewable ?? new Set())
    )
      throw new InputError("This session is no longer available.");
    return playerRoute(
      h,
      { ...i, data: { custom_id: `sharpen:view:${post.id}` } },
      actor,
    );
  }
  if (i.data?.custom_id === "hollows:request")
    return hollowModal(
      "hollows:request-submit",
      "Request a hollow",
      h.stock(),
      "request",
    );
  if (i.type === 3 && custom === "hollows:list")
    return privateMessage(renderPanel(h.stock()));
  if (i.type === 3 && custom === "hollows:mine")
    return privateMessage(requestsMessage(h.requestRows(actor.id)));
  if (i.type === 5 && custom === "hollows:request-submit") {
    if (!h.profiles.read(actor.id).registered_at)
      return privateMessage(
        profileMessage(h.profiles.read(actor.id), "request"),
      );
    const hollow = h.requestHollow(
      actor.id,
      modalValue(i, "hollow")?.values?.[0],
      modalValue(i, "note")?.value ?? "",
    );
    return h.queue(i, requestsMessage(h.requestRows(actor.id), false, hollow));
  }
  const match =
    /^sharpen:(view|reserve|change|book|cancel):([a-zA-Z0-9-]{1,40})(?::(\d{17,20}|\d{1,2}))?(?::e(\d{1,9}))?(?::(w|\d{1,2}))?$/.exec(
      custom,
    );
  if (!match) return undefined;
  const config = h.config(match[2] ?? "");
  const action = match[1];
  if (!config || config.guildId !== i.guild_id)
    throw new InputError("This session is no longer available.");
  if (config.channelId !== i.channel_id && !h.viewable?.has(config.channelId))
    throw new InputError("This session is no longer available.");
  if (i.type === 3 && action === "view") {
    const view = renderSession(
      config,
      h.bookings(config.id),
      Math.floor(Date.now() / 1000),
      h.stock(),
      config.channelId === i.channel_id &&
        (actor.id === config.creatorId ||
          isOperator(actor, h.settings(), h.sharpeningOn())),
    );
    return privateMessage(view, i);
  }
  const own = h.bookings(config.id).find((r) => r.user_id === actor.id);
  if (i.type === 3 && action === "reserve" && own)
    return privateMessage(reservationCard(config, own, h.postUrl(config)));
  if (i.type === 3 && (action === "reserve" || action === "change")) {
    canBook(h, config, actor, action === "change");
    if (!h.profiles.read(actor.id).registered_at)
      return registrationModal(
        h.profiles.read(actor.id),
        `reserve:${config.id}`,
        h.profiles.teams(),
        h.registrationTeams(actor),
      );
    return hollowModal(
      `sharpen:book:${config.id}`,
      "Reserve slot",
      h.stock(),
      "book",
      h.profiles.read(actor.id).preferred_hollow ?? undefined,
      h.profiles.read(actor.id).current_hollow,
    );
  }
  if (i.type === 5 && action === "book") {
    try {
      canBook(h, config, actor, true);
      if (!h.profiles.read(actor.id).registered_at)
        return privateMessage(
          profileMessage(h.profiles.read(actor.id), `reserve:${config.id}`),
        );
      const hollow = modalValue(i, "hollow")?.values?.[0] ?? "";
      const current = modalValue(i, "current_hollow")?.values?.[0];
      const profile = h.profiles.read(actor.id);
      if (!h.stock().some((h) => h.id === hollow && bookable(h)))
        throw new InputError("Choose an available hollow.");
      const baseline = profile.current_hollow ?? reportedCut(current, hollow);
      if (baseline !== hollow) {
        h.storage.sql.exec(
          "INSERT INTO pending_bookings VALUES (?, ?, ?, ?, ?, ?)",
          i.id,
          actor.id,
          config.id,
          hollow,
          current ?? null,
          Date.now() + TOKEN_MS,
        );
        return h.respond(
          i,
          richMessage(
            "Confirm hollow change",
            [
              `${baseline ? hollowWords(baseline) : "Hollow on skates unknown"} ${textEmoji("next")} ${hollowWords(hollow)}`,
              HOLLOW_CHANGE_DETAIL,
            ],
            [
              {
                type: 1,
                components: [
                  {
                    type: 2,
                    style: 1,
                    label: "Confirm reservation",
                    custom_id: `sharpen:confirm-hollow:${i.id}`,
                  },
                  {
                    type: 2,
                    style: 2,
                    label: "Go back",
                    custom_id: `sharpen:revise-hollow:${i.id}`,
                  },
                ],
              },
            ],
          ),
        );
      }
      const message = reserve(h, config, actor, hollow, current, false, true);
      return h.respond(i, inOffer(h, i, config.id, actor.id, message, false));
    } catch (error) {
      const full = fullOffer(h, i, actor, config.id, error, false);
      if (!full) throw error;
      return h.respond(i, full);
    }
  }
  if (i.type === 3 && action === "cancel")
    return h.respond(i, cancel(h, config, actor.id));
  return undefined;
}
/** A Reserve Slot answer inside an offer message keeps the rest of that message and swaps only the offer for the reservation. */
function inOffer(
  h: PlayerHost,
  i: Interaction,
  sessionId: string,
  userId: string,
  message: Message,
  dm: boolean,
): Message {
  const components = i.message?.components;
  if (!components || !hasOffer(components, sessionId)) return message;
  return {
    ...message,
    flags: (message.flags ?? i.message?.flags ?? 0) & ~64,
    components: swapOffer(
      components,
      h.storage.sql,
      sessionId,
      userId,
      "reserved",
      dm,
    ),
  } as Message;
}
/**
 * Reserve Slot from an offer DM: the same hollow modal and `reserve()` as the
 * server, closing the offer as reserved in this transaction. Undefined for
 * any other press.
 */
export function dmReserve(
  h: PlayerHost,
  i: Interaction,
  actor: Actor,
  guildId: string,
): object | undefined {
  const match = DM_ID.exec(i.data?.custom_id ?? "");
  // Go Back on the confirmation reopens the form, as Reserve does; it has its own action so its emoji is its own.
  const action =
    match?.[3] === "revise-hollow" ? "reserve" : (match?.[3] ?? "");
  if (
    !["reserve", "reserve-submit", "reserve-confirm", "cancel"].includes(action)
  )
    return undefined;
  const core = { storage: h.storage };
  if (teamBroken(core) || !teamOn(core)) return undefined;
  // An offer's Reserve is a booking: refused while Sharpening is off, with the web app as its control.
  if (!h.sharpeningOn()) return privateReply(SHARPENING_OFF, dmRows());
  const sql = h.storage.sql;
  if (action === "cancel") {
    const config = h.config(match?.[2] ?? "");
    if (!config || config.guildId !== guildId)
      throw new InputError("This session is no longer available.");
    return runMutation(h.storage, "mutations", `tm-int:${i.id}`, () => {
      cancel(h, config, actor.id);
      return {
        type: 7,
        data: {
          flags: ((i.message?.flags ?? 0) & ~64) | COMPONENTS_V2,
          components: cancelledInDm(
            i.message?.components ?? [],
            sql,
            config.id,
          ),
        },
      };
    });
  }
  // A redelivered submit replays its first answer, even once the offer it closed is over.
  const replay = sql
    .exec<{ result: string }>(
      "SELECT result FROM mutations WHERE id = ?",
      `tm-int:${i.id}`,
    )
    .toArray()[0];
  if (replay) return JSON.parse(replay.result);
  const confirming = action === "reserve-confirm";
  const pending = confirming
    ? sql
        .exec<{
          user_id: string;
          session_id: string;
          hollow_id: string;
          current_confirmation: string | null;
          expires_at: number;
        }>("SELECT * FROM pending_bookings WHERE id = ?", match?.[2] ?? "")
        .toArray()[0]
    : undefined;
  if (
    confirming &&
    (!pending ||
      pending.user_id !== actor.id ||
      pending.expires_at <= Date.now())
  )
    throw new InputError(
      "That confirmation expired. Reserve again.",
      undefined,
      "Confirmation expired",
    );
  const sessionId = pending?.session_id ?? match?.[2] ?? "";
  const config = h.config(sessionId);
  // The offer is the presser's own: a forwarded or guessed id finds none of theirs.
  if (
    !config ||
    config.guildId !== guildId ||
    !sql
      .exec(
        "SELECT 1 FROM sharpen_offers WHERE session_id = ? AND user_id = ? AND outcome IS NULL",
        sessionId,
        actor.id,
      )
      .toArray().length
  )
    return offerEnded(sql, sessionId, actor.id, true);
  // Only a press on the offer message itself says where the offer is; a confirmation or Go Back is another message.
  const onOffer = hasOffer(i.message?.components ?? [], sessionId);
  if (onOffer && i.message?.id && i.channel_id)
    recordOfferMessage(sql, sessionId, actor.id, i.channel_id, i.message.id);
  try {
    return dmReserveOpen(
      h,
      i,
      actor,
      guildId,
      config,
      sessionId,
      action,
      match?.[2] ?? "",
      pending,
      confirming,
      onOffer,
    );
  } catch (error) {
    const full = fullOffer(h, i, actor, sessionId, error, true);
    if (!full) throw error;
    return { type: 7, data: full };
  }
}
function dmReserveOpen(
  h: PlayerHost,
  i: Interaction,
  actor: Actor,
  guildId: string,
  config: SessionConfig,
  sessionId: string,
  action: string,
  pendingId: string,
  pending:
    | { hollow_id: string; current_confirmation: string | null }
    | undefined,
  confirming: boolean,
  onOffer: boolean,
): object {
  const sql = h.storage.sql;
  const here = `tm:dm:${guildId}:${sessionId}`;
  const profile = h.profiles.read(actor.id);
  canBook(h, config, actor, false);
  if (!profile.registered_at)
    throw new InputError("Open Sharpen to finish your profile.");
  if (action === "reserve")
    return hollowModal(
      `${here}:reserve-submit`,
      "Reserve slot",
      h.stock(),
      "book",
      profile.preferred_hollow ?? undefined,
      profile.current_hollow,
    );
  return runMutation(h.storage, "mutations", `tm-int:${i.id}`, () => {
    const finish = (message: Message) => {
      // The offer message itself was replaced; otherwise the tick edits it.
      if (onOffer)
        sql.exec(
          "UPDATE offer_messages SET edited_at = ? WHERE session_id = ? AND user_id = ?",
          Math.floor(Date.now() / 1000),
          sessionId,
          actor.id,
        );
      return {
        type: 7,
        data: confirming
          ? message
          : inOffer(h, i, sessionId, actor.id, message, true),
      };
    };
    if (pending) {
      reserve(
        h,
        config,
        actor,
        pending.hollow_id,
        pending.current_confirmation ?? undefined,
        true,
        false,
      );
      sql.exec("DELETE FROM pending_bookings WHERE id = ?", pendingId);
      return finish(reservedMessage(sql, sessionId, actor.id, true));
    }
    const hollow = modalValue(i, "hollow")?.values?.[0] ?? "";
    const current = modalValue(i, "current_hollow")?.values?.[0];
    if (!h.stock().some((h) => h.id === hollow && bookable(h)))
      throw new InputError("Choose an available hollow.");
    const baseline = profile.current_hollow ?? reportedCut(current, hollow);
    if (baseline !== hollow) {
      sql.exec(
        "INSERT INTO pending_bookings VALUES (?, ?, ?, ?, ?, ?)",
        i.id,
        actor.id,
        sessionId,
        hollow,
        current ?? null,
        Date.now() + TOKEN_MS,
      );
      return {
        type: 4,
        data: richMessage(
          "Confirm hollow change",
          [
            `${baseline ? hollowWords(baseline) : "Hollow on skates unknown"} ${textEmoji("next")} ${hollowWords(hollow)}`,
            HOLLOW_CHANGE_DETAIL,
          ],
          [
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 1,
                  label: "Confirm reservation",
                  custom_id: `tm:dm:${guildId}:${i.id}:reserve-confirm`,
                },
                {
                  type: 2,
                  style: 2,
                  label: "Go back",
                  custom_id: `${here}:revise-hollow`,
                },
              ],
            },
          ],
        ),
      };
    }
    reserve(h, config, actor, hollow, current, false, false);
    return finish(reservedMessage(sql, sessionId, actor.id, true));
  });
}
/**
 * A Reserve Slot submit that finds the session full ends the member's own
 * offer as expired (8.10) and answers with the offer swapped for Session full.
 * Undefined when the refusal is anything else.
 */
function fullOffer(
  h: PlayerHost,
  i: Interaction,
  actor: Actor,
  sessionId: string,
  error: unknown,
  dm: boolean,
): Message | undefined {
  if (
    !(error instanceof InputError) ||
    error.message !== "This session is full."
  )
    return undefined;
  const sql = h.storage.sql;
  const open = sql
    .exec<{ session_id: string; user_id: string }>(
      "SELECT session_id, user_id FROM sharpen_offers WHERE session_id = ? AND user_id = ? AND outcome IS NULL",
      sessionId,
      actor.id,
    )
    .toArray();
  if (!open.length) return undefined;
  endOffers(sql, open, "expired");
  const components = i.message?.components ?? [];
  if (hasOffer(components, sessionId))
    sql.exec(
      "UPDATE offer_messages SET edited_at = ? WHERE session_id = ? AND user_id = ?",
      Math.floor(Date.now() / 1000),
      sessionId,
      actor.id,
    );
  return {
    flags: ((i.message?.flags ?? 0) & ~64) | COMPONENTS_V2,
    components: swapOffer(components, sql, sessionId, actor.id, "full", dm),
  } as Message;
}
export function canBook(
  h: PlayerHost,
  config: SessionConfig,
  actor: Actor,
  replacing = false,
): void {
  if (sessionStatus(config) === "complete")
    throw new InputError(
      "Session complete. Reservations are closed.",
      undefined,
      "Session over",
    );
  const everyone = h.serverIdOrNull() ?? "";
  if (
    config.bookingRoleId &&
    config.bookingRoleId !== everyone &&
    !actor.roles.includes(config.bookingRoleId)
  )
    throw new InputError(
      `Booking is restricted to <@&${config.bookingRoleId}>.`,
      undefined,
      says("role_only", { role: config.bookingRoleId }),
    );
  const now = Math.floor(Date.now() / 1000);
  if (phase(config, now) === "closed")
    throw new InputError(
      "Bookings are closed for this session.",
      undefined,
      says("reserve_late", {}),
    );
  if (
    h.storage.sql
      .exec(
        "SELECT id FROM usage_log WHERE id=?",
        `event:${config.id}:${actor.id}`,
      )
      .toArray().length
  )
    throw new InputError(
      "Your sharpening for this event is already recorded.",
      undefined,
      "Already sharpened this session",
    );
  const existing = h.bookings(config.id).find((r) => r.user_id === actor.id);
  if (existing && !replacing)
    throw new InputError(
      `You already have slot ${existing.slot + 1}.`,
      undefined,
      `You already have slot ${existing.slot + 1}`,
    );
  if (
    phase(config, now) === "priority" &&
    config.priorityRoleId &&
    config.priorityRoleId !== everyone &&
    !actor.roles.includes(config.priorityRoleId)
  )
    throw new InputError(
      `Booking is open to <@&${config.priorityRoleId}> first. Everyone can book <t:${config.publicAt}:R>.`,
      undefined,
      `<@&${config.priorityRoleId}> reserves first · everyone <t:${config.publicAt}:R>`,
    );
  if (
    h.bookings(config.id).filter((r) => r.user_id !== actor.id).length >=
    config.capacity
  )
    throw new InputError(
      "This session is full.",
      undefined,
      says("session_full", { slots: config.capacity }),
    );
}
export function reserve(
  h: PlayerHost,
  config: SessionConfig,
  actor: Actor,
  hollow: string,
  currentConfirmation?: string,
  changeConfirmed = false,
  replacing = false,
): Message {
  canBook(h, config, actor, replacing);
  const previous = h.bookings(config.id).find((r) => r.user_id === actor.id);
  if (previous?.completed_at)
    throw new InputError("This sharpening is already complete.");
  const profile = h.profiles.read(actor.id);
  const baseline =
    profile.current_hollow ?? reportedCut(currentConfirmation, hollow);
  const change = baseline !== hollow;
  if (change && !changeConfirmed)
    throw new InputError("Confirm the hollow change first.");
  if (!profile.current_hollow && baseline)
    h.storage.sql.exec(
      "UPDATE profiles SET current_hollow=? WHERE discord_id=?",
      baseline,
      actor.id,
    );
  if (!h.stock().some((h) => h.id === hollow && bookable(h)))
    throw new InputError(
      "That hollow is no longer available. Reserve again.",
      undefined,
      "Hollow no longer available",
    );
  if (previous)
    h.storage.sql.exec(
      "DELETE FROM reservations WHERE session_id = ? AND user_id = ?",
      config.id,
      actor.id,
    );
  // Someone who waited as a Walk-in now has a place of their own, with one outcome to come.
  h.storage.sql.exec(
    "DELETE FROM walkins WHERE session_id = ? AND user_id = ? AND outcome IS NOT 'sharpened'",
    config.id,
    actor.id,
  );
  h.storage.sql.exec(
    "DELETE FROM events WHERE kind = 'not-sharpened' AND session_id = ? AND user_id = ?",
    config.id,
    actor.id,
  );
  const bookings = h.bookings(config.id);
  const freeSlots = Array.from(
    { length: config.capacity },
    (_, index) => index,
  ).filter((index) => !bookings.some((r) => r.slot === index));
  const slot = change ? freeSlots.at(-1) : freeSlots[0];
  if (slot === undefined)
    throw new InputError(
      "This session is full.",
      undefined,
      says("session_full", { slots: config.capacity }),
    );
  h.storage.sql.exec(
    "INSERT INTO reservations (session_id, slot, user_id, hollow_id, hollow_change) VALUES (?, ?, ?, ?, ?)",
    config.id,
    slot,
    actor.id,
    hollow,
    Number(change),
  );
  // A change replaces the booking's event, so statistics count it once.
  if (previous)
    h.storage.sql.exec(
      "DELETE FROM events WHERE id = (SELECT MAX(id) FROM events WHERE kind = 'reserved' AND session_id = ? AND user_id = ?)",
      config.id,
      actor.id,
    );
  h.record("reserved", config, actor.id, hollow);
  closeOfferOnReservation(
    h.storage.sql,
    config,
    actor.id,
    h.settings().sharpening.offerExtra,
  );
  h.dirty(config.id);
  const time = config.startsAt + slot * (config.slotMinutes ?? 5) * 60;
  return hollowConfirmation(
    change
      ? h.escape(config.description)
      : `Slot ${slot + 1} · ${h.escape(config.description)}`,
    hollow,
    cancelButton(config.id),
    [
      ...(change
        ? [
            `${textEmoji("hollow_change")} ${HOLLOW_CHANGE_RULE} · ${HOLLOW_CHANGE_ORDER}`,
          ]
        : [`Starts <t:${time}:F> · <t:${time}:R>`]),
    ],
  );
}
export function hollowConfirmation(
  title: string,
  hollow: string,
  rows: import("../protocol").MessageRows = [],
  lines: string[] = [],
): Message {
  return richMessage(
    title,
    [...lines, `Hollow · ${hollowWords(hollow)}`],
    rows,
    [{ url: hollowImage(hollow), description: hollowLabel(hollow) }],
  );
}
export function cancel(
  h: PlayerHost,
  config: SessionConfig,
  userId: string,
): Message {
  if (
    config.cancelled ||
    Math.floor(Date.now() / 1000) >=
      (config.cancellationCloseAt ?? config.startsAt)
  )
    throw new InputError(
      "Cancellations are closed for this session.",
      undefined,
      says("cancel_late", {}),
    );
  const booking = h.bookings(config.id).find((r) => r.user_id === userId);
  if (!booking)
    throw new InputError(
      NO_RESERVATION,
      undefined,
      "No reservation for this session",
    );
  h.release(config, booking);
  return richMessage(
    `${textEmoji("cancel")} Reservation cancelled`,
    [h.escape(config.description), `Slot ${booking.slot + 1} is open again`],
    [
      {
        type: 1,
        components: [
          ...(phase(config, Math.floor(Date.now() / 1000)) === "closed"
            ? []
            : [
                {
                  type: 2 as const,
                  style: 1 as const,
                  label: "Reserve again",
                  custom_id: `sharpen:reserve:${config.id}`,
                },
              ]),
          {
            type: 2,
            style: 2,
            label: "View session",
            custom_id: `sharpen:view:${config.id}`,
          },
        ],
      },
    ],
  );
}
