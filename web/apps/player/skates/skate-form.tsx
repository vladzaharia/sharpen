import { Check, IceSkate } from "lucide-react";
import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  DateTimeField,
  Field,
  Form,
  localSeconds,
  SelectField,
  toast,
} from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import { gameDateTime } from "../../../../src/core/game-clock";
import { Ring } from "../../../hollows/ring";
import { serverNowMs } from "../../../session-clock";
import { Task } from "../../../shell/side";
import { zoneLabel } from "../../../team/format";
import { clock, dateShort } from "../shared";
import {
  removeFromLog,
  type SkateEntry,
  type SkateLog,
  saveSkate,
  suggestions,
} from "../skate-log";
import { hollowWords } from "./blade";
import { entryName, useSkates } from "./context";
import { FormRefused } from "./deck-parts";
import { Day } from "./marks";
import { type SaveLog, useSaving } from "./use-saving";

const OTHER = "other";

/** The skate being removed, as a sentence says it. */
const skateOf = (name: string) =>
  name === "Skate" || name === "Game"
    ? "skate"
    : name === "Practice"
      ? "practice skate"
      : `skate vs ${name}`;

export function PairSlab({
  log,
  value,
  onChange,
}: {
  log: SkateLog;
  value: string;
  onChange: (id: string) => void;
}) {
  const [only] = log.pairs;
  if (only && log.pairs.length === 1 && only.id === value)
    return (
      <div className="stride-skates-rest__fixed">
        <IceSkate aria-hidden />
        <b>{only.name}</b>
      </div>
    );
  return (
    <Field label="Pair">
      <Slab
        label="Pair"
        options={log.pairs.map(({ id, name }) => ({ value: id, label: name }))}
        value={value}
        onChange={onChange}
      />
    </Field>
  );
}

const firstPair = (log: SkateLog, entry?: SkateEntry, asked?: string) =>
  entry?.pairId ??
  log.pairs.find(({ id }) => id === asked)?.id ??
  (log.pairs.length === 1 ? log.pairs[0]?.id : undefined) ??
  "";

/** Logs a skate, or changes one; a linked sharpening only moves to another pair. */
export function SkateForm({
  log,
  entry,
  pairId,
  save,
  onDone,
  onClose,
}: {
  log: SkateLog;
  entry?: SkateEntry;
  pairId?: string;
  save: SaveLog;
  onDone: () => void;
  onClose: () => void;
}) {
  const { data, zone, games, namesZone } = useSkates();
  const now = () => Math.floor(serverNowMs(data.serverClock) / 1000);
  const [pair, setPair] = useState(() => firstPair(log, entry, pairId));
  const ideas = suggestions(log, data, pair).games;
  const [which, setWhich] = useState(OTHER);
  const [when, setWhen] = useState(() => {
    const local = gameDateTime(entry?.at ?? now(), zone);
    return {
      date: local.toPlainDate().toString(),
      time: local.toPlainTime().toString({ smallestUnit: "minute" }),
    };
  });
  const [removing, setRemoving] = useState(false);
  const [first] = useState({ pair, when });
  const { busy, error, run } = useSaving();
  const cut = entry?.kind === "cut";
  const row = cut
    ? data.history.find(({ sessionId }) => sessionId === entry.ref)
    : undefined;
  // Only a skate somebody typed in has a time of its own to change.
  const timed = entry ? entry.kind === "outing" : which === OTHER;
  const title = cut ? "Edit sharpening" : entry ? "Edit skate" : "Log a skate";
  const changed =
    pair !== first.pair ||
    which !== OTHER ||
    when.date !== first.when.date ||
    when.time !== first.when.time;
  return (
    <>
      <Task
        title={title}
        onClose={onClose}
        busy={busy}
        unsaved={changed}
        footer={
          <>
            <Button
              type="submit"
              form="skates-skate"
              variant="primary"
              size="big"
              wide
              disabled={busy || !pair || (!!entry && !changed)}
            >
              {entry ? "Save" : "Log a skate"}
            </Button>
            {entry && (
              <Button
                variant="quiet"
                className="stride-skates-rest__remove"
                wide
                disabled={busy}
                onClick={() => setRemoving(true)}
              >
                {cut ? "Unlink sharpening" : "Remove skate"}
              </Button>
            )}
          </>
        }
      >
        <Form
          id="skates-skate"
          className="stride-skates-rest__form"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const at = timed
                ? localSeconds(when.date, when.time, zone)
                : null;
              if (timed && at === null)
                throw new Error("Choose a valid date and time.");
              const [ref, start] =
                timed || entry ? [] : (JSON.parse(which) as [string, number]);
              const next = saveSkate(
                log,
                data,
                pair,
                entry
                  ? {
                      kind: "edit",
                      id: entry.id,
                      ...(at === null ? {} : { at }),
                    }
                  : ref !== undefined && start !== undefined
                    ? { kind: "game", ref, at: start }
                    : { kind: "outing", at: at as number },
                now(),
              );
              await save(next);
              toast(entry ? "Skate log saved" : "Skate logged");
              onDone();
            });
          }}
        >
          <PairSlab log={log} value={pair} onChange={setPair} />
          {cut && (
            <div className="stride-skates-rest__fixed">
              <Ring id={row?.hollow ?? ""} />
              <b>
                {row ? `Sharpened ${hollowWords(row.hollow)}` : "Sharpened"},{" "}
                {dateShort(entry.at, zone)}
              </b>
            </div>
          )}
          {entry && !cut && !timed && (
            <div className="stride-skates-rest__fixed">
              <b>
                {entryName(entry, games)}, {dateShort(entry.at, zone)},{" "}
                {clock(entry.at, zone)}
              </b>
            </div>
          )}
          {!entry && ideas.length > 0 && (
            <SelectField
              label="Skate"
              options={[
                ...ideas.map(({ gameId, at, practice }) => ({
                  value: JSON.stringify([gameId, at]),
                  label: `${entryName(
                    {
                      id: gameId,
                      pairId: "",
                      at,
                      kind: practice ? "practice" : "game",
                      ref: gameId,
                    } as SkateEntry,
                    games,
                  )}, ${dateShort(at, zone)}, ${clock(at, zone)}`,
                })),
                { value: OTHER, label: "Another skate" },
              ]}
              value={which}
              onValueChange={setWhich}
            />
          )}
          {timed && (
            <DateTimeField
              label="Skated"
              value={when}
              onValueChange={setWhen}
              timeZone={zone}
              timeLabel={
                namesZone
                  ? `Time, ${zoneLabel(zone, /^\d{4}-\d{2}-\d{2}$/.test(when.date) ? when.date : undefined)}`
                  : undefined
              }
              required
            />
          )}
          {!removing && <FormRefused error={error} />}
        </Form>
      </Task>
      {removing && entry && (
        <ConfirmDialog
          title={
            cut
              ? "Unlink this sharpening?"
              : `Remove ${skateOf(entryName(entry, games))}, ${dateShort(entry.at, zone)}?`
          }
          confirm={cut ? "Unlink" : "Remove skate"}
          cancel={cut ? "Keep sharpening" : "Keep skate"}
          tone="danger"
          busy={busy}
          error={error}
          onClose={() => setRemoving(false)}
          onConfirm={() =>
            run(async () => {
              await save(removeFromLog(log, entry.id));
              toast(cut ? "Sharpening unlinked" : "Skate removed");
              onDone();
            })
          }
        >
          {cut && <p>The skates before it count again.</p>}
        </ConfirmDialog>
      )}
    </>
  );
}

/** Puts a finished sharpening under the pair it was for. */
export function LinkForm({
  log,
  pairId,
  save,
  onDone,
  onClose,
}: {
  log: SkateLog;
  pairId?: string;
  save: SaveLog;
  onDone: () => void;
  onClose: () => void;
}) {
  const { data, zone } = useSkates();
  const [pair, setPair] = useState(() => firstPair(log, undefined, pairId));
  const [picked, setPicked] = useState("");
  const [first] = useState(pair);
  const { busy, error, run } = useSaving();
  const { cuts } = suggestions(log, data, pair);
  const cut = cuts.find(({ sessionId, at }) => `${sessionId}:${at}` === picked);
  return (
    <Task
      title="Link sharpening"
      onClose={onClose}
      busy={busy}
      unsaved={pair !== first || !!picked}
      footer={
        <Button
          type="submit"
          form="skates-link"
          variant="primary"
          size="big"
          wide
          disabled={busy || !cut || !pair}
        >
          Link sharpening
        </Button>
      }
    >
      <Form
        id="skates-link"
        className="stride-skates-rest__form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!cut) return;
          void run(async () => {
            await save(
              saveSkate(
                log,
                data,
                pair,
                { kind: "cut", ref: cut.sessionId, at: cut.at },
                Math.floor(serverNowMs(data.serverClock) / 1000),
              ),
            );
            const name = log.pairs.find(({ id }) => id === pair)?.name;
            toast(`${hollowWords(cut.hollow)} linked to ${name}`);
            onDone();
          });
        }}
      >
        <PairSlab log={log} value={pair} onChange={setPair} />
        <Field label="Sharpening">
          {cuts.length ? (
            <ul className="stride-skates__when" aria-label="Sharpening">
              {cuts.map((row) => {
                const key = `${row.sessionId}:${row.at}`;
                return (
                  <li key={key}>
                    <button
                      type="button"
                      aria-pressed={key === picked}
                      onClick={() => setPicked(key)}
                    >
                      <Day at={row.at} zone={zone} month />
                      <Ring id={row.hollow} />
                      <div>
                        <b>{hollowWords(row.hollow)}</b>
                        <small>{clock(row.at, zone)}</small>
                      </div>
                      <span className="stride-skates__mark">
                        {key === picked && <Check aria-hidden />}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>No sharpenings to link</p>
          )}
        </Field>
        <FormRefused error={error} />
      </Form>
    </Task>
  );
}
