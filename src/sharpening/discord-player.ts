import { NO_RESERVATION, SHARPENING_OFF } from "../copy";
import { clock } from "../core/game-clock";
import { runMutation } from "../core/ledger";
import type { Post } from "../core/module";
import { closeOfferOnReservation, endOffers } from "../core/offers";
import { only } from "../discord/parts";
import { drawn } from "../discord/refusals";
import { COMPONENTS_V2 } from "../discord-layout";
import {
  historyMessage,
  profileMessage,
  registrationModal,
} from "../discord-profiles";
import { myRequests, requestForm, requestNote } from "../discord-requests";
import { modalValue, privateMessage, privateReply } from "../discord-ui";
import type { HollowStock } from "../hollows";
import { bookable, HOLLOW_CATALOG } from "../hollows";
import {
  InputError,
  phase,
  type Reservation,
  type SessionConfig,
} from "../model";
import type { Membership } from "../player/registration";
import type { Profiles } from "../profiles";
import type { Interaction, Message } from "../protocol";
import { sessionListed } from "../session-listing";
import { reservationArrival, sessionStatus } from "../session-state";
import type { Settings } from "../settings";
import { type Actor, canSchedule, isOperator } from "../settings";
import { LEFT } from "../team/coaching/forget";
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
import { requestKept } from "./discord-notices";
import { renderSession, upcomingMessage } from "./discord-session";
import {
  catalogueMessage,
  changeCheck,
  renderPanel,
  type Shelf,
  slotCancelled,
  slotCard,
  slotForm,
} from "./discord-slot";
import { dayAndTime, listDay, type SessionPlace, sessionGame } from "./words";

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

const placeOf = (h: PlayerHost, config: SessionConfig): SessionPlace => {
  const zone = h.settings().timeZone;
  return { zone, ...sessionGame(h.storage.sql, config, zone) };
};
/** When it closed: the hour alone on the day itself. */
const since = (h: PlayerHost, at: number) => {
  const { timeZone } = h.settings();
  return dayAndTime(at, Date.now() / 1000, timeZone).replace(
    /^(today|tonight) at /,
    "",
  );
};
const choice = (i: Interaction, id: string) => {
  const given = modalValue(i, id);
  return given?.values?.[0] ?? given?.value;
};
/** The reservation form, or what there is to pick from when no hollow can be reserved. */
function askSlot(
  h: PlayerHost,
  config: SessionConfig,
  userId: string,
  id: string,
) {
  const stock = h.stock();
  if (!stock.some(bookable)) return privateMessage(renderPanel(stock));
  return slotForm(
    id,
    config,
    h.bookings(config.id).filter((one) => one.user_id !== userId),
    h.settings().timeZone,
    stock,
    h.profiles.read(userId),
  );
}
/** The question before a hollow that is not on the skates: such a pair is wanted when the session starts. */
function askChange(
  h: PlayerHost,
  config: SessionConfig,
  userId: string,
  from: string | null,
  to: string,
  yes: string,
  back: string,
) {
  return changeCheck(from, to, yes, back, {
    at: config.startsAt,
    zone: h.settings().timeZone,
    never: !h.profiles.read(userId).history.some((one) => one.hollow_id === to),
  });
}
type Upcoming = { config: string; message_id: string | null; active: number };
/** The sessions to come in the channels this player can read. */
const upcoming = (h: PlayerHost) =>
  h.storage.sql
    .exec<Upcoming>(
      "SELECT config, message_id, posts.active FROM sessions JOIN posts ON sessions.id = posts.id WHERE posts.active = 1 AND json_extract(config, '$.startsAt') > ? AND COALESCE(json_extract(config, '$.cancelled'), 0) = 0 ORDER BY json_extract(config, '$.startsAt')",
      Math.floor(Date.now() / 1000),
    )
    .toArray()
    .map((one) => ({ ...one, config: JSON.parse(one.config) as SessionConfig }))
    .filter((one) => h.viewable?.has(one.config.channelId))
    .slice(0, 10);

/** The days a hollow can be wanted for. */
const comingDays = (h: PlayerHost) => [
  ...new Set(
    upcoming(h).map(({ config }) =>
      listDay(config.startsAt, Date.now() / 1000, h.settings().timeZone),
    ),
  ),
];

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
  const show = (message: Message) =>
    privateMessage(only(message), i, (message) => h.respond(i, message));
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
    if (pendingAction[1] === "revise-hollow") {
      h.storage.sql.exec(
        "DELETE FROM pending_bookings WHERE id=?",
        pendingAction[2],
      );
      return askSlot(h, config, actor.id, `sharpen:book:${config.id}`);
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
    return show(ownCard(h, config, own));
  }
  const requestStart = i.type === 3 && custom === "hollows:request";
  if (requestStart && !h.profiles.read(actor.id).registered_at)
    return registrationModal(
      h.profiles.read(actor.id),
      "request",
      h.profiles.teams(),
      h.registrationTeams(actor),
    );
  const mine = (page?: number) =>
    myRequests(h.requestRows(actor.id), h.settings().timeZone, page);
  const withdraw = /^hollows:withdraw:([a-z0-9_-]+)$/.exec(custom);
  if (i.type === 3 && withdraw) {
    h.withdrawRequest(actor.id, withdraw[1] ?? "");
    return h.queue(i, mine());
  }
  if (i.type === 3 && custom === "sharpen:upcoming")
    return show(comingSessions(h, actor));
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
    return requestForm(h.stock(), comingDays(h));
  const minePage = /^hollows:mine:(\d{1,3})$/.exec(custom);
  if (i.type === 3 && minePage) return show(mine(Number(minePage[1])));
  if (i.type === 3 && custom === "hollows:list")
    return show(renderPanel(h.stock()));
  if (i.type === 3 && ["hollows:mine", "hollows:my-request"].includes(custom))
    return show(mine());
  if (i.type === 5 && custom === "hollows:request-submit") {
    if (!h.profiles.read(actor.id).registered_at)
      return privateMessage(
        profileMessage(h.profiles.read(actor.id), "request"),
      );
    h.requestHollow(actor.id, choice(i, "hollow"), requestNote(i));
    return h.queue(i, mine());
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
  inReach(h, i, config);
  if (i.type === 3 && action === "view") {
    const bookings = h.bookings(config.id);
    return show(
      renderSession(
        config,
        bookings,
        Math.floor(Date.now() / 1000),
        placeOf(h, config),
        h.stock(),
        {
          slot: bookings.find((r) => r.user_id === actor.id),
          manage:
            config.channelId === i.channel_id &&
            isOperator(actor, h.settings(), h.sharpeningOn()),
        },
      ),
    );
  }
  const own = h.bookings(config.id).find((r) => r.user_id === actor.id);
  if (i.type === 3 && action === "reserve" && own)
    return show(ownCard(h, config, own));
  if (i.type === 3 && (action === "reserve" || action === "change")) {
    try {
      canBook(h, config, actor, action === "change");
    } catch (error) {
      // Taken from the offer under his answer: that offer now says it is full.
      const message =
        hasOffer(i.message?.components ?? [], config.id) &&
        fullOffer(h, i, actor, config.id, error, false);
      if (!message) throw error;
      return { type: 7, data: message };
    }
    if (!h.profiles.read(actor.id).registered_at)
      return registrationModal(
        h.profiles.read(actor.id),
        `reserve:${config.id}`,
        h.profiles.teams(),
        h.registrationTeams(actor),
      );
    return askSlot(h, config, actor.id, `sharpen:book:${config.id}`);
  }
  if (i.type === 5 && action === "book") {
    try {
      canBook(h, config, actor, true);
      if (!h.profiles.read(actor.id).registered_at)
        return privateMessage(
          profileMessage(h.profiles.read(actor.id), `reserve:${config.id}`),
        );
      const hollow = choice(i, "hollow") ?? "";
      const current = choice(i, "current_hollow");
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
          askChange(
            h,
            config,
            actor.id,
            baseline,
            hollow,
            `sharpen:confirm-hollow:${i.id}`,
            `sharpen:revise-hollow:${i.id}`,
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
/** A session is read and booked only by a member who can see its channel, pressed there or in a direct message. */
function inReach(h: PlayerHost, i: Interaction, config: SessionConfig): void {
  if (config.channelId !== i.channel_id && !h.viewable?.has(config.channelId))
    throw new InputError("This session is no longer available.");
}
const ownCard = (h: PlayerHost, config: SessionConfig, own: Reservation) => {
  const profile = h.profiles.read(own.user_id);
  return slotCard(config, own, placeOf(h, config), {
    from: profile.current_hollow,
    earlier: profile.current_hollow === own.hollow_id,
    url: h.postUrl(config),
  });
};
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
  // The answer's own picture stays; the slot's would take its place.
  const { pictures: _, ...rest } = message;
  return {
    ...rest,
    flags: (message.flags ?? i.message?.flags ?? 0) & ~64,
    components: swapOffer(
      components,
      h.storage.sql,
      sessionId,
      userId,
      "reserved",
      dm,
      h.storage.kv.get<string>("guild-id"),
    ),
  } as Message;
}
/** What is coming. `dm`: the server a direct message speaks for; a session is picked in the server only. */
function comingSessions(h: PlayerHost, actor: Actor, dm?: string): Message {
  return upcomingMessage(
    upcoming(h).map(({ config, message_id, active }) => ({
      config,
      taken: h.bookings(config.id).length,
      posted: !!message_id,
      pickable:
        !dm &&
        sessionListed(
          { message_id, active },
          config.channelId,
          h.viewable ?? new Set(),
        ),
      url:
        dm && message_id
          ? `https://discord.com/channels/${config.guildId}/${config.channelId}/${message_id}`
          : undefined,
    })),
    Math.floor(Date.now() / 1000),
    h.settings().timeZone,
    !dm && canSchedule(actor, h.settings(), h.sharpeningOn()),
    dm,
  );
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
  // The ways on from a notice about a pair, on a server with or without teams.
  if (match?.[3] === "sessions")
    return privateMessage(comingSessions(h, actor, guildId));
  if (match?.[3] === "history")
    return privateMessage(
      historyMessage(
        h.profiles.read(actor.id),
        Number(match[2]) || 0,
        h.settings().timeZone,
        { dm: guildId, team: teamOn({ storage: h.storage }) },
      ),
      i,
    );
  if (match?.[3] === "browse")
    return privateMessage(
      catalogueMessage(
        h.stock(),
        (match[2] === "-" ? "common" : match[2]) as Shelf,
        h.profiles.read(actor.id).current_hollow,
        guildId,
      ),
      i,
    );
  // "Request a hollow" is the same form as in the server; there is nothing to ask for while Sharpening is off.
  if (match?.[3] === "request" || match?.[3] === "request-submit") {
    if (!h.sharpeningOn()) return privateReply(SHARPENING_OFF, dmRows());
    if (i.type === 3) return requestForm(h.stock(), comingDays(h), guildId);
    const hollow = h.requestHollow(
      actor.id,
      choice(i, "hollow"),
      requestNote(i),
    );
    return privateMessage(requestKept(hollow, guildId));
  }
  // Go Back on the confirmation reopens the form, as Reserve does; it has its own action so its emoji is its own.
  const action =
    match?.[3] === "revise-hollow" ? "reserve" : (match?.[3] ?? "");
  if (
    ![
      "reserve",
      "reserve-submit",
      "reserve-confirm",
      "cancel",
      "slot",
      "slot-submit",
    ].includes(action)
  )
    return undefined;
  const core = { storage: h.storage };
  // A notice about a requested hollow reaches servers with and without teams.
  const asked = action.startsWith("slot");
  if (
    !asked &&
    action !== "reserve-confirm" &&
    (teamBroken(core) || !teamOn(core))
  )
    return undefined;
  // An offer's Reserve is a booking: refused while Sharpening is off, with the web app as its control.
  if (!h.sharpeningOn()) return privateReply(SHARPENING_OFF, dmRows());
  const sql = h.storage.sql;
  if (action === "cancel") {
    const config = h.config(match?.[2] ?? "");
    if (!config || config.guildId !== guildId)
      throw new InputError("This session is no longer available.");
    return runMutation(h.storage, "mutations", `tm-int:${i.id}`, () => {
      const booking = h
        .bookings(config.id)
        .find((r) => r.user_id === actor.id) ?? { slot: 0 };
      cancel(h, config, actor.id);
      return {
        type: 7,
        data: {
          flags: ((i.message?.flags ?? 0) & ~64) | COMPONENTS_V2,
          components: cancelledInDm(
            i.message?.components ?? [],
            sql,
            config.id,
            booking,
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
  // An offer is the presser's own: a forwarded or guessed id finds none of theirs.
  // A requested hollow and a confirmation need none: canBook decides.
  if (!config || config.guildId !== guildId)
    return offerEnded(sql, sessionId, actor.id, true, guildId);
  if (
    !asked &&
    !confirming &&
    !(
      hasOffer(i.message?.components ?? [], sessionId) &&
      h.bookings(config.id).length >= config.capacity
    ) &&
    !sql
      .exec(
        "SELECT 1 FROM sharpen_offers WHERE session_id = ? AND user_id = ? AND outcome IS NULL",
        sessionId,
        actor.id,
      )
      .toArray().length
  )
    return offerEnded(sql, sessionId, actor.id, true, guildId);
  inReach(h, i, config);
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
  const asked = action.startsWith("slot");
  if (action === "reserve" || action === "slot")
    return askSlot(h, config, actor.id, `${here}:${action}-submit`);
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
    const hollow = choice(i, "hollow") ?? "";
    const current = choice(i, "current_hollow");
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
      // Beside the offer, which stays to be edited.
      return h.queue(
        i,
        askChange(
          h,
          config,
          actor.id,
          baseline,
          hollow,
          `tm:dm:${guildId}:${i.id}:reserve-confirm`,
          `${here}:${asked ? "slot" : "revise-hollow"}`,
        ),
      );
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
  const components = i.message?.components ?? [];
  // A full session closes its offers, and the one still under his answer says so.
  if (!open.length && !hasOffer(components, sessionId)) return undefined;
  endOffers(sql, open, "expired");
  if (hasOffer(components, sessionId))
    sql.exec(
      "UPDATE offer_messages SET edited_at = ? WHERE session_id = ? AND user_id = ?",
      Math.floor(Date.now() / 1000),
      sessionId,
      actor.id,
    );
  return {
    flags: ((i.message?.flags ?? 0) & ~64) | COMPONENTS_V2,
    components: swapOffer(
      components,
      sql,
      sessionId,
      actor.id,
      "full",
      dm,
      h.storage.kv.get<string>("guild-id"),
    ),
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
    throw drawn(
      `Booking is restricted to <@&${config.bookingRoleId}>.`,
      "role_only",
      { role: config.bookingRoleId },
      ["sessions", "sharpen:upcoming"],
    );
  const now = Math.floor(Date.now() / 1000);
  if (phase(config, now) === "closed")
    throw drawn(
      "Bookings are closed for this session.",
      "reserve_late",
      {
        since: since(h, config.bookingCloseAt ?? config.startsAt),
        by: config.creatorId === LEFT ? "" : config.creatorId,
      },
      ["sessions", "sharpen:upcoming"],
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
    throw drawn(
      `Booking is open to <@&${config.priorityRoleId}> first. Everyone can book <t:${config.publicAt}:R>.`,
      "book_first",
      {
        role: config.priorityRoleId,
        from: dayAndTime(
          config.publicAt ?? config.startsAt,
          now,
          h.settings().timeZone,
        ),
      },
      ["sessions", "sharpen:upcoming"],
    );
  if (
    h.bookings(config.id).filter((r) => r.user_id !== actor.id).length >=
    config.capacity
  )
    throw drawn(
      "This session is full.",
      "session_full",
      { slots: config.capacity },
      ["sessions", "sharpen:upcoming"],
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
    throw drawn(
      "This session is full.",
      "session_full",
      { slots: config.capacity },
      ["sessions", "sharpen:upcoming"],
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
  return slotCard(
    config,
    { slot, hollow_id: hollow, hollow_change: Number(change) },
    placeOf(h, config),
    {
      from: baseline,
      earlier: h.profiles.read(actor.id).current_hollow === hollow,
      url: h.postUrl(config),
    },
  );
}
export function cancel(
  h: PlayerHost,
  config: SessionConfig,
  userId: string,
): Message {
  const booking = h.bookings(config.id).find((r) => r.user_id === userId);
  if (!booking)
    throw new InputError(
      NO_RESERVATION,
      undefined,
      "No reservation for this session",
    );
  if (
    config.cancelled ||
    Math.floor(Date.now() / 1000) >=
      (config.cancellationCloseAt ?? config.startsAt)
  )
    throw drawn(
      "Cancellations are closed for this session.",
      "cancel_late",
      {
        since: since(h, config.cancellationCloseAt ?? config.startsAt),
        slot: clock(
          reservationArrival(config.startsAt, booking, config.slotMinutes),
          h.settings().timeZone,
        ),
      },
      ["session", `sharpen:view:${config.id}`],
    );
  h.release(config, booking);
  return slotCancelled(config, booking, h.settings().timeZone);
}
