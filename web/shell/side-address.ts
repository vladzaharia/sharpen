/** What the parts of one long Settings side were called, and the side each has now. */
const PARTS: Record<string, string> = {
  subs: "sub-requests",
  reminders: "reminders",
  duties: "duties",
  trips: "trips",
  positions: "profile",
  phone: "profile",
};
/** What stands after these names goes along. */
const DEEP = ["duties", "trips"];

/** The side an address asks for, by the name it has today. */
export function sideNow(value: string): string {
  const [name, part = "", ...rest] = value.split("/");
  if (name !== "settings") return value;
  const to = Object.hasOwn(PARTS, part) ? PARTS[part] : undefined;
  if (!to) return "settings";
  return (DEEP.includes(to) ? [to, ...rest] : [to]).filter(Boolean).join("/");
}
