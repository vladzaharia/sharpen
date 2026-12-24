import { ChevronDown } from "lucide-react";
import { useState } from "react";
import {
  Band,
  Button,
  Chips,
  ConfirmDialog,
  Poster,
} from "../../../packages/ui/src";
import type { PracticeLog } from "../../../src/team/coaching/practice-api";
import { practiceGroupLabel } from "../../../src/training/practice";
import { elapsedSeconds } from "../../../src/training/timing";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { plural, stamp } from "../../team/format";
import { clock } from "./away/tools";
import { SaveWorkout } from "./health";
import { DimRink } from "./library-side";
import { Strip } from "./library-strip";
import { drillsOf, GROUPS } from "./library-words";
import type { Editor, OpenDrill } from "./practice/session";

const date = (at: number, part: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", {
    ...part,
    timeZone: DEFAULT_TIMEZONE,
  }).format(new Date(at * 1000));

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
  const { at, minutes, people, goalie, id } = session;
  const drills = drillsOf(session.drills, { people, goalie });
  const first = drills[0]?.x.title ?? plural(session.drills.length, "drill");
  return (
    <li>
      <details onToggle={(event) => show(event.currentTarget.open)}>
        <summary className="hone-library__ses">
          <span className="hone-library__day">
            <span className="sr-only">{stamp(at, Date.now() / 1000)}</span>
            <span aria-hidden>
              {date(at, { day: "numeric" })}
              <small>{date(at, { weekday: "short" })}</small>
            </span>
          </span>
          <span className="hone-library__name">
            <b>
              {first}
              {drills.length > 1 && ` and ${drills.length - 1} more`}
            </b>
            <small>
              {practiceGroupLabel(session)}
              <ChevronDown size={14} aria-hidden />
            </small>
          </span>
          <em>
            {session.started !== undefined ? (
              clock(elapsedSeconds(session, at) ?? 0)
            ) : (
              <>
                {minutes} <small>min</small>
              </>
            )}
          </em>
          {drills.length > 0 && <Strip drills={drills} />}
        </summary>
        {expanded && (
          <div className="hone-library__log-in">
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
          confirm="Remove"
          tone="danger"
          busy={editor.busy}
          onClose={() => ask(false)}
          onConfirm={() => {
            ask(false);
            void editor.send(
              archive === undefined
                ? { op: "forget", id }
                : { op: "forget-rally", kind: "ice", revision: archive, id },
            );
          }}
        >
          <p>
            {stamp(at, Date.now() / 1000)}, {minutes} min,{" "}
            {plural(session.drills.length, "drill")}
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
  tabs,
  pick,
}: {
  editor: Editor;
  open: OpenDrill;
  tabs: React.ReactNode;
  pick: () => void;
}) {
  const { log, rallyHistory } = editor.state;
  const old = rallyHistory?.ice ?? [];
  const [size, select] = useState(0);
  const sizes = new Set(log.flatMap((s) => s.counts ?? [s.people]));
  const active = sizes.size > 1 && sizes.has(size) ? size : 0;
  const entries = active
    ? log.filter((s) => (s.counts ?? [s.people]).includes(active))
    : log;
  const minutes = Math.round(
    entries.reduce(
      (sum, s) => sum + (elapsedSeconds(s, s.at) ?? s.minutes * 60),
      0,
    ) / 60,
  );
  const drills = entries.reduce((sum, s) => sum + s.drills.length, 0);
  const some = log.length > 0;
  return (
    <>
      <Band paint="accent" className="hone-library__top">
        {tabs}
        <div className="hone-library__first hone-library__first--bare">
          <Poster
            as="p"
            lines={some ? [`${minutes} min`] : ["Nothing", "logged"]}
          />
          {some ? (
            <ul className="hone-library__facts" aria-live="polite">
              <li>{plural(entries.length, "session")}</li>
              <li>{plural(drills, "drill")}</li>
            </ul>
          ) : (
            <div className="hone-library__duo">
              <Button variant="primary" size="big" onClick={pick}>
                Pick a session
              </Button>
            </div>
          )}
        </div>
        {!some && !old.length && <DimRink />}
      </Band>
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
          <ul className="hone-library__rows">
            {entries.map((session) => (
              <Entry
                key={session.id}
                session={session}
                editor={editor}
                open={open}
              />
            ))}
          </ul>
          {old.length > 0 && (
            <>
              <h2 className="hone-library__head">Saved in Rally</h2>
              <ul className="hone-library__rows">
                {old.map((session) => (
                  <Entry
                    key={session.id}
                    session={session}
                    archive={rallyHistory?.revision}
                    editor={editor}
                    open={open}
                  />
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </>
  );
}
