/** What a row of the settings index says, worked out from what the settings read holds. */

import { counted, UNKNOWN_CHANNEL, UNKNOWN_ROLE } from "../../../src/copy";
import type { settingsFacts } from "../../../src/settings-facts";
import type { GameSettings } from "../../../src/team/settings";

type Named = readonly { id: string; name: string }[];

const NONE = "None";

const nameIn = (list: Named, id: string) =>
  list.find((item) => item.id === id)?.name;

/** "@Manager, @Captain, 2 more". */
export function roleNames(ids: readonly string[], roles: Named) {
  const names = ids.map((id) => {
    const name = nameIn(roles, id);
    return name ? `@${name}` : UNKNOWN_ROLE;
  });
  const shown = [...new Set(names.slice(0, 2))];
  if (ids.length > 2) shown.push(`${ids.length - 2} more`);
  return shown.join(", ") || NONE;
}

export function channelNames(ids: readonly string[], channels: Named) {
  const names = ids.map((id) => {
    const name = nameIn(channels, id);
    return name ? `#${name}` : UNKNOWN_CHANNEL;
  });
  return [...new Set(names)].join(", ") || NONE;
}

type Facts = ReturnType<typeof settingsFacts>;

export function leagueWords({
  off,
  name,
  linked,
}: Omit<NonNullable<Facts["league"]>, "name"> & { name: string | null }) {
  if (off) return "Updates are off";
  const teams = linked || name ? counted(linked, "team") : "";
  return [name, teams].filter(Boolean).join(", ") || NONE;
}

/** "Barn Owls failed at 4:48 PM"; the day instead once it is not today. */
export function failedWords(
  failed: Facts["failedSync"],
  timeZone: string,
  now: number,
) {
  if (!failed) return;
  const day = (at: number) =>
    new Date(at).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone,
    });
  const when =
    day(failed.at) === day(now)
      ? `at ${new Date(failed.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone })}`
      : day(failed.at);
  return `${failed.name} failed ${when}`;
}

export const bookWords = (on: number) => (on ? `${on} on` : NONE);

/** The server's team defaults, from the values this person is given to edit. */
export function defaultWords(own: Record<string, unknown> | undefined) {
  if (!own) return;
  const { maxSkaters, maxGoalies, dutiesOn } = own;
  const most = (value: unknown, one: string) =>
    typeof value === "number" ? counted(value, one) : `no ${one} maximum`;
  const skaters = most(maxSkaters, "skater");
  const parts = [
    skaters[0]?.toUpperCase() + skaters.slice(1),
    most(maxGoalies, "goalie"),
  ];
  if (Array.isArray(dutiesOn))
    parts.push(
      dutiesOn.length
        ? counted(dutiesOn.length, "duty", "duties")
        : "no duties",
    );
  return parts.join(", ");
}

const REMINDERS: Record<GameSettings["gameday"], string> = {
  noon: "reminder at noon",
  "3h": "reminder 3 hours before",
  off: "no reminder",
};

export function messageWords(
  defaults: Pick<GameSettings, "open_days" | "gameday"> | null,
) {
  if (!defaults) return;
  const { open_days, gameday } = defaults;
  const posts = open_days ? `${counted(open_days, "day")} before` : "Same day";
  return `${posts}, ${REMINDERS[gameday]}`;
}

export function offerWords({
  offerHoldDays,
  offerSweepHours,
}: {
  offerHoldDays?: number;
  offerSweepHours?: number;
}) {
  if (offerHoldDays === undefined || offerSweepHours === undefined) return;
  return `${counted(offerHoldDays, "day")} apart, ${counted(offerSweepHours, "hour")} before`;
}
