import { InputError } from "./errors";
import { parseLocalTime } from "./local-time";
import { sessionStatus } from "./session-state";

export { InputError } from "./errors";
export { parseLocalTime } from "./local-time";

import { type Interaction, isSnowflake } from "./protocol";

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
  /** Who had a slot when the session was cancelled; the unsettled reservations are gone. */
  had?: { user_id: string; player_name?: string | null; user_name?: string }[];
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
    throw new InputError("Choose between 1 and 20 slots.", "slots");
  }
  const startsAt = parseLocalTime(`${date} ${time}`, timezone);
  if (startsAt <= now)
    throw new InputError("Choose a sharpening time in the future.", "date");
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
