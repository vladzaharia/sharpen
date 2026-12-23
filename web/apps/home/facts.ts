export type Fact = {
  /** The line that is read first, without its clock. */
  words: string;
  clock?: { time: string; suffix: "AM" | "PM" };
  /** What the line is about: the matchup, or the teams. */
  about?: string;
};

/** "Ice Owls vs Northshore · Tonight 9:30 pm" is one matchup and when it is played. */
export function factOf(context: string): Fact | undefined {
  if (!context) return;
  const time = /\b(\d{1,2}:\d{2})\s+([ap]m)$/i.exec(context);
  const counted = /(?:^|· )(\d+ games? \S+)$/.exec(context);
  const split = time || counted ? context.lastIndexOf(" · ") : -1;
  const about = split === -1 ? undefined : context.slice(0, split);
  const start = split === -1 ? 0 : split + 3;
  if (!time) return { words: context.slice(start), about };
  return {
    words: context.slice(start, time.index).trim(),
    clock: {
      time: time[1] as string,
      suffix: time[2]?.toLowerCase() === "am" ? "AM" : "PM",
    },
    about,
  };
}
