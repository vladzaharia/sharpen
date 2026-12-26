import { ActionRowBuilder, UserSelectMenuBuilder } from "@discordjs/builders";
/** The sharpener's messages: who is next, the ring before the pair, the forms and what each press says. */

import { clock } from "../core/game-clock";
import {
  type Button,
  cut,
  F,
  type Fact,
  form,
  name,
  only,
  pick,
  press,
  row,
  sentence,
  text,
  ticket,
} from "../discord/parts";
import { webUrl } from "../discord-layout";
import { equipmentTarget, ringTarget } from "../discord-ui";
import { hollowSize, textEmoji } from "../emojis";
import { bookable, HOLLOW_CATALOG, type HollowStock } from "../hollows";
import type { Reservation, SessionConfig, WalkIn } from "../model";
import type { Message } from "../protocol";
import { ringStatus } from "../ring-status";
import {
  drawn,
  hollowMark,
  rackPicture,
  sessionDay,
  slotAt,
  tallyPicture,
} from "./words";
import { bookingOutcome, waitingOrder } from "./work";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export type Pair = Reservation | WalkIn;
export type Queue = {
  config: SessionConfig;
  bookings: Reservation[];
  walkIns: WalkIn[];
  zone: string;
  /** Passes per blade without a hollow change. */
  passes: number;
  /** The hollow of the ring on the machine. */
  machine: string;
  /** The hollow on the skates of each pair that changes it. */
  from: Readonly<Record<string, string | null | undefined>>;
  /** The pair a sharpener asked for first. */
  first?: string;
  skipped: readonly string[];
};
export const CHANGE_PASSES = 10;

const called = (pair: Pair) => pair.player_name || pair.user_name || "Player";
const said = (pair: Pair) => name(called(pair));
const worn = (pair: Pair) =>
  pair.player_number ? ` #${name(pair.player_number)}` : "";
const size = (pair: Pair) => hollowSize(pair.hollow_id ?? "");
export const passesFor = (pair: Pair, passes: number) =>
  pair.hollow_change ? CHANGE_PASSES : passes;

/** The waiting pairs: the one asked for first, the order, then those whose skates are not there. */
export function inTurn({ bookings, walkIns, first, skipped }: Queue): Pair[] {
  const rank = (pair: Pair) =>
    pair.user_id === first
      ? -1
      : skipped.includes(pair.user_id)
        ? 1 + skipped.indexOf(pair.user_id)
        : 0;
  return waitingOrder<Reservation, WalkIn>(bookings, walkIns).sort(
    (a, b) => rank(a) - rank(b),
  );
}

const when = (queue: Queue, pair: Pair) =>
  queue.skipped.includes(pair.user_id) && pair.user_id !== queue.first
    ? "Skipped"
    : "slot" in pair
      ? clock(slotAt(queue.config, pair.slot), queue.zone)
      : "Walk-in";

function listed(queue: Queue, pair: Pair) {
  const to = pair.hollow_id ?? "";
  const from = pair.hollow_change ? queue.from[pair.user_id] : undefined;
  const mark =
    from && from !== to ? textEmoji("hollow_change") : hollowMark(to);
  return `${mark} **${when(queue, pair)}** ${said(pair)}${worn(pair)}, ${from && from !== to ? `${hollowSize(from)} to ` : ""}${size(pair)}`;
}

function settledLine(queue: Queue, pair: Pair) {
  const done = bookingOutcome(pair) === "sharpened";
  const at =
    "slot" in pair
      ? clock(slotAt(queue.config, pair.slot), queue.zone)
      : "Walk-in";
  const hollow = pair.actual_hollow_id ?? pair.hollow_id ?? "";
  return `${textEmoji(done ? "complete" : "skipped")} **${at}** ${said(pair)}${worn(pair)}, ${hollowSize(hollow)}, ${done ? "sharpened" : "not sharpened"}`;
}

/** One press marks the next pair done; a ring change is said, and pressed, before the pair that needs it. */
export function bench(
  queue: Queue,
  {
    done,
    undo,
    low,
    stale,
    allSettled,
  }: {
    /** Asked for behind "Something else". */
    allSettled?: boolean;
    /** Why the list was drawn again instead of doing what was pressed. */
    stale?: string;
    done?: string;
    /** The custom id that takes the last pair back. */
    undo?: string;
    /** "Low: 1 pair left", of the ring to change to. */
    low?: string;
  } = {},
): Message {
  const { config } = queue;
  const [next, ...rest] = inTurn(queue);
  const id = config.id;
  if (!next) return ended(queue, undo, stale);
  const settled = [...queue.bookings, ...queue.walkIns].filter(
    (pair) => pair.completed_at,
  );
  const change = next.hollow_id !== queue.machine;
  const x = size(next);
  const togo = `${rest.length + 1} to go`;
  const primary = change
    ? press("ringon", `sharpen:ringon:${id}:${next.hollow_id}`, {
        label: `Change to ${x}`,
      })
    : press(
        "pairdone",
        `sharpen:done:${id}:${next.user_id}:${next.hollow_id}`,
        {
          label: `${cut(called(next), 16)}'s ${x} is done`,
        },
      );
  return only(
    ticket({
      say: change ? `Change to ${x}` : `${said(next)}${worn(next)}, ${x}`,
      note: change
        ? `For ${said(next)}${worn(next)}, ${when(queue, next)}. ${low ?? togo}`
        : `${when(queue, next)}, ${passesFor(next, queue.passes)} passes per blade. ${togo}`,
      above: [
        row([primary]),
        row([
          press("skip", `sharpen:skip:${id}:${next.user_id}`),
          press("walkin", `sharpen:walkin:${id}`),
        ]),
        ...(stale ? [text(stale)] : []),
        ...(done
          ? [
              undo
                ? {
                    type: 9 as const,
                    components: [
                      {
                        type: 10 as const,
                        content: `${textEmoji("complete")} ${done}`,
                      },
                    ],
                    accessory: press("undo", undo),
                  }
                : text(`${textEmoji("complete")} ${done}`),
            ]
          : []),
        ...(rest.length
          ? [
              text(
                rest
                  .slice(0, 20)
                  .map((pair) => listed(queue, pair))
                  .join("\n"),
              ),
              pick(
                `sharpen:bench-pair:${id}`,
                "Another pair first",
                rest.map((pair) => choice(queue, pair)),
              ),
            ]
          : []),
        ...(allSettled && settled.length
          ? [
              text(
                settled
                  .slice(-20)
                  .map((pair) => settledLine(queue, pair))
                  .join("\n"),
              ),
            ]
          : []),
        pick(`sharpen:bench-more:${id}`, "Something else", [
          {
            label: "Not sharpened",
            value: `no:${next.user_id}`,
            note: `${called(next)}, ${x}`,
          },
          {
            label: "Another hollow or other passes",
            value: "other",
            note: `${called(next)}, ${"slot" in next ? "booked " : ""}${x}`,
          },
          { label: "Cancel a reservation", value: "drop" },
          { label: "Rings", value: "rings" },
          { label: "Hollow requests", value: "requests" },
          { label: "Cancel session", value: "cancel" },
          ...(allSettled || !settled.length
            ? []
            : [
                {
                  label: "Done and not sharpened",
                  value: "settled",
                  note: plural(settled.length, "pair"),
                },
              ]),
        ]),
      ],
    }),
  );
}

const choice = (queue: Queue, pair: Pair) => ({
  label: `${called(pair)}, ${size(pair)}`,
  value: pair.user_id,
  note: when(queue, pair),
});

/** The list an hour before, in a sharpener's direct messages: how many pairs, and which rings they need. */
export function beforeSession(
  queue: Queue,
  {
    club,
    url,
    now = Math.floor(Date.now() / 1000),
  }: { club?: string; url: string; now?: number },
): Message {
  const waiting = inTurn(queue);
  const first = waiting.find((pair) => "slot" in pair);
  const day = sessionDay(queue.config.startsAt, now, queue.zone);
  const counts = new Map<string, number>();
  for (const pair of waiting) {
    const hollow = pair.hollow_id ?? "";
    counts.set(hollow, (counts.get(hollow) ?? 0) + 1);
  }
  const [[hollow, count] = ["", 0], ...others] = [...counts];
  const changes = waiting.flatMap((pair, at) => {
    const from = pair.hollow_change ? queue.from[pair.user_id] : undefined;
    if (!from || from === pair.hollow_id) return [];
    const last = at && at === waiting.length - 1 ? ", last" : "";
    return [
      `${textEmoji("hollow_change")} ${said(pair)} goes from ${hollowSize(from)} to ${size(pair)}${last}`,
    ];
  });
  const say = `${plural(waiting.length, "pair")} ${day}${first && "slot" in first ? `, the first at ${clock(slotAt(queue.config, first.slot), queue.zone)}` : ""}`;
  return only(
    sentence({
      say: club ? `${name(club)}: ${say}` : say,
      note: [
        `${hollowMark(hollow)} ${count} on ${hollowSize(hollow)}${others.length ? `, then ${others.map(([h]) => hollowSize(h)).join(" and ")}` : ""}`,
        ...changes.slice(0, 3),
      ].join("\n"),
      buttons: [press("channel", url, { label: "Open the list" })],
    }),
  );
}

/** Which of several waiting pairs gives up its place. */
export const dropForm = (queue: Queue) =>
  form(`sharpen:drop:${queue.config.id}`, "Cancel a reservation", [
    F.select(
      "player",
      "Whose slot",
      inTurn(queue)
        .slice(0, 25)
        .map((pair) => choice(queue, pair)),
    ),
  ]);

/** Nobody waits: what was done, or that nobody has come yet. */
function ended(
  { config, bookings, walkIns, zone }: Queue,
  undo?: string,
  stale?: string,
): Message {
  const all = [...bookings, ...walkIns];
  const sharpened = all.filter(
    (pair) => bookingOutcome(pair) === "sharpened",
  ).length;
  const not = all.length - sharpened;
  if (!all.length)
    return only(
      sentence({
        say: "Nobody has a slot yet",
        buttons: [press("walkin", `sharpen:walkin:${config.id}`)],
      }),
    );
  const ways = [
    press("rings", "hollows:rings:all"),
    press("dashboard", webUrl("/dashboard")),
  ] as const;
  // Every pair of the night in one rack, the walk-ins after the slots.
  const face = rackPicture(
    { ...config, capacity: all.length },
    all.map((pair, slot) => ({ ...pair, slot }) as Reservation),
    { zone },
    `${sharpened} of ${all.length} done`,
    sharpened ? "done" : "off",
  );
  return only(
    ticket({
      face,
      say: `That was the last pair. ${sharpened} sharpened${not ? `, ${not} not` : ""}`,
      note: stale,
      buttons: [undo ? [press("undo", undo), ...ways] : [...ways]],
    }),
  );
}

/** What a press on a pair that no longer waits says; nothing else was touched. */
export const alreadySaid = (pair: Pair | undefined) => {
  if (!pair) return "That pair is no longer on the list";
  return bookingOutcome(pair) === "not-sharpened"
    ? `${said(pair)} is already marked not sharpened`
    : `${said(pair)}'s pair is already done`;
};

export const hollowChanged = (pair: Pair) =>
  `${said(pair)} changed to ${size(pair)}`;

export function confirmForm(
  queue: Queue,
  pair: Pair,
  id: string,
  note = pair.confirmation_note ?? "",
  title = "Confirm sharpening",
) {
  const booked = pair.hollow_id ?? "";
  const before = pair.last_note
    ? `\n${textEmoji("note")} Last time: ${name(pair.last_note)}`
    : "";
  return form(id, title, [
    F.say(`**${said(pair)}, ${hollowSize(booked)}**${before}`),
    F.choose("pairs", "Result", [
      { label: "Sharpened", value: "1", on: true },
      { label: "Not sharpened", value: "0" },
    ]),
    F.select(
      "actual_hollow",
      "Hollow you used",
      [...HOLLOW_CATALOG]
        .sort((a, b) => Number(b.id === booked) - Number(a.id === booked))
        .map((h) => ({
          label: hollowSize(h.id),
          value: h.id,
          ...(h.id === booked && {
            ...("slot" in pair && { note: "As booked" }),
            on: true,
          }),
        })),
    ),
    F.write("cycles", "Passes per blade", {
      must: true,
      max: 2,
      value: String(passesFor(pair, queue.passes)),
    }),
    F.write("note", "Note", {
      long: true,
      max: 200,
      value: note,
      about: "Sharpeners see it",
    }),
  ]);
}

/** The hollows on rings first: most Walk-ins take one of them. */
export const walkInForm = (
  sessionId: string,
  stock: readonly HollowStock[],
) => {
  const ready = new Set(stock.filter(bookable).map((ring) => ring.id));
  return form(`sharpen:walkin:${sessionId}`, "Add Walk-in", [
    F.person("player", "Player", true),
    F.select(
      "hollow",
      "Hollow",
      [...HOLLOW_CATALOG]
        .sort((a, b) => Number(ready.has(b.id)) - Number(ready.has(a.id)))
        .map((h) => ({
          label: hollowSize(h.id),
          value: h.id,
          ...(ready.has(h.id) && { note: "On a ring" }),
        })),
    ),
    F.write("note", "Note", { max: 200, about: "Sharpeners see it" }),
  ]);
};

export const changedHollow = (
  player: string,
  from: string | undefined,
  to: string,
  passes: number,
  token: string,
  walkIn = false,
) =>
  only(
    sentence({
      say: from
        ? walkIn
          ? `On the skates: ${hollowSize(from)}. You picked ${hollowSize(to)} for ${name(player)}`
          : `${name(player)} booked ${hollowSize(from)}. You picked ${hollowSize(to)}`
        : `You picked ${hollowSize(to)} for ${name(player)}`,
      note: `That is a hollow change, ${passes} passes per blade`,
      buttons: [
        press("pairdone", `sharpen:finish-confirm:${token}`, {
          label: `Confirm ${passes} passes`,
        }),
        press("back", `sharpen:finish-back:${token}`),
      ],
    }),
  );

export const undone = (
  sessionId: string,
  player: string,
  cycles: number,
  hollow: string,
  told: boolean,
) => {
  const note = [
    cycles && `The ${cycles} cycles are back on the ${hollowSize(hollow)} ring`,
    told && `${name(player)} is told it is not done yet`,
  ]
    .filter(Boolean)
    .join(", and ");
  return only(
    sentence({
      say: `${name(player)} is back on the list`,
      ...(note && { note }),
      buttons: [press("bench", `sharpen:manage:${sessionId}`)],
    }),
  );
};

export function askDrop(
  queue: Queue,
  pair: Pair,
  place: string,
  again: boolean,
) {
  const reserved = "slot" in pair;
  const id = queue.config.id;
  return only(
    sentence({
      say: reserved
        ? `Cancel ${said(pair)}'s ${clock(slotAt(queue.config, pair.slot), queue.zone)} slot?`
        : `Cancel ${said(pair)}'s Walk-in?`,
      note: again
        ? "This changed while you had it open"
        : reserved
          ? `${said(pair)} gets a message`
          : undefined,
      buttons: [
        press("giveup", `sharpen:confirm-drop:${id}:${pair.user_id}:${place}`, {
          label: reserved ? "Cancel reservation" : "Cancel Walk-in",
        }),
        press("keepit", `sharpen:manage:${id}`),
      ],
    }),
  );
}

const who = (bookings: readonly Reservation[]) => {
  const names = bookings.slice(0, 20).map(said);
  if (bookings.length > names.length)
    names.push(`${bookings.length - names.length} more`);
  return names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
};
/** Those a cancellation takes the slot from, and tells. */
const losing = (bookings: readonly Reservation[]) =>
  bookings.filter((booking) => !booking.completed_at);
const day = (config: SessionConfig, zone: string) =>
  sessionDay(config.startsAt, Date.now() / 1000, zone);

export function askCancelSession(queue: Queue) {
  const { config, zone } = queue;
  const bookings = losing(queue.bookings);
  const note = [
    bookings.length &&
      `${who(bookings)} ${bookings.length > 1 ? "have slots and get" : "has a slot and gets"} a message`,
    [...queue.bookings, ...queue.walkIns].some((pair) => pair.completed_at) &&
      "What is already done stays, with no Undo",
  ]
    .filter(Boolean)
    .join("\n");
  return only(
    sentence({
      say: `Cancel ${day(config, zone)}'s sharpening?`,
      ...(note && { note }),
      buttons: [
        press("callsession", `sharpen:confirm-close:${config.id}`),
        press("keepit", `sharpen:manage:${config.id}`),
      ],
    }),
  );
}

export function sessionCancelled(queue: Queue) {
  const { config, zone } = queue;
  const bookings = losing(queue.bookings);
  const when = day(config, zone);
  return only(
    sentence({
      mark: "cancel",
      say: `${when.charAt(0).toUpperCase()}${when.slice(1)}'s sharpening is cancelled`,
      ...(bookings.length && {
        note: `${who(bookings)} ${bookings.length > 1 ? "were" : "was"} told`,
      }),
      buttons: [
        press("create", "sharpen:new"),
        press("sessions", "sharpen:upcoming"),
      ],
    }),
  );
}

/** Every ring, the one that needs a hand first. */
export function allRings(
  stock: readonly HollowStock[],
  passes: number,
  lowPercent: number,
  epoch: number,
) {
  const rings = stock
    .map((ring) => {
      const cycles = Math.max(0, ring.cycle_capacity - ring.cycles_used);
      const status = ring.enabled
        ? ringStatus(cycles, ring.cycle_capacity, lowPercent)
        : undefined;
      return {
        ...ring,
        cycles,
        status,
        left: Math.floor(cycles / (passes * 2)),
      };
    })
    .sort(
      (a, b) =>
        Number(!a.enabled) - Number(!b.enabled) ||
        a.cycles / a.cycle_capacity - b.cycles / b.cycle_capacity,
    );
  const worst = rings[0];
  const low = worst?.status ? worst : undefined;
  const offered = rings.filter((ring) => ring.enabled);
  const logged = offered.find((ring) => ring.id === "radius-1_2") ?? offered[0];
  const log = press(
    "log",
    equipmentTarget(`hollows:usage:${logged?.id}`, epoch),
  );
  const ways = [
    press("shopstats", "sharpen:stats:overview"),
    press("dashboard", webUrl("/dashboard")),
  ] as const;
  return only(
    ticket({
      say: low ? `${hollowSize(low.id)} needs a new ring` : "Rings",
      above: [
        text(
          rings
            // A ring that never ran and is out of use is found in the picker.
            .filter((ring) => ring.enabled || ring.cycles_used > 0)
            .slice(0, 20)
            .map(
              (ring) =>
                `${ring.status ? textEmoji("ring_low") : hollowMark(ring.id)} **${hollowSize(ring.id)}** ${
                  !ring.enabled
                    ? "Out of use"
                    : ring.status === "empty"
                      ? "Empty"
                      : `${ring.status ? "Low, " : "about "}${plural(ring.left, "pair")} left`
                }`,
            )
            .join("\n"),
        ),
        pick(
          "hollows:ring",
          "Pick a ring",
          rings.map((ring) => ({
            label: hollowSize(ring.id),
            value: ring.id,
            note: ring.enabled ? `${ring.cycles} cycles left` : "Out of use",
          })),
        ),
        row(logged ? [log, ...ways] : ways),
      ],
    }),
  );
}

/* ---- one ring */

export type Ring = HollowStock & {
  /** Passes per blade without a hollow change. */
  passes: number;
  lowPercent: number;
  epoch: number;
};

const lifeOf = (ring: Ring) => {
  const cycles = Math.max(0, ring.cycle_capacity - ring.cycles_used);
  return {
    cycles,
    status: ringStatus(cycles, ring.cycle_capacity, ring.lowPercent),
    left: Math.floor(cycles / (ring.passes * 2)),
  };
};

/** One ring: what is left of it, and what can be done to it. */
export function oneRing(ring: Ring, booked: number): Message {
  const x = hollowSize(ring.id);
  const target = ringTarget(ring, ring.epoch);
  const rings = press("rings", "hollows:rings:all");
  // Says which way it goes, so that a second press changes nothing.
  const enable = equipmentTarget(`hollows:toggle:${ring.id}:1`, ring.epoch);
  if (!ring.enabled)
    return only(
      sentence({
        say: `${x} is out of use. Nobody can book it`,
        buttons: [
          press("off", enable, { label: "Put it back in use", look: "main" }),
          rings,
        ],
      }),
    );
  const { cycles, status, left } = lifeOf(ring);
  const log = equipmentTarget(`hollows:usage:${ring.id}`, ring.epoch);
  const waits = `${plural(booked, "pair")} ${booked === 1 ? "is" : "are"} booked`;
  const low = status === "empty" ? "Empty" : "Low";
  return only(
    ticket({
      face: {
        face: "ring",
        alt: `${x} ring, ${cycles} of ${ring.cycle_capacity} cycles left`,
        data: {
          hollow: drawn(ring.id),
          left: cycles,
          of: ring.cycle_capacity,
          ...(status && { low: true }),
        },
      },
      say: `${status ? "" : "About "}${plural(left, "pair")} left on the ${x} ring`,
      note: `${cycles} of ${ring.cycle_capacity} cycles`,
      above: [
        ...(status
          ? [
              text(
                `${textEmoji("ring_low")} **${low}${booked ? `,** and ${waits}` : "**"}`,
              ),
            ]
          : booked
            ? [
                text(
                  `${textEmoji("reserved")} ${plural(booked, "pair")} booked, not counted yet`,
                ),
              ]
            : []),
        pick(`hollows:more:${target}`, "Something else", [
          { label: "Set ring life", value: "remaining" },
          { label: "Replace ring", value: "replace" },
          {
            label: "Take out of use",
            value: "off",
            note: "Nobody can book it",
          },
        ]),
        row(
          status
            ? [
                press("replace", `hollows:replace:${target}`, { look: "main" }),
                press("log", log, { look: "plain" }),
                rings,
              ]
            : [press("log", log), rings],
        ),
      ],
    }),
  );
}

export const replaceQuestion = (ring: Ring) =>
  only(
    sentence({
      say: `Is a new ${hollowSize(ring.id)} ring on the machine?`,
      note: `Its life starts again at ${ring.cycle_capacity} cycles`,
      buttons: [
        press(
          "replace",
          `hollows:replace-confirm:${ringTarget(ring, ring.epoch)}`,
          {
            label: "Yes, it's new",
            look: "yes",
          },
        ),
        press("back", `hollows:ring-back:${ring.id}`),
      ],
    }),
  );

export const logged = (
  ring: Ring,
  uses: number,
  cycles: number,
  usageId: string,
) =>
  only(
    sentence({
      mark: "complete",
      say: `${plural(uses, "pair")} on ${hollowSize(ring.id)} ${uses === 1 ? "is" : "are"} logged, ${cycles} cycles`,
      note: `About ${plural(lifeOf(ring).left, "pair")} left on the ring`,
      buttons: [
        press("undo", `hollows:unlog:${usageId}`),
        press("ring", `hollows:ring:${ring.id}`),
      ],
    }),
  );

export const logForm = (
  stock: readonly HollowStock[],
  passes: number,
  hollow: string,
  epoch: number,
) =>
  form(equipmentTarget("hollows:usage-submit", epoch), "Log sharpening", [
    F.select(
      "hollow",
      "Hollow",
      HOLLOW_CATALOG.filter(
        (h) => h.id === hollow || stock.some((s) => s.id === h.id && s.enabled),
      ).map((h) => ({
        label: hollowSize(h.id),
        value: h.id,
        on: h.id === hollow,
      })),
    ),
    F.write("uses", "Pairs sharpened", { must: true, max: 4, value: "1" }),
    F.write("cycles", "Passes per blade", {
      must: true,
      max: 2,
      value: String(passes),
    }),
  ]);

export const lifeForm = (ring: Ring) => {
  const { cycles } = lifeOf(ring);
  return form(
    `hollows:remaining-submit:${ringTarget(ring, ring.epoch)}`,
    "Set ring life",
    [
      F.say(
        `**${hollowSize(ring.id)} ring, ${cycles} of ${ring.cycle_capacity} cycles left**`,
      ),
      F.write("remaining", "Cycles left", {
        must: true,
        max: 6,
        value: String(cycles),
        hint: `0 to ${ring.cycle_capacity}`,
      }),
    ],
  );
};

export type Statistics = {
  /** The month of the first sharpening on record. */
  since?: string;
  pairs: number;
  cycles: number;
  changes: number;
  skaters: number;
  skipped: number;
  reserved: number;
  cancelled: number;
  /** Rings in use that need replacing. */
  lowRings: number;
  hollows: readonly { id: string; pairs: number }[];
  members: readonly {
    id: string;
    name: string;
    pairs: number;
    reserved: number;
    cancelled: number;
  }[];
};

const memberPicker = (member?: string) => {
  const picker = new UserSelectMenuBuilder()
    .setCustomId("sharpen:stats:member")
    .setPlaceholder("Pick a member");
  if (member) picker.setDefaultUsers(member);
  return new ActionRowBuilder<UserSelectMenuBuilder>()
    .addComponents(picker)
    .toJSON();
};

/** `member`: one person, from a picker on a message posted earlier. */
export function statistics(
  stats: Statistics,
  tab: "overview" | "hollows" | "people",
  member?: string,
) {
  const counted = (n: number) => plural(n, "pair");
  const to = [
    ["overview", "byoverview"],
    ["hollows", "byhollow"],
    ["people", "bymember"],
  ] as const;
  const [busiest] = stats.hollows;
  const [top] = stats.members.filter((m) => m.pairs);
  const one = stats.members.find((m) => m.id === member);
  // The picture has five bars: whoever comes after them stands in words.
  const rest = (lines: readonly string[]) => lines.slice(5, 20);
  const [say, facts]: [string, Fact[]] = member
    ? [
        one
          ? `${name(one.name)} had ${counted(one.pairs)}`
          : "No sharpenings yet",
        one
          ? [
              `${textEmoji("reserved")} **Reserved:** ${one.reserved}`,
              `${textEmoji("cancel")} **Cancelled:** ${one.cancelled}`,
            ]
          : [],
      ]
    : !stats.pairs
      ? ["No sharpenings yet", []]
      : tab === "hollows" && busiest
        ? [
            `${hollowSize(busiest.id)} does most of the work, ${counted(busiest.pairs)}`,
            rest(
              stats.hollows.map(
                (h) =>
                  `${hollowMark(h.id)} **${hollowSize(h.id)}:** ${counted(h.pairs)}`,
              ),
            ),
          ]
        : tab === "people" && top
          ? [
              `${name(top.name)} had the most, ${counted(top.pairs)}`,
              rest(
                stats.members
                  .filter((m) => m.pairs)
                  .map((m) => `**${name(m.name)}** ${counted(m.pairs)}`),
              ),
            ]
          : [
              `${counted(stats.pairs)} sharpened${stats.skipped ? `, ${stats.skipped} not` : ""}`,
              [
                ["cycles", "Cycles", String(stats.cycles)],
                ...(stats.changes
                  ? [
                      [
                        "hollow_change",
                        "Hollow changes",
                        String(stats.changes),
                      ] as Fact,
                    ]
                  : []),
                ["pos_s", "Skaters", String(stats.skaters)],
              ],
            ];
  const bars =
    member || !stats.pairs
      ? []
      : tab === "people"
        ? stats.members
            .filter((m) => m.pairs)
            .map((m) => ({ word: m.name, pairs: m.pairs }))
        : stats.hollows.map((h) => ({
            word: hollowSize(h.id).replace("″", ""),
            pairs: h.pairs,
          }));
  return only(
    ticket({
      say,
      ...(bars.length
        ? { face: tallyPicture(bars, stats.pairs, stats.since) }
        : stats.since && { note: `Since ${stats.since}` }),
      facts,
      // Anybody's own facts, by Discord's member picker.
      ...((member || tab === "people") && { above: [memberPicker(member)] }),
      buttons: [
        to.map(([view, action]) =>
          press(action, `sharpen:stats:${view}`, {
            look: view === tab && !member ? "main" : "plain",
          }),
        ) as [Button, Button, Button],
        [press("rings", "hollows:rings:all")],
      ],
    }),
  );
}
