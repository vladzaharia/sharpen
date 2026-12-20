import { ChevronLeft } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import {
  Disclosure,
  Empty,
  Field,
  IconButton,
  Options,
} from "../../../../packages/ui/src";
import type {
  Scrimmage,
  ScrimmageChange,
  ScrimmageHistory,
} from "../../../../src/team/coaching/scrimmage-types";
import { dateLabel } from "../../../team/format";
import { Goals, SessionSummary, Shifts, scoring } from "./footage";
import {
  JerseyDetails,
  JerseyList,
  JerseySummary,
  type Selection,
} from "./jerseys";
import { LinkJersey } from "./link";
import styles from "./scrimmages.css?url";

type Props = {
  history: ScrimmageHistory;
  initialDate?: string;
  initialNumber?: string;
  staff: boolean;
  busy: boolean;
  write: (body: ScrimmageChange) => Promise<boolean>;
  replay: (date: string, at: number, number?: number, shift?: number) => void;
  onBack: () => void;
};

function jersey(session: Scrimmage, number: string) {
  return session.skaters.find((s) => String(s.number) === number);
}

export function Scrimmages(props: Props) {
  return (
    <Workspace
      key={JSON.stringify([
        props.staff,
        props.initialDate,
        props.initialNumber,
      ])}
      {...props}
    />
  );
}

function Workspace({
  history,
  staff,
  busy,
  write,
  replay,
  initialDate,
  initialNumber,
  onBack,
}: Props) {
  const { sessions } = history;
  const [selected, select] = useState(() => {
    const session = initialDate
      ? sessions.find((s) => s.date === initialDate)
      : initialNumber
        ? sessions.find((s) => jersey(s, initialNumber))
        : sessions[0];
    return {
      date: session?.date,
      number: session ? (initialNumber ?? String(session.myNumber ?? "")) : "",
    };
  });
  const root = useRef<HTMLDivElement>(null);
  const goalHeading = useRef<HTMLHeadingElement>(null);
  const datePicker = useRef<HTMLSelectElement>(null);
  const numberPicker = useRef<HTMLSelectElement>(null);
  useLayoutEffect(() => {
    root.current?.closest(".app-page")?.scrollTo(0, 0);
    root.current?.focus({ preventScroll: true });
  }, []);
  function choose({ session, skater }: Selection) {
    const picker = selected.date === session.date ? numberPicker : datePicker;
    select({ date: session.date, number: String(skater.number) });
    root.current?.closest(".app-page")?.scrollTo(0, 0);
    picker.current?.focus({ preventScroll: true });
  }

  const session = sessions.find((s) => s.date === selected.date) ?? sessions[0];
  function content(session: Scrimmage) {
    const skaters = [...session.skaters].sort((a, b) => a.number - b.number);
    const skater =
      session.date === selected.date
        ? jersey(session, selected.number)
        : undefined;
    const number = String(skater?.number ?? "");
    const playback = {
      busy,
      watch: (at: number, shift?: number) =>
        shift === undefined
          ? replay(session.date, at, skater?.number)
          : replay(session.date, at, skater?.number, shift),
    };
    const { score, goals } = scoring(session);
    // A matching number on another date can belong to a different skater.
    const matches = skater
      ? sessions.flatMap((s) => {
          const found = jersey(s, number);
          return found ? [{ session: s, skater: found }] : [];
        })
      : [];
    return (
      <>
        <div className="hsc-pickers">
          <Field label="Scrimmage date">
            <Options
              ref={datePicker}
              disabled={busy}
              options={sessions.map((s) => ({
                id: s.date,
                name: `${dateLabel(s.date)}, ${s.date.slice(0, 4)}`,
              }))}
              value={session.date}
              onChange={(e) => select({ date: e.currentTarget.value, number })}
            />
          </Field>
          <Field label="Jersey">
            <Options
              ref={numberPicker}
              disabled={busy || !skaters.length}
              options={skaters.map((s) => ({
                id: String(s.number),
                name: `#${s.number}${session.myNumber === s.number ? " · you" : ""}`,
              }))}
              value={number}
              empty="Team"
              onChange={(e) =>
                select({ date: session.date, number: e.currentTarget.value })
              }
            />
          </Field>
        </div>
        <SessionSummary
          session={session}
          score={score}
          target={goalHeading}
          {...playback}
        />
        <div
          className="hsc-columns"
          key={JSON.stringify([session.date, number])}
        >
          <div className="hsc-column">
            {skater ? (
              <>
                <JerseySummary skater={skater}>
                  {staff && (
                    <LinkJersey
                      history={history}
                      date={session.date}
                      number={skater.number}
                      write={write}
                      busy={busy}
                    />
                  )}
                </JerseySummary>
                {matches.length > 1 && (
                  <Disclosure summary="Compare dates">
                    <JerseyList
                      rows={matches}
                      current={{ session, skater }}
                      choose={choose}
                      busy={busy}
                    />
                  </Disclosure>
                )}
                <Shifts skater={skater} {...playback} />
              </>
            ) : skaters.length ? (
              <section className="hsc-stack">
                <h2>Skaters</h2>
                <JerseyList
                  rows={skaters.map((skater) => ({ session, skater }))}
                  choose={choose}
                  busy={busy}
                />
              </section>
            ) : (
              <Empty>No jersey reports.</Empty>
            )}
          </div>
          <div className="hsc-column">
            <Goals goals={goals} target={goalHeading} {...playback} />
            {skater && <JerseyDetails skater={skater} />}
          </div>
        </div>
      </>
    );
  }

  return (
    <div className="app-content hone-scrimmages" ref={root} tabIndex={-1}>
      {styles && (
        <link rel="stylesheet" href={styles} precedence="hone-scrimmages" />
      )}
      <header className="hsc-heading">
        <IconButton
          label="Back"
          variant="quiet"
          disabled={busy}
          onClick={onBack}
        >
          <ChevronLeft size={22} aria-hidden />
        </IconButton>
        <h1>Scrimmages</h1>
      </header>
      {session ? content(session) : <Empty>No scrimmages yet.</Empty>}
    </div>
  );
}
