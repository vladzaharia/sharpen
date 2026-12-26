/** What a player reads about their own slot, and the form that asks for one. */
import { HOLLOW_CHANGE_PASSES } from "../copy";
import { clock } from "../core/game-clock";
import {
  type Buttons,
  F,
  form,
  list,
  only,
  press,
  sentence,
  sheet,
  ticket,
} from "../discord/parts";
import { hollowSize, textEmoji } from "../emojis";
import {
  bookable,
  commonHollowIds,
  HOLLOW_CATALOG,
  type HollowStock,
} from "../hollows";
import { phase, type Reservation, type SessionConfig } from "../model";
import type { Message } from "../protocol";
import { reservationArrival } from "../session-state";
import {
  beforeWhat,
  besideHollow,
  capital,
  dayAndTime,
  hollowFact,
  hollowMark,
  pairPicture,
  type SessionPlace,
  sessionDay,
  slotAt,
  swapPicture,
} from "./words";

type Slot = Pick<
  Reservation,
  "slot" | "hollow_id" | "hollow_change" | "completed_at"
>;
type Held = Pick<Reservation, "slot" | "hollow_change">;
const nowSeconds = () => Math.floor(Date.now() / 1000);
/** When his skates are wanted: the one time a message to him names. */
const arrives = (config: SessionConfig, slot: Held) =>
  reservationArrival(config.startsAt, slot, config.slotMinutes);
/** A pair in slot order is back when its slot ends. */
const skatesIn = (
  config: SessionConfig,
  slot: Held,
  when: string,
  zone: string,
) =>
  slot.hollow_change
    ? `Skates in ${when}, back after the last pair`
    : `Skates in ${when}, back at ${clock(slotAt(config, slot.slot + 1), zone)}`;
const mayCancel = (config: SessionConfig) =>
  !config.cancelled &&
  nowSeconds() < (config.cancellationCloseAt ?? config.startsAt);

/** "In and back": the slot, its hollow, and what can still be done with it. */
export function slotCard(
  config: SessionConfig,
  reservation: Slot,
  place: SessionPlace,
  {
    from,
    url,
    earlier,
  }: { from?: string | null; url?: string; earlier?: boolean } = {},
): Message {
  const { zone } = place;
  const at = arrives(config, reservation);
  const done = !!reservation.completed_at;
  const hollow = reservation.hollow_id ?? "radius-1_2";
  const change = !!reservation.hollow_change;
  const buttons = [
    ...(!done && phase(config, nowSeconds()) !== "closed"
      ? [press("change", `sharpen:change:${config.id}`)]
      : []),
    ...(!done && mayCancel(config)
      ? [press("giveup", `sharpen:cancel:${config.id}`)]
      : []),
  ];
  if (!buttons.length)
    buttons.push(
      url ? press("session", url) : press("sessions", "sharpen:upcoming"),
    );
  const turned = change && !!from && from !== hollow;
  return ticket({
    face: turned
      ? swapPicture(from, hollow, at, zone)
      : pairPicture(
          hollow,
          at,
          zone,
          done ? "Sharpened" : "Your slot",
          done ? "done" : undefined,
        ),
    say: done
      ? "Your skates are sharpened"
      : skatesIn(config, reservation, `at ${clock(at, zone)}`, zone),
    facts: [
      turned
        ? `${textEmoji("hollow_change")} From ${hollowSize(from)} to ${hollowSize(hollow)}, ${HOLLOW_CHANGE_PASSES} passes per blade`
        : hollowFact(
            hollow,
            change
              ? `, ${HOLLOW_CHANGE_PASSES} passes per blade`
              : done || !earlier
                ? ""
                : ", like last time",
          ),
      `${textEmoji("blade")} Slot ${reservation.slot + 1}, ${beforeWhat(config, place)}`,
    ],
    buttons: buttons as unknown as Buttons,
  });
}

/** Asked before a hollow other than the one on the skates is reserved. `never`: no pair of his was ever cut to it. */
export function changeCheck(
  from: string | null | undefined,
  to: string,
  yes: string,
  back: string,
  { at, zone, never }: { at: number; zone: string; never: boolean },
): Message {
  return ticket({
    face: from
      ? swapPicture(from, to, at, zone)
      : pairPicture(to, at, zone, "Hollow change"),
    say: never
      ? `You have never skated on ${hollowSize(to)}. Take it?`
      : from
        ? `Change from ${hollowSize(from)} to ${hollowSize(to)}?`
        : `Take ${hollowSize(to)}?`,
    note: besideHollow(to, from ?? undefined),
    facts: [
      `${textEmoji("cycles")} ${HOLLOW_CHANGE_PASSES} passes per blade, so yours is sharpened last`,
    ],
    buttons: [press("sure", yes), press("back", back)],
  });
}

export function slotCancelled(
  config: SessionConfig,
  booking: Held,
  zone: string,
): Message {
  const sessions = press("sessions", "sharpen:upcoming");
  return only(
    sentence({
      mark: "cancel",
      say: `Your ${clock(arrives(config, booking), zone)} slot is cancelled`,
      note: "Somebody else can have it now",
      buttons:
        phase(config, nowSeconds()) === "closed"
          ? [sessions]
          : [press("reserve", `sharpen:reserve:${config.id}`), sessions],
    }),
  );
}

/** "Reserve a slot": the slot that is free, the hollow, and the one on the skates where it is not known. */
export function slotForm(
  id: string,
  config: SessionConfig,
  taken: readonly Reservation[],
  zone: string,
  stock: readonly HollowStock[],
  profile: {
    preferred_hollow: string | null;
    current_hollow: string | null;
  },
) {
  const hollows = HOLLOW_CATALOG.filter((one) =>
    stock.some((ring) => ring.id === one.id && bookable(ring)),
  );
  const last = profile.current_hollow;
  const wanted = profile.preferred_hollow ?? last;
  const options = hollows
    .sort((a, b) => Number(b.id === wanted) - Number(a.id === wanted))
    .map((one) => ({
      label: hollowSize(one.id),
      value: one.id,
      ...(one.id === last && { note: "Yours last time" }),
      on: one.id === wanted,
    }));
  const slot = Array.from({ length: config.capacity }, (_, at) => at).find(
    (at) => !taken.some((one) => one.slot === at),
  );
  const when = F.say(
    `**${capital(dayAndTime(slotAt(config, slot ?? 0), nowSeconds(), zone))}, slot ${(slot ?? 0) + 1} of ${config.capacity}**`,
  );
  const hollow =
    options.length > 1 && options.length <= 10
      ? F.choose("hollow", "Hollow", options)
      : F.select("hollow", "Hollow", options);
  return last
    ? form(id, "Reserve a slot", [when, hollow])
    : form(id, "Reserve a slot", [
        when,
        hollow,
        F.select("current_hollow", "Hollow on your skates now", [
          { label: "The same", value: "same", on: true },
          { label: "I don't know", value: "change" },
          ...HOLLOW_CATALOG.map((one) => ({
            label: hollowSize(one.id),
            value: one.id,
          })),
        ]),
      ]);
}

/* ---- the offer that stands under an answer */
type Parts = NonNullable<Message["components"]>;
const tail = (say: string, note: string | undefined, buttons?: Buttons) =>
  sentence({ say, note, buttons }).components ?? [];
const channelOf = (config: SessionConfig) =>
  `https://discord.com/channels/${config.guildId}/${config.channelId}`;
const others = (config: SessionConfig, dm: boolean) =>
  press("sessions", dm ? channelOf(config) : "sharpen:upcoming");

export const offerTail = (
  config: SessionConfig,
  free: number,
  hollow: string | null,
  zone: string,
  to: { reserve: string; no: string },
  now = nowSeconds(),
): Parts => {
  const when = `${dayAndTime(config.startsAt, now, zone)}, ${free} ${free === 1 ? "slot" : "slots"} left`;
  return tail(
    "Sharpen before the game?",
    hollow
      ? `${hollowFact(hollow)} on ${when}`.replace(
          / on (tonight|today|tomorrow) /,
          " $1 ",
        )
      : `${textEmoji("sharpen")} ${capital(when)}`,
    [press("reserve", to.reserve), press("nothanks", to.no)],
  );
};
export const reservedTail = (
  config: SessionConfig,
  slot: Slot,
  zone: string,
  dm: boolean,
): Parts => {
  const giveup = press(
    "giveup",
    dm
      ? `tm:dm:${config.guildId}:${config.id}:cancel`
      : `sharpen:cancel:${config.id}`,
  );
  const change =
    phase(config, nowSeconds()) === "closed"
      ? []
      : dm
        ? []
        : [press("change", `sharpen:change:${config.id}`)];
  const buttons = [...change, ...(mayCancel(config) ? [giveup] : [])];
  return tail(
    skatesIn(
      config,
      slot,
      dayAndTime(arrives(config, slot), nowSeconds(), zone),
      zone,
    ),
    hollowFact(
      slot.hollow_id ?? "radius-1_2",
      `, slot ${slot.slot + 1} of ${config.capacity}`,
    ),
    (buttons.length ? buttons : [others(config, dm)]) as unknown as Buttons,
  );
};
export const overTail = (
  config: SessionConfig,
  why: "full" | "cancelled",
  zone: string,
  dm: boolean,
): Parts =>
  tail(
    `${capital(sessionDay(config.startsAt, nowSeconds(), zone))}'s sharpening is ${why}`,
    why === "full" ? "You have no slot" : undefined,
    [others(config, dm)],
  );
export const cancelledTail = (
  config: SessionConfig,
  booking: Held,
  zone: string,
): Parts =>
  sentence({
    mark: "cancel",
    say: `Your ${clock(arrives(config, booking), zone)} slot is cancelled`,
    note: "Somebody else can have it now",
    buttons: [others(config, true)],
  }).components ?? [];
export const endedTail = (
  config: SessionConfig | undefined,
  open: boolean,
  dm: boolean,
  /** Where a direct message asks about a session that is gone. */
  guildId?: string,
): Parts =>
  tail(
    "Offer ended",
    "You have no slot",
    config
      ? ([
          ...(open && !dm
            ? [press("reserve", `sharpen:reserve:${config.id}`)]
            : []),
          others(config, dm),
        ] as unknown as Buttons)
      : [
          press(
            "sessions",
            dm ? `sharpen:dm:${guildId}:-:sessions` : "sharpen:upcoming",
          ),
        ],
  );

/* ---- the hollows */
const sizes = (ids: readonly string[]) =>
  list(ids.map((id) => hollowSize(id).replace(" FIRE", "")));
const shelfNone = () =>
  sentence({
    say: "No hollows to pick from yet",
    buttons: [
      press("askhollow", "hollows:request"),
      press("sessions", "sharpen:upcoming"),
    ],
  });
/** Hollows on the shelves a player thinks in: from the most bite to the most glide, then FIRE. */
const shelved = (hollows: readonly (typeof HOLLOW_CATALOG)[number][]) => {
  const middle = HOLLOW_CATALOG.findIndex((one) => one.id === "radius-1_2");
  const radii = hollows
    .filter((one) => one.kind === "Radius")
    .sort((a, b) => a.guide.position - b.guide.position);
  return (
    [
      ["More bite", radii.filter((one) => one.guide.position < middle)],
      ["In the middle", radii.filter((one) => one.guide.position === middle)],
      ["More glide", radii.filter((one) => one.guide.position > middle)],
      ["FIRE", hollows.filter((one) => one.kind === "FIRE")],
    ] as const
  ).filter(([, ones]) => ones.length);
};
/** The hollows that can be reserved, from the most bite to the most glide. */
export function renderPanel(stock: readonly HollowStock[]): Message {
  const here = HOLLOW_CATALOG.filter((one) =>
    stock.some((ring) => ring.id === one.id && bookable(ring)),
  );
  if (!here.length) return shelfNone();
  return sheet({
    say: `${here.length} ${here.length === 1 ? "hollow" : "hollows"} to pick from`,
    groups: shelved(here).map(([say, ones]) => ({
      say,
      facts: [
        `${hollowMark(ones[0]?.id ?? "")} ${sizes(ones.map((one) => one.id))}`,
      ],
    })),
    buttons: [
      press("browse", "hollows:browse"),
      press("askhollow", "hollows:request"),
      press("sessions", "sharpen:upcoming"),
    ],
  });
}

/** The last two are the pages "Other radius" once had; their buttons open the shelf as it is now. */
export type Shelf =
  "common" | "radius" | "fire" | "radius-more" | "radius-last";
/** The whole catalogue, a shelf at a time. `mine`: the hollow on the reader's skates. */
export function catalogueMessage(
  stock: HollowStock[],
  shelf: Shelf,
  mine?: string | null,
  /** The server a direct message speaks for; its ids route from there. */
  dm?: string,
): Message {
  const common = commonHollowIds(stock);
  const radius = shelf.startsWith("radius");
  const hollows = HOLLOW_CATALOG.filter((one) =>
    shelf === "common"
      ? common.includes(one.id)
      : !common.includes(one.id) && one.kind === (radius ? "Radius" : "FIRE"),
  );
  const ringFor = (id: string) =>
    stock.find((one) => one.id === id && one.enabled);
  type Hollow = (typeof HOLLOW_CATALOG)[number];
  /** One line for the hollows a group has in the same state; what a FIRE ring skates like is said for each. */
  const lines = (kind: string, ones: readonly Hollow[]) => {
    const own = ones.filter((one) => one.id === mine);
    const rest = ones.filter((one) => one.id !== mine);
    const ready = rest.filter((one) => {
      const ring = ringFor(one.id);
      return ring && bookable(ring);
    });
    const empty = rest.filter((one) => {
      const ring = ringFor(one.id);
      return ring && !bookable(ring);
    });
    const asked = rest.filter((one) => !ringFor(one.id));
    const said = (some: readonly Hollow[], after: string) =>
      !some.length
        ? []
        : kind === "FIRE"
          ? some.map(
              ({ id }) =>
                `${hollowMark(id)} **${sizes([id])}** ${besideHollow(id)}${after}`,
            )
          : [
              `${hollowMark(some[0]?.id ?? "")} **${sizes(some.map((one) => one.id))}**${after}`,
            ];
    return [
      ...said(own, kind === "FIRE" ? ", on your skates" : " on your skates"),
      ...said(ready, ""),
      ...said(empty, ", ring empty"),
      ...said(asked, ", by request"),
    ];
  };
  const to = (one: string) =>
    dm ? `sharpen:dm:${dm}:${one}:browse` : `hollows:catalog:${one}`;
  const tab = (one: Shelf, label: string, on: boolean) =>
    ({
      type: 2,
      style: on ? 1 : 2,
      label,
      custom_id: to(one),
    }) as const;
  const ask = press(
    "askhollow",
    dm ? `sharpen:dm:${dm}:-:request` : "hollows:request",
  );
  return sheet({
    say:
      shelf === "common"
        ? "Common hollows"
        : radius
          ? "Other radius"
          : "Other FIRE",
    groups: shelved(hollows).map(([say, ones]) => ({
      ...((radius || shelf === "common") && { say }),
      facts: lines(say, ones),
    })),
    buttons: [
      [
        tab("common", "Common", shelf === "common"),
        tab("radius", "Other radius", radius),
        tab("fire", "Other FIRE", shelf === "fire"),
      ],
      dm
        ? [press("sessions", `sharpen:dm:${dm}:-:sessions`), ask]
        : [
            press("sessions", "sharpen:upcoming"),
            ask,
            press("requests", "hollows:mine"),
          ],
    ],
  });
}
