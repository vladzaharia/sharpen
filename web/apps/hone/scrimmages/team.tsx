import type { ReactNode } from "react";
import { Climb, JerseyDisc } from "../../../../packages/ui/src";
import {
  type Scrimmage,
  skaterChoices,
} from "../../../../src/team/coaching/scrimmage-types";
import { filmClock, filmFacts } from "../../../../src/team/film-facts";
import { plural } from "../../../team/format";
import { lengthOf } from "./hour-model";
import { Figures } from "./person";
import { Track } from "./track";

/** The team's evening, and everybody who skated in it. */
export function Team({
  session,
  nameOf,
  staff,
  choose,
  busy,
  children,
}: {
  session: Scrimmage;
  nameOf(number: number): string | undefined;
  staff: boolean;
  choose(number: number): void;
  busy: boolean;
  children?: ReactNode;
}) {
  const length = lengthOf(session);
  const skaters = skaterChoices(session);
  return (
    <section className="hone-scrim__person" aria-label="Team">
      <div className="hone-scrim__time">
        <Climb as="h2">
          Time in {session.opponent}
          {session.opponent.endsWith("s") ? "’" : "’s"} end
        </Climb>
        <strong>{session.offensive}%</strong>
      </div>
      <Figures
        items={[
          ...(skaters.length
            ? [
                {
                  label: skaters.length === 1 ? "Skater" : "Skaters",
                  value: skaters.length,
                },
              ]
            : []),
          {
            label: session.goals.length === 1 ? "Goal" : "Goals",
            value: session.goals.length,
          },
          { label: "Length", value: filmClock(length) },
        ]}
      />
      {children}
      {skaters.length ? (
        <section>
          <Climb as="h3">Skaters</Climb>
          <div className="hone-scrim__axis" aria-hidden="true">
            <span>{filmClock(0)}</span>
            <span>{filmClock(Math.floor(length / 2))}</span>
            <span>{filmClock(length)}</span>
          </div>
          <ul className="hone-scrim__bench" aria-label="Skaters">
            {skaters.map((skater) => {
              const mine = skater.number === session.myNumber;
              return (
                <li key={skater.number}>
                  <JerseyDisc
                    number={skater.number}
                    size={32}
                    variant={mine ? "me" : "default"}
                  />
                  <div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => choose(skater.number)}
                    >
                      {(mine || staff) && (
                        <span className="sr-only">#{skater.number} </span>
                      )}
                      {mine
                        ? "You"
                        : (nameOf(skater.number) ??
                          (staff ? "Not linked" : `#${skater.number}`))}
                    </button>{" "}
                    <small>{plural(skater.shifts, "shift")}</small>
                    <Track session={session} skater={skater} />
                  </div>
                  <b>{filmFacts(skater).ice}</b>
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <Climb as="h3">No jerseys found</Climb>
      )}
    </section>
  );
}
