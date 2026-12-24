import type { SweaterColors } from "../../../packages/ui/src/ice";
import type { JerseyColors } from "../../../src/core/jerseys";

/** The longest a slat grows: the last of the usual choices is this far away. */
const FAR = 8;

/** One time that ends the availability, in the pieces a slat shows. */
export type Cutoff = {
  until: number;
  label: string;
  time: string;
  /** "PM", and the day when it is not today. */
  unit: string;
  /** Hours from now, no more than the tallest slat stands for. */
  hours: number;
};

/** The choices from the soonest to the latest. */
export function cutoffs(
  choices: readonly { until: number; label: string }[],
  now: number,
  zone: string,
): Cutoff[] {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: zone });
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    weekday: "short",
  });
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
  });
  const today = date.format(now * 1000);
  return choices
    .map(({ until, label }) => {
      const parts = clock.formatToParts(until * 1000);
      const at = (type: string) =>
        parts.find((part) => part.type === type)?.value ?? "";
      const other = date.format(until * 1000) !== today;
      return {
        until,
        label,
        time: `${at("hour")}:${at("minute")}`,
        unit: other
          ? `${at("dayPeriod")} ${day.format(until * 1000)}`
          : at("dayPeriod"),
        hours: Math.min(FAR, Math.max(0, (until - now) / 3600)),
      };
    })
    .sort((a, b) => a.until - b.until);
}

/** When a team plays next, as the day and the time. */
export function nextUp(startsAt: number, now: number, zone: string) {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: zone });
  const day = date.format(startsAt * 1000);
  const say = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { timeZone: zone, ...options }).format(
      startsAt * 1000,
    );
  const hour = Number(say({ hour: "numeric", hourCycle: "h23" }));
  const near = Math.abs(startsAt - now) < 27 * 86_400;
  return {
    day:
      day === date.format(now * 1000)
        ? hour >= 17
          ? "Tonight"
          : "Today"
        : near
          ? `${say({ weekday: "short" })} ${say({ day: "numeric" })}`
          : say({ month: "short", day: "numeric" }),
    time: say({ hour: "numeric", minute: "2-digit" }),
  };
}

/** The teams whose name holds what was typed. */
export function findTeams<T extends { name: string }>(
  teams: readonly T[],
  typed: string,
) {
  const word = typed.trim().toLocaleLowerCase("en-US");
  return word
    ? teams.filter(({ name }) => name.toLocaleLowerCase("en-US").includes(word))
    : teams;
}

/** The sweater a person wears here. Without a team there is a plain one. */
export function teamSweater(
  team: { color?: string | null; jerseyColors?: JerseyColors } | undefined,
  light = false,
): Partial<SweaterColors> {
  return (
    team?.jerseyColors?.[light ? "away" : "home"] ??
    (team?.color ? { primary: team.color } : {})
  );
}

/** The sub switch as it stands: what is on its way or held for a signal, else what is saved. */
export const subShown = (
  saved: { on: boolean; until: number },
  held?: { until: number | null } | null,
) =>
  held ? { on: held.until !== null, until: held.until ?? saved.until } : saved;

/** Who has not registered finds Register where the club has Stride, else the person's page. */
export const homeProfile = (server: {
  identity?: { unregistered?: true };
  rows: readonly { app: { id: string } }[];
}) =>
  (!server.identity || server.identity.unregistered) &&
  server.rows.some(({ app }) => app.id === "player")
    ? "register"
    : "profile";

/** What the thing in the hand is called. */
export const deviceName = (coarse: boolean, short: number) =>
  coarse && short >= 600 ? "This tablet" : "This phone";
