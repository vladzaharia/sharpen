import { Temporal } from "@js-temporal/polyfill";
import { DoorOpen, Shirt } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { lockerRoomName, startShort } from "../../../src/copy";
import { type Fact, FactsRow, GameHero } from "../../brand";
import { SegmentTime } from "../../brand/data";
import { clock, dayLabel } from "../../team/format";
import type { Game } from "./ops";
import { readShort, subscribeShort } from "./roll-bar";

/** Updates on the minute, so a countdown never goes stale on a screen that stays open. */
export function useNow(every = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(tick);
  }, [every]);
  return now;
}

const duration = (seconds: number) => {
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
};

/** Today, Tomorrow, or the day itself, in the game's time zone. */
export function relativeDay(
  game: { startsAt: number; timeZone: string },
  nowMs: number,
) {
  const today = Temporal.Instant.fromEpochMilliseconds(nowMs)
    .toZonedDateTimeISO(game.timeZone)
    .toPlainDate();
  const day = Temporal.Instant.fromEpochMilliseconds(game.startsAt * 1000)
    .toZonedDateTimeISO(game.timeZone)
    .toPlainDate();
  const days = today.until(day, { largestUnit: "days" }).days;
  return days === 0
    ? "Today"
    : days === 1
      ? "Tomorrow"
      : dayLabel(game.startsAt, game.timeZone);
}

const COUNTDOWN = 3 * 3600;

/** The game at a glance, from the kit: both crests, the day, the start on the scoreboard and where. */
export function Hero({
  game,
}: {
  game: Pick<
    Game,
    "team" | "opponent" | "opponentLogo" | "startsAt" | "timeZone" | "rink"
  > & { status?: string };
}) {
  const now = useNow();
  const short = useSyncExternalStore(subscribeShort, readShort);
  const left = game.startsAt - now / 1000;
  const [time = "", period] = clock(game.startsAt, game.timeZone).split(
    "\u00a0",
  );
  const team = (name: string, logoUrl?: string | null) => ({ name, logoUrl });
  return (
    <GameHero
      left={team(game.team?.name ?? "", game.team?.logo)}
      right={team(
        game.opponent ? String(game.opponent) : "",
        game.opponentLogo,
      )}
      top={{ text: relativeDay(game, now) }}
      under={
        <span className="gd-countdown">
          {[
            game.status !== "cancelled" &&
            game.status !== "postponed" &&
            left > 0 &&
            left <= COUNTDOWN
              ? `Puck drop in ${duration(left)}`
              : "",
            short ? startShort(short) : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      }
      rink={(game.rink ?? "").trim() || undefined}
    >
      <SegmentTime time={time} period={period === "PM" ? "PM" : "AM"} />
    </GameHero>
  );
}

/** Where to dress and which jersey, in words. */
export function Facts({ game }: { game: Pick<Game, "lockerRoom" | "jersey"> }) {
  const items: Fact[] = [];
  if (game.lockerRoom)
    items.push({ icon: DoorOpen, text: lockerRoomName(game.lockerRoom) });
  if (game.jersey === "dark" || game.jersey === "light")
    items.push({
      icon: Shirt,
      text: `${game.jersey === "dark" ? "Dark" : "Light"} jersey`,
    });
  return items.length ? <FactsRow items={items} /> : null;
}
