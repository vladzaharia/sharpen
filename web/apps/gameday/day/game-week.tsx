import { useSessionClock } from "../../../session-clock";
import type { Home } from "../data";
import { rallyJobs } from "../jobs";
import { type Day, DayProvider } from "./context";
import { ByeWeek } from "./gate";
import { RallyNext } from "./stage";

/** A day without a game: the next one on the calendar, or the week off. */
export function GameWeek({
  home,
  guild,
  online,
}: {
  home: Home;
  guild: string;
  online: boolean;
}) {
  const now = useSessionClock(home.upcoming, home.timeZone, home.serverClock);
  const day: Day = {
    home,
    guild,
    online,
    now,
    zone: home.timeZone,
    plus: home.team.hone === "plus",
  };
  return (
    <DayProvider value={day}>
      {home.upcoming.length ? (
        <RallyNext
          jobs={rallyJobs({
            now,
            step: "lineup",
            today: null,
            upcoming: home.upcoming,
            played: home.played,
            minDressed: home.team.minDressed,
            roll: { here: 0, total: 0, missing: 0 },
            replied: new Set(),
          })}
        />
      ) : (
        <ByeWeek />
      )}
    </DayProvider>
  );
}
