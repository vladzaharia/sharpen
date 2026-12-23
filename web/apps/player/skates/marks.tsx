import { IceSkate, Swords, TrafficCone } from "lucide-react";
import type { ReactNode } from "react";
import { Crest } from "../../../../packages/ui/src";
import { dayNumber, monthName, opponentTeam, weekday } from "../shared";
import type { SkateEntry } from "../skate-log";
import type { Skates } from "./context";

/** Sat over 19, or Dec under 6. */
export function Day({
  at,
  zone,
  month = false,
}: {
  at: number;
  zone: string;
  month?: boolean;
}) {
  return (
    <span className="stride-skates-rest__day">
      {dayNumber(at, zone)}
      <small>{month ? monthName(at, zone) : weekday(at, zone)}</small>
    </span>
  );
}

export const Sign = ({ children }: { children: ReactNode }) => (
  <span className="stride-skates-rest__sign">{children}</span>
);

/** The mark of what was skated: whom it was against, or what it was. */
export function EntryMark({
  entry,
  games,
  size,
}: {
  entry: SkateEntry;
  games: Skates["games"];
  size: number;
}) {
  if (entry.kind === "practice") return <TrafficCone aria-hidden />;
  const game = entry.kind === "game" ? games.get(entry.ref) : undefined;
  if (game) return <Crest team={opponentTeam(game)} size={size} decorative />;
  return entry.kind === "game" ? (
    <Swords aria-hidden />
  ) : (
    <IceSkate aria-hidden />
  );
}
