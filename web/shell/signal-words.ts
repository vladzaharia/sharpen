const time = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
});
const day = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

const savedWords = (at: number, now: number) =>
  new Date(at).toDateString() === new Date(now).toDateString()
    ? `Saved at ${time.format(at)}.`
    : `Saved ${day.format(at)}.`;

/** What the strip says, in two parts. */
export function signalWords(
  {
    on,
    savedAt,
    waiting,
    sent,
    still,
  }: {
    on: boolean;
    savedAt?: number;
    waiting: number;
    sent: number;
    still: boolean;
  },
  now = Date.now(),
): [string, string?] {
  if (on) return ["Back.", sent > 0 ? `${sent} sent.` : undefined];
  if (still) return ["Still no signal."];
  return [
    "No signal.",
    waiting
      ? `${waiting} to send.`
      : savedAt === undefined
        ? undefined
        : savedWords(savedAt, now),
  ];
}
