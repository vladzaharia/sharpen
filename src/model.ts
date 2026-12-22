import { counted, HOLLOW_CHANGE_ORDER, HOLLOW_CHANGE_RULE } from "./copy";
import { escapeMarkdown, richMessage } from "./discord-layout";
import { InputError } from "./errors";
import { parseLocalTime } from "./local-time";
import { sessionLifecycle, sessionStatus } from "./session-state";

export { InputError } from "./errors";
export { parseLocalTime } from "./local-time";

import { componentEmoji, hollowSize, hollowWords, textEmoji } from "./emojis";
import { bookable, type HollowStock } from "./hollows";
import {
  type Interaction,
  isSnowflake,
  type Message,
  type MessageRows,
} from "./protocol";

export interface SessionConfig {
  seriesId?: string;
  id: string;
  guildId: string;
  channelId: string;
  creatorId: string;
  description: string;
  startsAt: number;
  capacity: number;
  priorityRoleId: string | null;
  bookingRoleId?: string | null;
  publicAt: number | null;
  slotMinutes?: number;
  bookingCloseAt?: number;
  cancellationCloseAt?: number;
  publishAt?: number;
  cancelled?: boolean;
}

export type Reservation = {
  slot: number;
  user_id: string;
  hollow_id?: string;
  completed_at?: number | null;
  /** Set by a correction: when the work was first recorded. */
  first_completed_at?: number | null;
  actual_hollow_id?: string | null;
  actual_pairs?: number | null;
  actual_cycles_per_blade?: number | null;
  confirmed_by?: string | null;
  confirmation_note?: string;
  /** The note of the player's latest settled pair in another session. */
  last_note?: string;
  outcome?: string | null;
  // The player's recorded hollow before this completion, kept to restore on correction.
  prior_hollow?: string | null;
  prior_known?: number;
  user_name?: string;
  player_name?: string | null;
  player_number?: string | null;
  hollow_change?: number;
};
/** Someone served without a reservation, in the order they came. Waiting until `completed_at`. */
export type WalkIn = Omit<Reservation, "slot"> & {
  hollow_id: string;
  added_at: number;
  /** The note before the pair was settled, for an undo. */
  prior_note: string;
};

export function parseSession(
  interaction: Interaction,
  now: number,
  timezone?: string,
): SessionConfig {
  if (!interaction.guild_id || !interaction.channel_id || !interaction.member) {
    throw new InputError("Use /sharpen in a server channel.");
  }
  const options = interaction.data?.options;
  if (
    !Array.isArray(options) ||
    options.some((option) => !option || typeof option.name !== "string")
  ) {
    throw new InputError(
      "Provide a date, time, description, and number of slots.",
    );
  }
  const values = new Map(options.map((option) => [option.name, option.value]));
  const date = values.get("date");
  const time = values.get("time");
  const description = values.get("description");
  const capacity = values.get("slots");
  if (
    typeof date !== "string" ||
    typeof time !== "string" ||
    typeof description !== "string"
  ) {
    throw new InputError(
      "Provide a date, time, description, and number of slots.",
    );
  }
  if (!description.trim() || description.length > 200) {
    throw new InputError("Keep the description between 1 and 200 characters.");
  }
  if (
    typeof capacity !== "number" ||
    !Number.isInteger(capacity) ||
    capacity < 1 ||
    capacity > 20
  ) {
    throw new InputError("Choose between 1 and 20 slots.");
  }
  const startsAt = parseLocalTime(`${date} ${time}`, timezone);
  if (startsAt <= now)
    throw new InputError("Choose a sharpening time in the future.");
  const priorityRoleId = values.get("priority_role") ?? null;
  const publicInput = values.get("public_at") ?? null;
  if ((priorityRoleId === null) !== (publicInput === null)) {
    throw new InputError(
      "Set a priority role and a public opening time together, or leave both empty.",
    );
  }
  if (priorityRoleId !== null && !isSnowflake(priorityRoleId)) {
    throw new InputError("Choose a valid Discord role for priority booking.");
  }
  if (priorityRoleId === interaction.guild_id)
    throw new InputError("Choose a role other than @everyone.");
  if (publicInput !== null && typeof publicInput !== "string") {
    throw new InputError("Enter the public opening as YYYY-MM-DD HH:mm.");
  }
  const publicAt =
    publicInput === null ? null : parseLocalTime(publicInput, timezone);
  if (publicAt !== null && (publicAt <= now || publicAt >= startsAt)) {
    throw new InputError(
      "The public opening must be in the future and before sharpening starts.",
    );
  }
  return {
    id: interaction.id,
    guildId: interaction.guild_id,
    channelId: interaction.channel_id,
    creatorId: interaction.member.user.id,
    description: description.trim(),
    startsAt,
    capacity,
    priorityRoleId,
    publicAt,
  };
}

export function phase(
  config: SessionConfig,
  now: number,
): "closed" | "priority" | "open" {
  if (
    sessionStatus(config, now) !== "scheduled" ||
    now >= (config.bookingCloseAt ?? config.startsAt)
  )
    return "closed";
  if (
    config.priorityRoleId &&
    config.publicAt !== null &&
    now < config.publicAt
  )
    return "priority";
  return "open";
}

export function cancelButton(sessionId: string): MessageRows {
  return [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 2,
          label: "Cancel reservation",
          custom_id: `sharpen:cancel:${sessionId}`,
        },
      ],
    },
  ];
}

export function reservationCard(
  config: SessionConfig,
  reservation: Reservation,
  messageUrl?: string,
): Message {
  const time =
    config.startsAt + reservation.slot * (config.slotMinutes ?? 5) * 60;
  const now = Math.floor(Date.now() / 1000);
  const open =
    !reservation.completed_at &&
    !config.cancelled &&
    now < (config.cancellationCloseAt ?? config.startsAt);
  const changeable =
    !reservation.completed_at && phase(config, now) !== "closed";
  return richMessage(
    reservation.hollow_change
      ? escapeMarkdown(config.description)
      : `Slot ${reservation.slot + 1} · ${escapeMarkdown(config.description)}`,
    [
      ...(reservation.hollow_change
        ? [
            `${textEmoji("hollow_change")} ${HOLLOW_CHANGE_RULE} · ${HOLLOW_CHANGE_ORDER}`,
          ]
        : [`Starts <t:${time}:F> · <t:${time}:R>`]),
      `Hollow · ${hollowWords(reservation.hollow_id ?? "radius-1_2")}`,
    ],
    [
      {
        type: 1,
        components: [
          ...(changeable
            ? [
                {
                  type: 2 as const,
                  style: 1 as const,
                  label: "Change hollow",
                  custom_id: `sharpen:change:${config.id}`,
                },
              ]
            : []),
          ...(open
            ? [
                {
                  type: 2 as const,
                  style: 2 as const,
                  label: "Cancel reservation",
                  custom_id: `sharpen:cancel:${config.id}`,
                },
              ]
            : []),
          {
            type: 2 as const,
            style: 2 as const,
            label: "My profile",
            custom_id: "profile:view",
          },
          ...(messageUrl
            ? [
                {
                  type: 2 as const,
                  style: 5 as const,
                  label: "Open post",
                  url: messageUrl,
                  emoji: componentEmoji("calendar"),
                },
              ]
            : []),
        ],
      },
    ],
  );
}

export function renderSession(
  config: SessionConfig,
  reservations: Reservation[],
  now: number,
  stock: HollowStock[] = [],
  canManage?: boolean,
): Message {
  const status = phase(config, now);
  const free = config.capacity - reservations.length;
  const description = escapeMarkdown(config.description);
  const lifecycle = sessionLifecycle(config, now);
  const working = lifecycle === "working";
  const manage: MessageRows =
    canManage === undefined
      ? [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 2,
                label: "View session",
                custom_id: `sharpen:view:${config.id}`,
              },
            ],
          },
        ]
      : canManage
        ? [
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 2,
                  label: "Manage session",
                  custom_id: `sharpen:manage:${config.id}`,
                },
              ],
            },
          ]
        : [];
  if (lifecycle === "cancelled")
    return richMessage(
      `${textEmoji("cancel")} ${description}`,
      [`Was <t:${config.startsAt}:F>`, "", "**Session cancelled**"],
      manage,
      [],
      0x747f8d,
    );
  // The hollow a reservation ended on: the requested one, then the one actually sharpened, then the outcome.
  const result = (r: Reservation) => {
    const requested = r.hollow_id ?? "radius-1_2";
    if (r.outcome === "not-sharpened")
      return `${textEmoji("skipped")} Not sharpened`;
    if (!r.completed_at) return hollowWords(requested);
    return r.actual_hollow_id && r.actual_hollow_id !== r.hollow_id
      ? `${textEmoji("complete")} Sharpened · ${hollowWords(r.actual_hollow_id)}, changed from ${hollowSize(requested)}`
      : `${textEmoji("complete")} Sharpened · ${hollowWords(requested)}`;
  };
  const roster = Array.from({ length: config.capacity }, (_, index) => {
    const reservation = reservations.find((entry) => entry.slot === index);
    if (reservation?.hollow_change) return null;
    return `${index + 1}. <t:${config.startsAt + index * (config.slotMinutes ?? 5) * 60}:t>${reservation ? ` · <@${reservation.user_id}> · ${result(reservation)}` : ""}`;
  }).filter((row): row is string => row !== null);
  const changes = reservations.filter((r) => r.hollow_change);
  if (changes.length)
    roster.push(
      `**${textEmoji("hollow_change")} ${HOLLOW_CHANGE_RULE} · sharpened last**`,
      ...changes.map(
        (r) =>
          `<@${r.user_id}> · ${r.completed_at || r.outcome === "not-sharpened" ? result(r) : `to ${hollowWords(r.hollow_id ?? "radius-1_2")}`}`,
      ),
    );
  if (lifecycle === "complete" || working)
    return richMessage(
      `${textEmoji(working ? "blade" : "complete")} ${description}`,
      [
        `Starts <t:${config.startsAt}:F>`,
        working ? "**In progress**" : "**Session complete**",
        "",
        ...roster,
      ],
      manage,
      [],
      working ? 0xdb8e3c : 0x28a07c,
    );
  const available = stock.filter(bookable);
  return richMessage(
    description,
    [
      `Starts <t:${config.startsAt}:F> · <t:${config.startsAt}:R>`,
      status === "closed"
        ? "**Reservations closed**"
        : free === 0
          ? `**Full** · ${counted(config.capacity, "slot")}`
          : `**${free} of ${counted(config.capacity, "slot")} left**`,
      ...(status === "priority"
        ? [
            `${textEmoji("privacy")} <@&${config.priorityRoleId}> books first · everyone <t:${config.publicAt}:R>`,
          ]
        : []),
      ...(config.bookingRoleId
        ? [
            `${textEmoji("privacy")} Only <@&${config.bookingRoleId}> can reserve`,
          ]
        : []),
      "",
      ...roster,
      ...(available.length
        ? [
            "",
            `Hollows · ${available.map((h) => hollowWords(h.id)).join(" · ")}`,
          ]
        : []),
    ],
    [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 1,
            label: "Reserve slot",
            custom_id: `sharpen:reserve:${config.id}`,
            disabled:
              status === "closed" ||
              free === 0 ||
              (stock.length > 0 && available.length === 0),
          },
          {
            type: 2,
            style: 2,
            label: "Cancel reservation",
            custom_id: `sharpen:cancel:${config.id}`,
            disabled:
              Boolean(config.cancelled) ||
              now >= (config.cancellationCloseAt ?? config.startsAt) ||
              reservations.every((r) => Boolean(r.completed_at)),
          },
          ...(manage[0]?.components ?? []),
        ],
      },
    ],
    [],
    status === "closed" ? 0x747f8d : free === 0 ? 0xdb8e3c : 0x28a07c,
  );
}
