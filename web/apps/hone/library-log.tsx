import { ChevronDown } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { Band, Button, Chips, ConfirmDialog } from "../../../packages/ui/src";
import { TRAINING_TITLES } from "../../../src/copy";
import type { PracticeLog } from "../../../src/team/coaching/practice-api";
import { practiceGroupLabel } from "../../../src/training/practice";
import { elapsedSeconds } from "../../../src/training/timing";
import { plural, stamp } from "../../team/format";
import { clock } from "./away/tools";
import { SaveWorkout } from "./health";
import { HowFailed, HowFields, useRemark } from "./how";
import { Cut, Strip } from "./library-strip";
import { drillsOf, GROUPS, sessionRows } from "./library-words";
import {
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
}: {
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
        <summary className="hone-log__row">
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
  tabs,
  pick,
  goalie,
  openSession,
}: {
  editor: Editor;
  open: OpenDrill;
  /** The band all the lists share. */
  head: Omit<ComponentProps<typeof Band>, "children">;
  tabs: React.ReactNode;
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
  const minutes = Math.round(
    counted.reduce(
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
      <Band {...head}>
        {tabs}
        {counted.length > 0 || some ? (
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
      </Band>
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
            entries={entries}
            at={(session) => session.at}
            row={(session) => (
              <Entry
                key={session.id}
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
