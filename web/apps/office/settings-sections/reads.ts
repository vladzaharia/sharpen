/** What the pictures beside a settings form say, worked out from the form's own values. */

export const minutesOf = (time: string) => {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return hour * 60 + minute;
};

export const clockWords = (minutes: number) => {
  const hour = Math.floor(minutes / 60) % 24;
  const minute = String(minutes % 60).padStart(2, "0");
  return `${hour % 12 || 12}:${minute} ${hour < 12 ? "AM" : "PM"}`;
};

export const spanWords = (minutes: number) => {
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  return (
    [
      days && `${days} ${days === 1 ? "day" : "days"}`,
      hours && `${hours} h`,
      rest && `${rest} min`,
    ]
      .filter(Boolean)
      .join(" ") || "0 min"
  );
};

/** Where a time of day lies on a line from noon to the next noon, in percent. */
export const fromNoon = (minutes: number) =>
  (((minutes + 720) % 1440) / 1440) * 100;

/** The stretches of that line that quiet hours cover; two when they cross noon. */
export function quietBands(start: string, end: string) {
  const from = fromNoon(minutesOf(start));
  const to = fromNoon(minutesOf(end));
  if (from === to) return [];
  if (from < to) return [{ from, width: to - from }];
  return [
    { from, width: 100 - from },
    { from: 0, width: to },
  ].filter((band) => band.width > 0);
}

type Values = Record<string, unknown>;
export const CARDS_TO_TEAMS = "teams";

/** Each place posts go, with what goes there; a channel left unset follows its stand-in. */
export function destinations(values: Values) {
  const set = (id: string) => String(values[id] ?? "");
  const main = set("announcementsChannelId");
  const sessions = set("announcementChannelId") || main;
  const outputs: [string, string, string][] = [
    ["announcementsChannelId", "Announcements", main],
    ["announcementChannelId", "Session posts", sessions],
    ["panelChannelId", "Service panel", set("panelChannelId") || sessions],
    ["gamesChannelId", "Game posts", set("gamesChannelId") || main],
    [
      "captainsChannelId",
      "Captain alerts",
      set("captainsChannelId") || CARDS_TO_TEAMS,
    ],
    ["alertsChannelId", "League alerts", set("alertsChannelId")],
  ];
  const places = new Map<string, string[]>();
  for (const [field, what, channel] of outputs) {
    if (!(field in values)) continue;
    places.set(channel, [...(places.get(channel) ?? []), what]);
  }
  // What goes nowhere is said last.
  return [...places].sort(([a], [b]) => Number(!a) - Number(!b));
}

type Choice = { value: string; parent?: string };

/** How many rinks a follow list covers: a followed region counts each of its rinks. */
export function rinkCount(choices: readonly Choice[], chosen: string[]) {
  const parents = new Set(choices.map((choice) => choice.parent));
  return choices.filter(
    ({ value, parent }) =>
      !parents.has(value) &&
      (chosen.includes(value) || (!!parent && chosen.includes(parent))),
  ).length;
}
