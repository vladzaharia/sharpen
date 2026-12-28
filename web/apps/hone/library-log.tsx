import { ChevronDown } from "lucide-react";
import { type CSSProperties, useState } from "react";
import { Button, Chips, ConfirmDialog, Poster } from "../../../packages/ui/src";
import { TRAINING_TITLES } from "../../../src/copy";
import { gameDateTime, today, weekStart } from "../../../src/core/game-clock";
import type { PracticeLog } from "../../../src/team/coaching/practice-api";
import { practiceGroupLabel } from "../../../src/training/practice";
import { elapsedSeconds } from "../../../src/training/timing";
import { dayLabel, plural, stamp } from "../../team/format";
import { clock } from "./away/tools";
import { DrillStill } from "./film";
import { SaveWorkout } from "./health";
import { HowFailed, HowFields, useRemark } from "./how";
import { Cut, Strip } from "./library-strip";
import { drillsOf, GROUPS, sessionRows } from "./library-words";
import {
  LogDay,
  LogEmpty,
  LogLine,
  LogMonths,
  LogTotal,
  lengthWords,
  QuickOnes,
} from "./log-frame";
import type { Editor, OpenDrill } from "./practice/session";

function Entry({
  session,
  archive,
  open,
  editor,
  one,
}: {
  one?: boolean;
  session: PracticeLog;
  archive?: number;
  open: OpenDrill;
  editor: Editor;
}) {
  const [expanded, show] = useState(false);
  const [remove, ask] = useState(false);
  // What the phone app saved long ago is read and removed, never written.
  const how = useRemark(editor, archive === undefined ? session : undefined);
  const { at, minutes, people, goalie, id } = session;
  const drills = drillsOf(session.drills, { people, goalie });
  const spent =
    session.started === undefined
      ? undefined
      : (elapsedSeconds(session, at) ?? 0);
  const first =
    drills[0]?.x.title ??
    (session.drills.length
      ? plural(session.drills.length, "drill")
      : TRAINING_TITLES.onice);
  return (
    <li id={`log-${id}`}>
      <details onToggle={(event) => show(event.currentTarget.open)}>
        <summary className="hone-log__row" data-still={one ? "" : undefined}>
          {one ? (
            <>
              {drills[0] ? <Cut drill={drills[0].x} /> : <LogDay at={at} />}
              <span className="hone-log__name">
                <b>
                  {first}
                  {drills.length > 1 && ` and ${drills.length - 1} more`}
                </b>
                <small>
                  {dayLabel(at, null)}, {lengthWords(spent ?? minutes * 60)}
                </small>
              </span>
              <span className="hone-log__group">
                {practiceGroupLabel(session)}
                <ChevronDown size={16} aria-hidden />
              </span>
            </>
          ) : (
            <LogLine
              at={at}
              name={
                <>
                  {first}
                  {drills.length > 1 && ` and ${drills.length - 1} more`}
                </>
              }
              meta={
                <>
                  {practiceGroupLabel(session)}
                  <ChevronDown size={14} aria-hidden />
                </>
              }
              length={lengthWords(spent ?? minutes * 60)}
            />
          )}
        </summary>
        {expanded && (
          <div className="hone-library__log-in">
            {drills.length > 0 && <Strip drills={drills} />}
            {spent !== undefined && (
              <p className="hone-log__clock">
                <b>{clock(spent)}</b> on the clock
              </p>
            )}
            <ul className="hone-library__rows">
              {drills.map((drill, n) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a drill may stand twice in one session, and the order never changes.
                <li key={`${drill.i} ${n}`}>
                  <button
                    type="button"
                    className="hone-library__row"
                    onClick={() => open(drill)}
                  >
                    <span className="hone-library__name">
                      <b>{drill.x.title}</b>
                      <small>{drill.x.skill}</small>
                    </span>
                    <em>{drill.x.minutes} min</em>
                  </button>
                </li>
              ))}
            </ul>
            {archive === undefined && (
              <>
                <HowFields how={how} />
                <HowFailed how={how} />
                <Button
                  disabled={!how.dirty || editor.busy}
                  onClick={() => void how.save()}
                >
                  Save
                </Button>
              </>
            )}
            <div className="hone-library__duo">
              {archive === undefined && (
                <SaveWorkout kind="hockey" entry={session} />
              )}
              <Button
                variant="quiet"
                disabled={editor.busy}
                onClick={() => ask(true)}
              >
                Remove from log
              </Button>
            </div>
          </div>
        )}
      </details>
      {remove && (
        <ConfirmDialog
          title="Remove this session from your log?"
          confirm="Remove session"
          tone="danger"
          busy={editor.busy}
          onClose={() => ask(false)}
          onConfirm={() => {
            ask(false);
            how.drop();
            void editor.send(
              archive === undefined
                ? { op: "forget", id }
                : { op: "forget-rally", kind: "ice", revision: archive, id },
            );
          }}
        >
          <p>
            {stamp(at, Date.now() / 1000)}, {lengthWords(spent ?? minutes * 60)}
            {session.drills.length > 0 &&
              `, ${plural(session.drills.length, "drill")}`}
          </p>
        </ConfirmDialog>
      )}
    </li>
  );
}

/** What was skated: the sum on the paint, the sessions under it. */
export function LogPage({
  editor,
  open,
  head,
  pick,
  goalie,
  openSession,
  one,
}: {
  /** In the one place of OnIce Training: this week leads, then pictures. */
  one?: boolean;
  editor: Editor;
  open: OpenDrill;
  /** The band all the lists share. */
  head: (children: React.ReactNode) => React.ReactNode;
  pick: () => void;
  goalie: boolean;
  openSession: (index: number) => void;
}) {
  const { log, rallyHistory } = editor.state;
  const old = rallyHistory?.ice ?? [];
  const [size, select] = useState(0);
  const sizes = new Set(log.flatMap((s) => s.counts ?? [s.people]));
  const active = sizes.size > 1 && sizes.has(size) ? size : 0;
  const entries = active
    ? log.filter((s) => (s.counts ?? [s.people]).includes(active))
    : log;
  // Before the first one here, what was logged in Rally is the log.
  const counted = log.length > 0 ? entries : old;
  const sunday = weekStart(today());
  const week = one
    ? counted.filter((s) =>
        weekStart(gameDateTime(s.at).toPlainDate()).equals(sunday),
      )
    : [];
  const minutes = Math.round(
    (week.length ? week : counted).reduce(
      (sum, s) => sum + (elapsedSeconds(s, s.at) ?? s.minutes * 60),
      0,
    ) / 60,
  );
  const drills = counted.reduce((sum, s) => sum + s.drills.length, 0);
  const some = log.length > 0;
  const runs = counted
    .slice(0, 8)
    .reverse()
    .map((s) => {
      const figure = Math.max(
        1,
        Math.round((elapsedSeconds(s, s.at) ?? s.minutes * 60) / 60),
      );
      return {
        id: s.id,
        at: s.at,
        label: `${stamp(s.at, Date.now() / 1000)}, ${figure} min`,
        figure,
        unit: "min",
        stacks: s.drills.map(() => 1),
        drills: s.drills,
        setup: { people: s.people, goalie: s.goalie },
        open: () => {
          const row = document.getElementById(`log-${s.id}`);
          row?.querySelector("details")?.setAttribute("open", "");
          row?.scrollIntoView({ block: "nearest" });
          row?.querySelector("summary")?.focus();
        },
      };
    });
  return (
    <>
      {head(
        <>
          {one && counted.length > 0 ? (
            <div className="hone-library__first">
              <div className="hone-log__sum">
                <Poster as="p" lines={[`${minutes} min`]} cap={0.22} />
              </div>
              <p className="hone-log__week" aria-live="polite">
                <span>
                  {week.length
                    ? "This week"
                    : plural(counted.length, "session")}
                </span>
                {week.length ? (
                  <span>{plural(week.length, "time")}</span>
                ) : (
                  drills > 0 && <span>{plural(drills, "drill")}</span>
                )}
              </p>
              <span className="hone-library__ice">
                <span className="hone-library__ice-in">
                  {runs
                    .slice(-4)
                    .reverse()
                    .map((run) => {
                      const drill = drillsOf(run.drills, run.setup)[0];
                      return (
                        drill && (
                          <button
                            key={run.id}
                            type="button"
                            className="hone-library__cut"
                            style={{ "--m": 1 } as CSSProperties}
                            aria-label={run.label}
                            onClick={run.open}
                          >
                            <DrillStill drill={drill.x} />
                          </button>
                        )
                      );
                    })}
                </span>
              </span>
            </div>
          ) : counted.length > 0 || some ? (
            <LogTotal
              total={`${minutes} min`}
              facts={[
                plural(counted.length, "session"),
                ...(drills ? [plural(drills, "drill")] : []),
              ]}
              runs={runs}
            />
          ) : (
            <LogEmpty action="Browse sessions" pick={pick} />
          )}
        </>,
      )}
      {!some && (
        <div className="hone-library__list">
          <QuickOnes
            items={sessionRows({}, goalie)
              .sort((a, b) => a.minutes - b.minutes)
              .slice(0, 3)
              .map((row) => {
                const first = drillsOf(
                  row.session.drills,
                  row.session.setup,
                )[0];
                return {
                  id: row.id,
                  picture: first ? <Cut drill={first.x} /> : <span />,
                  name: row.title,
                  meta: row.line,
                  minutes: row.minutes,
                  open: () => openSession(row.i),
                };
              })}
          />
        </div>
      )}
      {(some || old.length > 0) && (
        <div className="hone-library__list hone-library__log">
          {sizes.size > 1 && (
            <div className="hone-library__chips">
              <Chips
                label="Group size"
                single
                options={["All", ...GROUPS.slice(1)].flatMap((label, n) =>
                  !n || sizes.has(n) ? [{ value: String(n), label }] : [],
                )}
                value={[String(active)]}
                onChange={([next]) => select(Number(next ?? 0))}
              />
            </div>
          )}
          <LogMonths
            label="Sessions"
            named={one}
            entries={entries}
            at={(session) => session.at}
            row={(session) => (
              <Entry
                key={session.id}
                one={one}
                session={session}
                editor={editor}
                open={open}
              />
            )}
          />
          {old.length > 0 && (
            <>
              <h2 className="hone-library__head">Saved in Rally</h2>
              <LogMonths
                label="Saved in Rally"
                entries={old}
                at={(session) => session.at}
                row={(session) => (
                  <Entry
                    key={session.id}
                    one={one}
                    session={session}
                    archive={rallyHistory?.revision}
                    editor={editor}
                    open={open}
                  />
                )}
              />
            </>
          )}
        </div>
      )}
    </>
  );
}
