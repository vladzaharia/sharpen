import { type ReactNode, useMemo, useRef } from "react";
import { paintProps } from "../../../../packages/ui/src/paint";
import {
  type Scrimmage,
  type ScrimmageSkater,
  scrimmageKey,
  skaterChoices,
} from "../../../../src/team/coaching/scrimmage-types";
import { dayLabel } from "../../../team/format";
import { Reel, useFilm } from "../film";
import { useWide } from "../replay/use-wide";
import { Deck } from "./deck";
import { Hour } from "./hour";
import { goalsOf, lengthOf, shiftsOf } from "./hour-model";
import { Lists } from "./lists";
import { Now } from "./now";

/** One scrimmage: its film, the hour under it and whose evening is open. The film keeps its place
 * when another jersey is opened. */
export function Evening({
  session,
  skater,
  who,
  busy,
  choose,
  watch,
  lesson,
  review,
  numbers,
  film: study,
  place,
  children,
}: {
  session: Scrimmage;
  skater?: ScrimmageSkater;
  /** The open jersey as this reader knows it: "You", a name or "#8". */
  who?: string;
  busy: boolean;
  choose(number: number): void;
  watch(at: number, shift?: number): void;
  lesson: boolean;
  /** The way to what was written about it. */
  review: ReactNode;
  numbers: ReactNode;
  film?: ReactNode;
  place?: ReactNode;
  children: ReactNode;
}) {
  const length = lengthOf(session);
  const film = useFilm({
    id: scrimmageKey(session.date),
    start: 0,
    end: length,
  });
  const wide = useWide();
  const goals = useMemo(() => goalsOf(session), [session]);
  const skaters = useMemo(
    () =>
      skaterChoices(session)
        .toSorted((a, b) => a.number - b.number)
        .map((each) => ({
          number: each.number,
          mine: each.number === session.myNumber,
          shifts: shiftsOf(session, each),
        })),
    [session],
  );
  const known = useMemo(
    () => new Set(skaters.map(({ number }) => number)),
    [skaters],
  );
  const lane = skaters.find(({ number }) => number === skater?.number);
  const shifts = lane?.shifts ?? [];
  const stage = useRef<HTMLDivElement>(null);
  const play = (at: number) => {
    // The rows stand far under the film on a phone, and film out of sight stops.
    const { top = 0, bottom = 0 } =
      stage.current?.querySelector(".hone-reel")?.getBoundingClientRect() ?? {};
    if (top < 0 || bottom > innerHeight)
      stage.current?.scrollIntoView({ block: "start", behavior: "instant" });
    film.seek(at);
    film.play();
  };
  return (
    <div className="hone-scrim__page">
      <div {...paintProps("black")} ref={stage} className="hone-scrim__stage">
        <Reel
          film={film}
          label={`Scrimmage, ${dayLabel(session.startsAt)}`}
          draws
          bleed
        />
        <Deck film={film} length={length} />
        <Hour
          film={film}
          goals={goals}
          lanes={lane ? [lane] : skaters}
          length={length}
          busy={busy}
        />
        <Now
          film={film}
          goals={goals}
          shifts={shifts}
          who={who}
          number={skater?.number}
          viewer={session.myNumber}
          known={known}
          choose={choose}
          busy={busy}
          watch={watch}
        >
          {review}
        </Now>
      </div>
      <div
        {...(wide ? paintProps("black") : undefined)}
        className="hone-scrim__you"
      >
        {numbers}
        {children}
      </div>
      <div {...paintProps("black")} className="hone-scrim__below">
        <Lists
          goals={goals}
          shifts={shifts}
          viewer={session.myNumber}
          lesson={lesson}
          film={film}
          busy={busy}
          play={play}
        >
          {study}
        </Lists>
        {place}
      </div>
    </div>
  );
}
