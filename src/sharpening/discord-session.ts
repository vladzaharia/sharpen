/** The session's one post, from its slots alone; the picture is drawn anew each time a slot changes. */
import { counted, pairs } from "../copy";
import { clock } from "../core/game-clock";
import {
  type Buttons,
  type Fact,
  list,
  name,
  only,
  pick,
  press,
  type Rows,
  sentence,
  ticket,
} from "../discord/parts";
import { hollowSize, textEmoji } from "../emojis";
import { bookable, type HollowStock } from "../hollows";
import { phase, type Reservation, type SessionConfig } from "../model";
import type { Message } from "../protocol";
import { sessionLifecycle } from "../session-state";
import {
  beforeNote,
  beforeWhat,
  capital,
  dayAndTime,
  hollowMark,
  listDay,
  rackPicture,
  type SessionPlace,
  sessionDay,
  slotAt,
} from "./words";

const who = (r: NonNullable<SessionConfig["had"]>[number]) =>
  r.player_name || r.user_name
    ? name(r.player_name || r.user_name || "")
    : `<@${r.user_id}>`;
const settled = (r: Reservation) =>
  !!r.completed_at || r.outcome === "not-sharpened";

/** `reader`: the one person who asked to see it, with the way to his own slot or to the sharpener's list. */
export function renderSession(
  config: SessionConfig,
  bookings: readonly Reservation[],
  now: number,
  place: SessionPlace,
  stock: readonly HollowStock[] = [],
  reader?: { slot?: Reservation; manage?: boolean },
): Message {
  const { zone } = place;
  const { id } = config;
  const lifecycle = sessionLifecycle(config, now);
  const status = phase(config, now);
  const time = clock(config.startsAt, zone);
  const day = sessionDay(config.startsAt, now, zone);
  const before = beforeNote(config, place);
  const sessions = press("sessions", "sharpen:upcoming");
  const slots = press("slots", `sharpen:view:${id}`);

  const line = (r: Reservation) => {
    const not = r.outcome === "not-sharpened";
    const hollow =
      (r.completed_at && r.actual_hollow_id) || r.hollow_id || "radius-1_2";
    const mark = not
      ? textEmoji("skipped")
      : r.completed_at
        ? textEmoji("complete")
        : hollowMark(hollow);
    const when = r.hollow_change ? "Last" : clock(slotAt(config, r.slot), zone);
    return `${mark} **${when}** ${who(r)}, ${hollowSize(hollow)}${not ? ", not sharpened" : r.completed_at ? ", sharpened" : ""}`;
  };
  const taken = [
    ...bookings.filter((r) => !r.hollow_change),
    ...bookings.filter((r) => r.hollow_change),
  ].map(line);
  const free = Array.from({ length: config.capacity }, (_, slot) => slot)
    .filter((slot) => !bookings.some((r) => r.slot === slot))
    .map((slot) => clock(slotAt(config, slot), zone));
  const post = (given: {
    word: string;
    say: string;
    note: string;
    facts?: (Fact | false)[];
    buttons: Buttons;
    tone?: "done" | "off";
  }) =>
    ticket({
      face: rackPicture(config, bookings, place, given.word, given.tone),
      say: given.say,
      note: given.note,
      facts: given.facts,
      buttons: reader ? own(given.buttons) : given.buttons,
    });
  /** What the reader can do from here himself; "See the slots" led here. */
  const own = (buttons: Buttons): Rows => {
    const mine = reader?.slot;
    const closes = config.cancellationCloseAt ?? config.startsAt;
    const kept = [
      ...(reader?.manage
        ? [press("slots", `sharpen:manage:${id}`, { label: "Manage session" })]
        : []),
      ...(mine && !settled(mine) && status !== "closed"
        ? [press("change", `sharpen:change:${id}`)]
        : []),
      ...(mine && !settled(mine) && !config.cancelled && now < closes
        ? [press("giveup", `sharpen:cancel:${id}`)]
        : []),
      ...buttons.filter(
        (one) =>
          one !== slots && !(mine && one === buttons[0]) && one !== sessions,
      ),
      sessions,
    ];
    return [kept.slice(0, 3), kept.slice(3)].filter(
      (row) => row.length,
    ) as unknown as Rows;
  };

  const done = bookings.filter(
    (r) => r.completed_at && r.outcome !== "not-sharpened",
  );
  const not = bookings.filter((r) => r.outcome === "not-sharpened");
  if (lifecycle === "cancelled") {
    const had = config.had ?? bookings;
    return post({
      word: "Cancelled",
      tone: "off",
      say: `${capital(day)}'s sharpening is cancelled${done.length ? `. ${pairs(done.length)} sharpened` : ""}`,
      note: had.length
        ? `${list(had.map(who))} had ${had.length > 1 ? "slots" : "a slot"}`
        : before,
      buttons: [sessions],
    });
  }
  // The night is over once its time is, or once every pair on the list is settled.
  if (
    lifecycle === "complete" ||
    (lifecycle === "working" && bookings.length && bookings.every(settled))
  )
    return post({
      word: done.length
        ? `${done.length} of ${bookings.length} done`
        : "Finished",
      tone: done.length ? "done" : "off",
      say: `${done.length ? pairs(done.length) : "No pairs"} sharpened ${/^to/.test(day) ? day : `on ${day}`}${not.length ? `, ${not.length} not` : ""}`,
      note: before,
      facts: taken,
      buttons: [sessions],
    });
  if (lifecycle === "working") {
    const left = bookings.length - done.length - not.length;
    const ready = done.map(who);
    const rest = left ? `. ${pairs(left)} to go` : "";
    const said = (named: number) =>
      `${named < ready.length ? `${ready.slice(0, named).join(", ")} and ${ready.length - named} more` : list(ready)} ${ready.length > 1 ? "are" : "is"} done${rest}`;
    // Three names, or fewer when long ones would push the line past 60 characters.
    let named = Math.min(3, ready.length);
    while (named > 1 && said(named).length > 60) named--;
    return post({
      word: bookings.length
        ? `${done.length} of ${bookings.length} done`
        : time,
      say: done.length ? said(named) : `Sharpening has started${rest}`,
      note: before,
      facts: taken,
      buttons: [slots],
    });
  }
  const freeLine = !!free.length && `**Free:** ${free.join(", ")}`;
  if (status === "closed")
    return post({
      word: time,
      say: `Reservations are closed. First pair at ${time}`,
      note: before,
      facts: [...taken, freeLine],
      buttons: [slots, sessions],
    });
  if (!free.length)
    return post({
      word: "Full",
      say: `${capital(day)}'s sharpening is full${config.capacity > 1 ? `, all ${config.capacity} slots` : ""}`,
      note: `${time}, ${beforeWhat(config, place)}`,
      facts: taken,
      buttons: [slots, sessions],
    });
  const browse = press("browse", "hollows:browse");
  const first = status === "priority";
  return post({
    word: time,
    say: `Sharpening ${dayAndTime(config.startsAt, now, zone)}${
      first
        ? `. <@&${config.priorityRoleId}> reserve first`
        : config.bookingRoleId
          ? `, for <@&${config.bookingRoleId}>`
          : `. ${counted(free.length, "slot")} free`
    }`,
    note: before,
    facts: [
      ...taken,
      freeLine,
      first &&
        `${textEmoji("privacy")} <@&${config.priorityRoleId}> now, everyone else from ${dayAndTime(config.publicAt ?? 0, now, zone)}`,
      !!config.bookingRoleId &&
        `${textEmoji("privacy")} Only <@&${config.bookingRoleId}> can reserve`,
    ],
    buttons:
      stock.length && !stock.some(bookable)
        ? [slots, browse]
        : [press("reserve", `sharpen:reserve:${id}`), slots, browse],
  });
}

/** What is coming, a line each. `pickable`: the ones whose post can be opened. */
export function upcomingMessage(
  sessions: readonly {
    config: SessionConfig;
    taken: number;
    posted: boolean;
    pickable: boolean;
    /** Its post, for a list that cannot pick. */
    url?: string;
  }[],
  now: number,
  zone: string,
  create: boolean,
  dm?: string,
): Message {
  const browse = press("browse", "hollows:browse");
  // In a direct message the only way on is the history: the rest is the server's.
  const past = press(
    "past",
    dm ? `sharpen:dm:${dm}:0:history` : "profile:history:0",
  );
  const make = create ? [press("create", "sharpen:new")] : [];
  if (!sessions.length)
    return only(
      sentence({
        say: "No sharpening is planned",
        buttons: (dm
          ? [past]
          : [
              ...make,
              browse,
              press("askhollow", "hollows:request"),
            ]) as unknown as Buttons,
      }),
    );
  const said = sessions.map(({ config, taken, posted, pickable, url }) => {
    const first =
      phase(config, now) === "priority" ? config.priorityRoleId : undefined;
    const free = config.capacity - taken;
    const how = (role: string) =>
      !posted && config.publishAt
        ? `posted ${dayAndTime(config.publishAt, now, zone)}`
        : first
          ? `${role} reserves first`
          : free
            ? `${free} of ${counted(config.capacity, "slot")} free`
            : "full";
    return {
      day: listDay(config.startsAt, now, zone),
      time: clock(config.startsAt, zone),
      words: how(`<@&${first}>`),
      note: how("One role"),
      id: config.id,
      pickable,
      url,
    };
  });
  const open = said.filter((one) => one.pickable);
  return only(
    ticket({
      say: `${counted(sessions.length, "session")} to come`,
      facts: said.map((one) => {
        const when = `**${one.day}** ${one.time}`;
        return `${one.url ? `[${when}](${one.url})` : when}, ${one.words}`;
      }),
      above: open.length
        ? [
            pick(
              "sharpen:choose-session",
              "Pick a session",
              open.map((one) => ({
                label: `${one.day}, ${one.time}`,
                value: one.id,
                note: capital(one.note),
              })),
            ),
          ]
        : [],
      buttons: [(dm ? [past] : [...make, browse, past]) as unknown as Buttons],
    }),
  );
}
