import { Crest } from "../../../../packages/ui/src";
import { GameDetailsLink } from "../game-link";
import { dayWord } from "../next/words";
import { dayNumber, opponentTeam, useTabletUp, weekday } from "../shared";
import { entryName, useSkates } from "./context";
import { keyLap, laps, usedOf } from "./cycle";
import { EntryMark } from "./marks";

/** The life of a cut: one slat a skate, with what was skated on it. */
export function Laps() {
  const { data, log, pairId, games, booked, now, zone, open } = useSkates();
  const size = useTabletUp() ? 40 : 30;
  const pair = log.log?.pairs.find(({ id }) => id === pairId);
  if (!log.log || !pair) return null;
  const skates = usedOf(log.log, pair.id, data);
  const coming = [...games.values()]
    .filter((game) => game.startsAt > now && game.mine?.status !== "out")
    .sort((a, b) => a.startsAt - b.startsAt)
    .map(({ id, startsAt }) => ({ id, at: startsAt }));
  const all = laps(skates, pair.interval, coming, booked[0]?.startsAt ?? null);
  if (all.length > 40) return null;
  const many = all.length > 7;
  const word = (at: number) =>
    dayWord(at, now, zone) === "Today"
      ? "Today"
      : many
        ? String(dayNumber(at, zone))
        : at > now
          ? dayWord(at, now, zone)
          : `${weekday(at, zone)} ${dayNumber(at, zone)}`;
  return (
    <ol
      className={`stride-skates__laps${many ? " is-many" : ""}${all.length > 10 ? " is-thin" : ""}`}
      style={{ "--n": all.length } as React.CSSProperties}
      aria-label={`${skates.length} of ${pair.interval} skates`}
    >
      {all.map((lap, index) => {
        const key = keyLap(all, index) ? "is-key " : "";
        if (lap.kind === "empty")
          return (
            <li key={lap.id} aria-hidden>
              <span>
                <i />
              </span>
            </li>
          );
        if (lap.kind === "coming") {
          const game = games.get(lap.id);
          return (
            <li key={lap.id} className={`${key}${lap.fresh ? "is-fresh" : ""}`}>
              <GameDetailsLink origin="sharpening" gameId={lap.id}>
                <i>
                  {game && (
                    <Crest team={opponentTeam(game)} size={size} decorative />
                  )}
                </i>
                <span className="stride-skates__lap-day">{word(lap.at)}</span>
              </GameDetailsLink>
            </li>
          );
        }
        return (
          <li key={lap.entry.id} className={`${key}is-on`}>
            <button
              type="button"
              aria-label={`${entryName(lap.entry, games)}, ${weekday(lap.entry.at, zone)} ${dayNumber(lap.entry.at, zone)}`}
              onClick={() => open({ is: "skate", entry: lap.entry })}
            >
              <i>
                <EntryMark entry={lap.entry} games={games} size={size} />
              </i>
              <span className="stride-skates__lap-day">
                {word(lap.entry.at)}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
