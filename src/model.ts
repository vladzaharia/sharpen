import { escapeMarkdown, richMessage } from "./discord-layout";
import { InputError } from "./errors";
import { parseLocalTime } from "./local-time";
import { sessionStatus, workOpen } from "./session-state";

export { InputError } from "./errors";
export { parseLocalTime } from "./local-time";

import { componentEmoji, textEmoji, textHollowEmoji } from "./emojis";
import {
  bookable,
  type HollowStock,
  hollowImage,
  hollowLabel,
} from "./hollows";
import {
  type Interaction,
  isSnowflake,
  type Message,
  type MessageRows,
} from "./protocol";

export const SLOT_SECONDS = 5 * 60;
export { DEFAULT_TIMEZONE } from "./zones";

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
  actual_hollow_id?: string | null;
  actual_pairs?: number | null;
  actual_cycles_per_blade?: number | null;
  confirmed_by?: string | null;
  confirmation_note?: string;
  outcome?: string | null;
  user_name?: string;
  player_name?: string | null;
  player_number?: string | null;
  hollow_change?: number;
};

export interface Delivery {
  id: string;
  applicationId: string;
  token: string;
}

export interface BookingAction extends Delivery {
  action: "reserve" | "cancel";
  guildId: string;
  channelId: string;
  userId: string;
  roles: string[];
}

export function canCreate(
  interaction: Interaction,
  organizerRole?: string,
): boolean {
  if (!interaction.member) return false;
  if (!organizerRole) return true;
  const permissions = interaction.member.permissions ?? "0";
  const administrator =
    /^\d+$/.test(permissions) && (BigInt(permissions) & 8n) !== 0n;
  return administrator || interaction.member.roles.includes(organizerRole);
}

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
      "Set priority_role and public_at together, or leave both empty.",
    );
  }
  if (priorityRoleId !== null && !isSnowflake(priorityRoleId)) {
    throw new InputError("Choose a valid Discord role for priority booking.");
  }
  if (publicInput !== null && typeof publicInput !== "string") {
    throw new InputError("Use YYYY-MM-DD HH:mm for public_at.");
  }
  const publicAt =
    publicInput === null ? null : parseLocalTime(publicInput, timezone);
  if (publicAt !== null && (publicAt <= now || publicAt >= startsAt)) {
    throw new InputError(
      "public_at must be in the future and before sharpening starts.",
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
          label: "Cancel Reservation",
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
  const open =
    !reservation.completed_at &&
    !config.cancelled &&
    Math.floor(Date.now() / 1000) <
      (config.cancellationCloseAt ?? config.startsAt);
  return richMessage(
    `${textEmoji("reserved")} Your reservation`,
    [
      escapeMarkdown(config.description),
      reservation.hollow_change
        ? "Hollow change · Sharpened last"
        : `<t:${time}:F> · <t:${time}:R>`,
      textHollowEmoji(reservation.hollow_id ?? "radius-1_2"),
    ],
    [
      {
        type: 1,
        components: [
          ...(open
            ? [
                {
                  type: 2 as const,
                  style: 1 as const,
                  label: "Change Hollow",
                  custom_id: `sharpen:change:${config.id}`,
                  emoji: componentEmoji("blade"),
                },
                {
                  type: 2 as const,
                  style: 2 as const,
                  label: "Cancel Reservation",
                  custom_id: `sharpen:cancel:${config.id}`,
                },
              ]
            : []),
          {
            type: 2 as const,
            style: 2 as const,
            label: "My Profile",
            custom_id: "profile:view",
          },
          ...(messageUrl
            ? [
                {
                  type: 2 as const,
                  style: 5 as const,
                  label: "Open Post",
                  url: messageUrl,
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
  const lifecycle = sessionStatus(config, now);
  const working = lifecycle === "complete" && workOpen(config, now);
  const manage: MessageRows =
    canManage === undefined
      ? [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 2,
                label: "View Session",
                custom_id: `sharpen:view:${config.id}`,
                emoji: componentEmoji("calendar"),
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
                  label: "Manage Session",
                  custom_id: `sharpen:manage:${config.id}`,
                  emoji: componentEmoji("settings"),
                },
              ],
            },
          ]
        : [];
  if (lifecycle === "cancelled")
    return richMessage(
      `${textEmoji("cancel")} Skate sharpening`,
      [description, `<t:${config.startsAt}:F>`, "", "**Session cancelled**"],
      manage,
      [],
      0x747f8d,
    );
  const roster = Array.from({ length: config.capacity }, (_, index) => {
    const reservation = reservations.find((entry) => entry.slot === index);
    if (reservation?.hollow_change) return null;
    const actual = reservation?.actual_hollow_id;
    return `${index + 1}. ${reservation?.hollow_change ? "After standard slots" : `<t:${config.startsAt + index * (config.slotMinutes ?? 5) * 60}:t>`} · ${reservation ? `<@${reservation.user_id}> · ${reservation.outcome === "not-sharpened" ? "Not sharpened" : `${textHollowEmoji(reservation.hollow_id ?? "radius-1_2")}${actual && actual !== reservation.hollow_id ? ` → ${textHollowEmoji(actual)}` : ""}${reservation.hollow_change ? ` · ${textEmoji("hollow_change")} Hollow change · 10 passes` : ""}${reservation.completed_at ? " ✓" : ""}`}` : "Available"}`;
  }).filter((row): row is string => row !== null);
  const changes = reservations.filter((r) => r.hollow_change);
  if (changes.length)
    roster.push(
      `**${textEmoji("hollow_change")} Hollow changes · 10 passes · sharpened last**`,
      ...changes.map(
        (r) =>
          `<@${r.user_id}> · ${textHollowEmoji(r.hollow_id ?? "radius-1_2")}${r.actual_hollow_id && r.actual_hollow_id !== r.hollow_id ? ` → ${textHollowEmoji(r.actual_hollow_id)}` : ""}${r.completed_at ? " ✓" : ""}`,
      ),
    );
  if (lifecycle === "complete")
    return richMessage(
      `${textEmoji(working ? "sharpen" : "complete")} Skate sharpening`,
      [
        description,
        `<t:${config.startsAt}:F>`,
        working ? "**In progress**" : "**Session complete**",
        "",
        ...roster,
      ],
      manage,
      [],
      working ? 0x5865f2 : 0x28a07c,
    );
  const available = stock.filter(bookable);
  return richMessage(
    `${textEmoji("sharpen")} Skate sharpening`,
    [
      description,
      `<t:${config.startsAt}:F> · <t:${config.startsAt}:R>`,
      `**${status === "closed" ? "Bookings closed" : `${free} of ${config.capacity} slots available`}**`,
      ...(status === "priority"
        ? [
            `🔒 <@&${config.priorityRoleId}> first · Everyone <t:${config.publicAt}:R>`,
          ]
        : []),
      ...(config.bookingRoleId
        ? [`${textEmoji("privacy")} Booking role: <@&${config.bookingRoleId}>`]
        : []),
      "",
      ...roster,
      ...(available.length
        ? ["", ...available.map((h) => textHollowEmoji(h.id))]
        : []),
    ],
    [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 1,
            label: "Reserve Slot",
            custom_id: `sharpen:reserve:${config.id}`,
            disabled:
              status === "closed" ||
              free === 0 ||
              (stock.length > 0 && available.length === 0),
            emoji: componentEmoji("blade"),
          },
          {
            type: 2,
            style: 2,
            label: "Cancel Reservation",
            emoji: componentEmoji("cancel"),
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
    available[0]
      ? [
          {
            url: hollowImage(available[0].id),
            description: hollowLabel(available[0].id),
          },
        ]
      : [],
    status === "closed"
      ? 0x747f8d
      : free === 0
        ? 0xdb8e3c
        : status === "priority"
          ? 0x5865f2
          : 0x28a07c,
  );
}
