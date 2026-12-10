import { Temporal } from "@js-temporal/polyfill";
import { MapPin } from "lucide-react";
import { useEffect, useState } from "react";
import { lockerRoomName } from "../../../src/copy";
import { clock, dayLabel } from "../../team/format";
import type { Game } from "./ops";

/** A seven-segment digit: a top bar, a middle bar, a bottom bar and four sides, drawn on a 10 by 18 grid. */
const T = 2;
const bar = (y: number) =>
  `M1.2 ${y} L2.6 ${y - T / 2} H7.4 L8.8 ${y} L7.4 ${y + T / 2} H2.6 Z`;
const side = (x: number, from: number, to: number) =>
  `M${x} ${from} L${x + T / 2} ${from + 1.4} V${to - 1.4} L${x} ${to} L${x - T / 2} ${to - 1.4} V${from + 1.4} Z`;
/** a top, b upper right, c lower right, d bottom, e lower left, f upper left, g middle */
const SEGMENTS = {
  a: bar(1),
  b: side(9, 1.6, 8.4),
  c: side(9, 9.6, 16.4),
  d: bar(17),
  e: side(1, 9.6, 16.4),
  f: side(1, 1.6, 8.4),
  g: bar(9),
};
const LIT: Record<string, string> = {
  "0": "abcdef",
  "1": "bc",
  "2": "abged",
  "3": "abgcd",
  "4": "fgbc",
  "5": "afgcd",
  "6": "afgedc",
  "7": "abc",
  "8": "abcdefg",
  "9": "abcdfg",
};

function Digit({ value }: { value: string }) {
  const lit = LIT[value] ?? "";
  return (
    <svg className="gd-digit" viewBox="0 0 10 18" aria-hidden focusable="false">
      {Object.entries(SEGMENTS).map(([name, path]) => (
        <path key={name} d={path} data-on={lit.includes(name) || undefined} />
      ))}
    </svg>
  );
}

function Colon() {
  return (
    <svg className="gd-colon" viewBox="0 0 4 18" aria-hidden focusable="false">
      <rect x="1" y="4" width="2.4" height="2.4" data-on />
      <rect x="1" y="11.6" width="2.4" height="2.4" data-on />
    </svg>
  );
}

/** The characters of a time, each with a key that stays put as the digits change. */
const glyphs = (time: string) => {
  const seen = new Map<string, number>();
  return [...time].map((char) => {
    const n = (seen.get(char) ?? 0) + 1;
    seen.set(char, n);
    return { id: `${char}${n}`, char };
  });
};

/** The start time on a seven-segment scoreboard; the words stay in the page for readers. */
export function Scoreboard({
  seconds,
  timeZone,
}: {
  seconds: number;
  timeZone: string;
}) {
  const [time, meridiem] = clock(seconds, timeZone).split(" ");
  return (
    <p className="gd-clock">
      <span className="sr-only">{clock(seconds, timeZone)}</span>
      <span className="gd-clock-face" aria-hidden>
        {glyphs(time ?? "").map(({ id, char }) =>
          char === ":" ? <Colon key={id} /> : <Digit key={id} value={char} />,
        )}
        <span className="gd-meridiem">{meridiem}</span>
      </span>
    </p>
  );
}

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

/** A crest: the team's logo, or its initials when it has none. */
export function Crest({ name, logo }: { name: string; logo?: string | null }) {
  return logo ? (
    <img className="gd-crest" src={logo} width={56} height={56} alt="" />
  ) : (
    <span className="gd-crest gd-crest--initials" aria-hidden>
      {name
        .split(/\s+/)
        .map((word) => word[0])
        .join("")
        .slice(0, 2)
        .toUpperCase()}
    </span>
  );
}

/** The game at a glance: both teams, the start on the scoreboard, and where. */
export function Hero({ game, title }: { game: Game; title: string }) {
  const now = useNow();
  const left = game.startsAt - now / 1000;
  const rink = (game.rink ?? "").trim();
  const opponent = game.opponent ? String(game.opponent) : "";
  return (
    <section className="gd-hero">
      <h2 className="sr-only">{title}</h2>
      <div className="gd-side">
        <Crest name={game.team?.name ?? "Home"} logo={game.team?.logo} />
        <span aria-hidden>{game.team?.name}</span>
      </div>
      <div className="gd-mid">
        <p className="gd-day">{relativeDay(game, now)}</p>
        <Scoreboard seconds={game.startsAt} timeZone={game.timeZone} />
        <p className="gd-countdown">
          {left > 0 && left <= COUNTDOWN
            ? `Puck drop in ${duration(left)}`
            : ""}
        </p>
        {rink && (
          <p className="gd-rink">
            <MapPin size={14} aria-hidden /> {rink}
          </p>
        )}
      </div>
      <div className="gd-side">
        <Crest name={opponent || "Away"} logo={game.opponentLogo} />
        <span aria-hidden>{opponent}</span>
      </div>
    </section>
  );
}

/** Where to dress and which jersey, in words. */
export function Facts({ game }: { game: Game }) {
  const facts = [
    game.lockerRoom ? lockerRoomName(game.lockerRoom) : null,
    game.jersey === "dark" || game.jersey === "light"
      ? `${game.jersey === "dark" ? "Dark" : "Light"} jersey`
      : null,
  ].filter(Boolean);
  if (!facts.length) return null;
  return <p className="gd-facts">{facts.join(" · ")}</p>;
}
