import type { ReactNode } from "react";
import { rinkGuideFor } from "../../../src/core/rink-guides";
import { GameHero, type gameMatchup } from "../../brand";
import { UnderRinkGuide } from "../../rinks/browse";
import { RinkActions, type RoomContext } from "../../rinks/report";
import { Sheet } from "../../ui";
import { CalendarTime } from "./row";

type Clock = { startsAt: number; endsAt: number; timeZone: string };

/** The two calendars share the scoreboard and rink. Answers and captain
 * controls come from the screen that owns the corresponding permissions. */
export function GameOverview({
  kind,
  matchup,
  clock,
  now,
  jersey,
  rink,
  place,
  context,
  guide,
  children,
  footer,
  busy,
  close,
}: {
  kind: string;
  matchup: ReturnType<typeof gameMatchup>;
  clock: Clock;
  now: number;
  jersey?: string | null;
  rink?: string;
  place?: string;
  context: RoomContext;
  guide: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  busy?: boolean;
  close: () => void;
}) {
  const title =
    kind === "practice"
      ? "Practice"
      : kind === "scrimmage"
        ? "Scrimmage"
        : kind === "playoff"
          ? "Playoff game"
          : "Game";
  const venue = rinkGuideFor(rink);
  return (
    <UnderRinkGuide>
      <Sheet
        title={title}
        onClose={close}
        busy={busy}
        className="calendar-details"
        footer={footer}
      >
        <div className="calendar-match">
          <GameHero
            {...matchup}
            {...clock}
            now={now}
            jersey={jersey}
            showEnd
            compact
          />
          <CalendarTime {...clock} visitorOnly />
        </div>
        {!venue && (place || rink) && <strong>{place || rink}</strong>}
        <RinkActions context={context} rink={rink} compact link={guide} />
        {children}
      </Sheet>
    </UnderRinkGuide>
  );
}
