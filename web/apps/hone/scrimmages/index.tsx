import { ChevronLeft } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import {
  Empty,
  Field,
  IconButton,
  ListRow,
  Options,
  RowList,
} from "../../../../packages/ui/src";
import type {
  Scrimmage,
  ScrimmageChange,
  ScrimmageHistory,
} from "../../../../src/team/coaching/scrimmage-types";
import { skaterChoices } from "../../../../src/team/coaching/scrimmage-types";
import { dateLabel } from "../../../team/format";
import { Goals, SessionSummary, Shifts, scoring } from "./footage";
import {
  JerseyDetails,
  JerseyList,
  JerseySummary,
  JerseyZones,
  type Selection,
  SkaterHeading,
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

const dateName = (session: Scrimmage) =>
  `${dateLabel(session.date)}, ${session.date.slice(0, 4)}`;

function Scores({
  sessions,
  current,
  busy,
  change,
}: {
  sessions: Scrimmage[];
  current: Scrimmage;
  busy: boolean;
  change: (date: string) => void;
}) {
  if (sessions.length < 2) return null;
  return (
    <section className="hsc-stack hsc-dates">
      <h2>Scores by date</h2>
      <RowList label="Scores by date" cells={{ last: true }}>
        {sessions.map((s) => (
          <ListRow
            key={s.date}
            name={dateName(s)}
            meta={`vs ${s.opponent}`}
            menu={<strong>{scoring(s).score}</strong>}
            open={
              <button
                type="button"
                aria-current={s === current ? "date" : undefined}
                disabled={busy}
                onClick={() => change(s.date)}
              />
            }
          />
        ))}
      </RowList>
    </section>
  );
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
  const heading = (
    <div className="hsc-heading">
      <IconButton label="Back" variant="quiet" disabled={busy} onClick={onBack}>
        <ChevronLeft size={22} aria-hidden />
      </IconButton>
      <h1>Scrimmages</h1>
    </div>
  );
  function content(session: Scrimmage) {
    const skaters = skaterChoices(session);
    const skater =
      session.date === selected.date
        ? jersey(session, selected.number)
        : undefined;
    const number = String(skater?.number ?? "");
    const changeDate = (date: string) => select({ date, number });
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
        <header className="hsc-toolbar">
          {heading}
          <div className="hsc-pickers">
            <Field label="Scrimmage date">
              <Options
                ref={datePicker}
                disabled={busy}
                options={sessions.map((s) => ({
                  id: s.date,
                  name: dateName(s),
                }))}
                value={session.date}
                onChange={(e) => changeDate(e.currentTarget.value)}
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
        </header>
        <div className="hsc-workspace">
          <Scores
            sessions={sessions}
            current={session}
            busy={busy}
            change={changeDate}
          />
          <div className="hsc-report" data-jersey={skater ? number : undefined}>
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
                    <JerseySummary
                      skater={skater}
                      compare={
                        matches.length > 1 && (
                          <JerseyList
                            rows={matches}
                            current={{ session, skater }}
                            choose={choose}
                            busy={busy}
                          />
                        )
                      }
                    >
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
                    <Shifts skater={skater} {...playback} />
                    <JerseyZones skater={skater} />
                  </>
                ) : skaters.length ? (
                  <section className="hsc-stack hsc-team">
                    <SkaterHeading session={session} />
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
                <Goals
                  goals={goals}
                  target={goalHeading}
                  duration={
                    !skater && skaters.length
                      ? session.endsAt - session.startsAt
                      : undefined
                  }
                  {...playback}
                />
                {skater && <JerseyDetails session={session} skater={skater} />}
              </div>
            </div>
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
      {session ? (
        content(session)
      ) : (
        <>
          {heading}
          <Empty>No scrimmages yet.</Empty>
        </>
      )}
    </div>
  );
}
