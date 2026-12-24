import { type ReactNode, useState } from "react";
import { Button, Empty } from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { wearOf } from "../../../packages/ui/src/wear";
import { passes } from "../../../src/copy";
import { Ring } from "../../hollows/ring";
import { Task } from "../../shell/side";
import { clock, dayNumber, monthName, plural } from "./shared";
import { type SkateEntry, type SkateLog, writeSkates } from "./skate-log";
import { hollowWords } from "./skates/blade";
import { entryName, type Sheet, useSkates } from "./skates/context";
import { Day, EntryMark, Sign } from "./skates/marks";
import { PairForm } from "./skates/pair-form";
import { LinkForm, SkateForm } from "./skates/skate-form";

const FIRST = 12;
const MORE = 10;

/** Everything skated on this device's pairs, with the cuts between. */
function LogList({
  log,
  open,
  onClose,
}: {
  log: SkateLog;
  open: (sheet: Sheet) => void;
  onClose: () => void;
}) {
  const { data, zone, games } = useSkates();
  const [shown, setShown] = useState(FIRST);
  const all = [...log.entries].sort((a, b) => b.at - a.at);
  const skated = all.filter(({ kind }) => kind !== "cut").length;
  const parts: ReactNode[] = [];
  let run: SkateEntry[] = [];
  const flush = () => {
    const rows = run;
    run = [];
    if (!rows.length) return;
    parts.push(
      <ul key={rows[0]?.id} className="stride-skates-rest__rows">
        {rows.map((entry) => (
          <li key={entry.id} data-wear={wearOf(entry.id)}>
            <button
              type="button"
              className="stride-skates-rest__row"
              onClick={() => open({ is: "skate", entry })}
            >
              <Day at={entry.at} zone={zone} month />
              <Sign>
                <EntryMark entry={entry} games={games} size={32} />
              </Sign>
              <div>
                <b>{entryName(entry, games)}</b>
                {entry.pairId !== log.pairs[0]?.id && (
                  <small>
                    {log.pairs.find(({ id }) => id === entry.pairId)?.name}
                  </small>
                )}
              </div>
              <em>{clock(entry.at, zone)}</em>
            </button>
          </li>
        ))}
      </ul>,
    );
  };
  for (const entry of all.slice(0, shown)) {
    if (entry.kind !== "cut") {
      run.push(entry);
      continue;
    }
    flush();
    const cut = data.history.find(
      ({ sessionId, at }) => sessionId === entry.ref && at === entry.at,
    );
    parts.push(
      <button
        key={entry.id}
        type="button"
        {...paintProps("snow")}
        className="stride-skates-rest__cutline"
        onClick={() => open({ is: "skate", entry })}
      >
        {cut && <Ring id={cut.hollow} />}
        <span>
          {cut ? hollowWords(cut.hollow) : "Sharpened"},{" "}
          {monthName(entry.at, zone)} {dayNumber(entry.at, zone)}
        </span>
        {cut?.passes != null && <em>{passes(cut.passes)}</em>}
      </button>,
    );
  }
  flush();
  return (
    <Task
      title="Skate log"
      fact={plural(skated, "skate")}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          size="big"
          wide
          onClick={() => open({ is: "skate" })}
        >
          Log a skate
        </Button>
      }
    >
      <div className="stride-skates-rest__log">
        {parts.length ? parts : <Empty>No skates yet</Empty>}
        {all.length > shown && (
          <Button wide onClick={() => setShown(shown + MORE)}>
            Show older
          </Button>
        )}
      </div>
    </Task>
  );
}

export function SkateLogView({
  sheet,
  open,
  done,
  close,
}: {
  sheet: Sheet;
  open: (sheet: Sheet) => void;
  done: () => void;
  close: () => void;
}) {
  // Written against the log as it was when the form opened, so that a change
  // from another tab is never lost.
  const key =
    sheet.is === "skate"
      ? `skate:${sheet.entry?.id ?? ""}`
      : sheet.is === "pair"
        ? `pair:${sheet.pairId ?? ""}`
        : sheet.is;
  return (
    <Opened key={key} sheet={sheet} open={open} done={done} onClose={close} />
  );
}

function Opened({
  sheet,
  open,
  done,
  onClose,
}: {
  sheet: Sheet;
  open: (sheet: Sheet) => void;
  done: () => void;
  onClose: () => void;
}) {
  const { log: state, pairId } = useSkates();
  const [{ log, before }] = useState(() => ({
    log: state.log,
    before: state.snapshot ?? null,
  }));
  const save = (next: SkateLog) => writeSkates(state.storageKey, before, next);
  const live = state.log;
  if (!log || !live) return null;
  if (sheet.is === "log")
    return <LogList log={live} open={open} onClose={onClose} />;
  // Nothing can be logged without a pair to log it on.
  if (sheet.is === "pair" || !log.pairs.length)
    return (
      <PairForm
        log={log}
        pairId={sheet.is === "pair" ? sheet.pairId : undefined}
        save={save}
        onClose={onClose}
        onDone={(id) => {
          if (sheet.is !== "pair" || sheet.next)
            open({ is: "skate", pairId: id });
          else done();
        }}
      />
    );
  const Edit = sheet.is === "link" ? LinkForm : SkateForm;
  return (
    <Edit
      log={log}
      entry={sheet.entry}
      pairId={sheet.pairId ?? pairId}
      save={save}
      onClose={onClose}
      onDone={done}
    />
  );
}
