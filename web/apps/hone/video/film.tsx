import { Minus, Plus, RefreshCw, Trash2, Upload } from "lucide-react";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useState,
} from "react";
import {
  Action,
  Actions,
  Button,
  Form,
  Segmented,
  Switch,
  TextField,
} from "../../../../packages/ui/src";
import { clock } from "../../../../src/core/game-clock";
import type { Recording } from "../../../../src/team/coaching/video-api";
import { Task } from "../../../shell/side";
import { plusPaint } from "../film";
import { PlusMark } from "../mark";
import { duration, maxBytes, maxFeeds } from "./media";
import {
  type Draft,
  type Edit,
  type Game,
  liveBarn,
  type Source,
  type Target,
} from "./model";
import { stillAt } from "./stills";
import { type Strand, Table } from "./table";
import { gameMinutes } from "./venue";

/** The most one review reads, across all its recordings. */
export const mostMinutes = 240;

export type When = { startsAt?: number; seconds: number; game?: Game };
export function whenOf({ game, recent }: Target, draft: Draft): When {
  return game
    ? { startsAt: game.startsAt, seconds: game.endsAt - game.startsAt, game }
    : recent
      ? { startsAt: recent.startsAt, seconds: recent.minutes * 60 }
      : { seconds: (Number(draft.minutes) || 60) * 60 };
}

export const angleName = { rink: "Rink video", goalie: "Behind the net" };
const minutes = (seconds: number) => `${Math.ceil(seconds / 60)} min`;

/** Files that were picked: read on this device, then laid on the table. */
export function useReading(land: (file: File) => void) {
  const [waiting, wait] = useState<File[]>([]);
  const [lengths, measure] = useState<ReadonlyMap<File, number>>(new Map());
  const [trouble, say] = useState<string>();
  const [file] = waiting;
  const landed = useEffectEvent((seconds: number | undefined, own: File) => {
    wait((all) => all.filter((f) => f !== own));
    if (seconds === undefined)
      return say(`Can’t play ${own.name}. Use an MP4 or MOV.`);
    measure((all) => new Map(all).set(own, seconds));
    land(own);
  });
  useEffect(() => {
    if (!file) return;
    const stop = new AbortController();
    void duration(file, stop.signal).then(
      (seconds) => landed(seconds, file),
      () => {
        if (!stop.signal.aborted) landed(undefined, file);
      },
    );
    return () => stop.abort();
  }, [file]);
  return { waiting, wait, lengths, trouble, say };
}

const same = (a: File, b: File) =>
  a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

/** The first thing wrong with files just picked. */
export function refuse(files: File[], draft: Draft, alone = false) {
  const wrong = files.find((f) => !/[.](mp4|mov)$/i.test(f.name));
  if (wrong) return `Can’t play ${wrong.name}. Use an MP4 or MOV.`;
  const twice = files.find((f) => draft.sources.some((s) => same(s.file, f)));
  if (twice) return `${twice.name} is already here.`;
  const size = [...draft.sources.map((s) => s.file), ...files].reduce(
    (sum, f) => sum + f.size,
    0,
  );
  if (size > maxBytes) return "Choose files totaling 8 GB or less.";
  // An untouched LiveBarn choice leaves when a rink file arrives, so it takes no place.
  const kept = Number(!!draft.recording && !!draft.recordingChosen);
  if (!alone && draft.sources.length + files.length + kept > maxFeeds)
    return `Use up to ${maxFeeds} videos, including LiveBarn.`;
}

/** The camera of a file, as if it had been chosen for that one at once. */
export function withAngle(
  draft: Draft,
  source: Source,
  angle: Source["angle"],
  first: Draft,
): Partial<Draft> {
  const sources = draft.sources.map((s) =>
    s === source
      ? { ...s, angle, panorama: angle === "rink" ? s.panorama : undefined }
      : s,
  );
  if (draft.recordingChosen) return { sources };
  return {
    sources,
    recording: sources.some((s) => s.angle === "rink")
      ? undefined
      : first.recording,
  };
}

/** A button that picks files. */
export function Pick({
  children,
  act = false,
  onPick,
  main = false,
  quiet = false,
  ...input
}: Omit<ComponentProps<"input">, "type" | "onChange" | "children"> & {
  children: string;
  act?: boolean;
  main?: boolean;
  /** In the strip that says what went wrong. */
  quiet?: boolean;
  onPick: (files: File[]) => void;
}) {
  return (
    <span
      className={
        act
          ? "ui-actions-row__item ui-file-trigger hv-pick"
          : quiet
            ? "button ui-file-trigger hv-pick"
            : `button button--${main ? "primary" : "secondary"} button--big ui-file-trigger hv-pick`
      }
      data-off={input.disabled || undefined}
    >
      {act && input.multiple === undefined ? (
        <RefreshCw aria-hidden />
      ) : (
        !quiet && <Upload aria-hidden />
      )}
      <span aria-hidden>{children}</span>
      <input
        {...input}
        type="file"
        aria-label={children}
        accept=".mp4,.mov"
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          event.currentTarget.value = "";
          if (files.length) onPick(files);
        }}
      />
    </span>
  );
}

/** The recordings of one review as strips. */
export function strandsOf({
  draft,
  when,
  lengths,
  waiting,
  barn,
  align,
  up,
}: {
  draft: Draft;
  when: When;
  lengths: ReadonlyMap<File, number>;
  waiting: File[];
  barn?: () => void;
  align?: (file: File) => void;
  up?: number;
}): Strand[] {
  const { recording, sources } = draft;
  return [
    ...(recording
      ? [
          {
            key: "livebarn",
            name: "LiveBarn",
            note: [recording.surface.trim(), minutes(when.seconds)]
              .filter(Boolean)
              .join(", "),
            start: 0,
            seconds: when.seconds + 300,
            press: barn && { label: "LiveBarn", onClick: barn },
          },
        ]
      : []),
    ...sources.map((s, i) => {
      const seconds = lengths.get(s.file) ?? 0;
      return {
        key: `file-${i}`,
        name: s.file.name,
        note: [angleName[s.angle], minutes(seconds)].join(", "),
        start: Number(s.offset) || 0,
        seconds,
        file: s.file,
        up,
        press: align && {
          label: s.file.name,
          onClick: () => align(s.file),
        },
      };
    }),
    ...waiting.map((file, i) => ({
      key: `wait-${i}`,
      name: file.name,
      note: "Reading",
      start: 0,
    })),
  ];
}

/** The rink and sheet LiveBarn recorded. */
export function BarnTask({
  target,
  draft,
  edit,
  busy,
  remove,
  onClose,
}: {
  target: Target;
  draft: Draft;
  edit: Edit;
  busy: boolean;
  /** Without files to use in its place it cannot be taken away. */
  remove: boolean;
  onClose: () => void;
}) {
  const before = draft.recording ?? liveBarn(target);
  const [now, set] = useState<Recording>(before);
  const form = useId();
  const changed = now.venue !== before.venue || now.surface !== before.surface;
  return (
    <Task
      title="LiveBarn"
      paint={plusPaint}
      sign={<PlusMark />}
      busy={busy}
      unsaved={changed}
      onClose={onClose}
      footer={
        <div className="hone-desk hv-foot">
          <Button
            type="submit"
            form={form}
            variant="primary"
            size="big"
            disabled={busy}
          >
            Save
          </Button>
          {remove && draft.recording && (
            <Actions>
              <Action
                sign={<Trash2 />}
                disabled={busy}
                onClick={() => {
                  edit({ recording: undefined, recordingChosen: true });
                  onClose();
                }}
              >
                Remove
              </Action>
            </Actions>
          )}
        </div>
      }
    >
      <Form
        id={form}
        className="hone-desk hv-barn"
        onSubmit={(event) => {
          event.preventDefault();
          if (changed || !draft.recording)
            edit({ recording: now, recordingChosen: true });
          onClose();
        }}
      >
        <TextField
          label="Venue"
          maxLength={120}
          required
          value={now.venue}
          onChange={(e) => set({ ...now, venue: e.currentTarget.value })}
        />
        <TextField
          label="Sheet"
          maxLength={120}
          required
          value={now.surface}
          onChange={(e) => set({ ...now, surface: e.currentTarget.value })}
        />
        {target.game && (
          <span className="hv-meta">{gameMinutes(target.game)} min</span>
        )}
      </Form>
    </Task>
  );
}

function Still({ file, moment }: { file: File; moment: number }) {
  const [src, show] = useState<string>();
  useEffect(() => {
    const stop = new AbortController();
    // Typing passes through many moments.
    const soon = setTimeout(() => {
      void stillAt(file, moment, stop.signal).then((next) => {
        if (next && !stop.signal.aborted) show(next);
      });
    }, 250);
    return () => {
      clearTimeout(soon);
      stop.abort();
    };
  }, [file, moment]);
  return (
    <figure className="hv-still">
      {src && <img src={src} alt="" />}
      <figcaption>{file.name}</figcaption>
    </figure>
  );
}

/** One file against the start of the game. */
export function Align({
  target,
  draft,
  first,
  source,
  seconds,
  edit,
  goalie,
  onPick,
  onRemove,
  children,
}: {
  target: Target;
  draft: Draft;
  /** The review as it came, before a file. */
  first: Draft;
  source: Source;
  seconds: number;
  edit: Edit;
  /** This game may have a camera behind the net. */
  goalie: boolean;
  onPick: (files: File[]) => void;
  onRemove: () => void;
  /** The main button. */
  children: ReactNode;
}) {
  const when = whenOf(target, draft);
  const start = Number(source.offset) || 0;
  const middle = Math.abs(start) > 100 ? start : 0;
  const { startsAt } = when;
  const own = useId();
  const change = (fields: Partial<Source>) =>
    edit({
      sources: draft.sources.map((s) =>
        s === source ? { ...s, ...fields } : s,
      ),
    });
  const move = (by: number) =>
    change({ offset: String(Math.max(-1800, start + by)) });
  return (
    <div className="hv-align">
      <Still file={source.file} moment={Math.max(0, -start)} />
      <Table
        startsAt={startsAt}
        seconds={when.seconds}
        view={{ from: middle - 75, to: middle + 205 }}
        strands={[
          ...(draft.recording
            ? [
                {
                  key: "livebarn",
                  name: "LiveBarn",
                  start: 0,
                  seconds: when.seconds,
                },
              ]
            : []),
          {
            key: "own",
            name: source.file.name,
            start,
            seconds,
            file: source.file,
            loose: true,
          },
        ]}
      />
      <div className="hv-set">
        <div className="hv-offset">
          <Button aria-label="1 second earlier" onClick={() => move(-1)}>
            <Minus aria-hidden />
          </Button>
          <span className="hv-offset__n">
            <input
              id={own}
              type="number"
              aria-label="Offset (seconds)"
              min={-1800}
              step={1}
              required
              value={source.offset}
              onChange={(e) => change({ offset: e.currentTarget.value })}
            />
            <b aria-hidden>s</b>
          </span>
          <Button aria-label="1 second later" onClick={() => move(1)}>
            <Plus aria-hidden />
          </Button>
          <label htmlFor={own}>
            {start < 0 ? "from" : "after"}{" "}
            {startsAt === undefined ? "the start" : clock(startsAt)}
          </label>
        </div>
        {children}
        <div className="hv-camera">
          {goalie && (
            <Segmented
              label="Camera"
              hideLabel
              value={source.angle}
              options={[
                { value: "rink", label: angleName.rink },
                { value: "goalie", label: angleName.goalie },
              ]}
              onValueChange={(angle) =>
                edit(withAngle(draft, source, angle as Source["angle"], first))
              }
            />
          )}
          {source.angle === "rink" && (
            <Switch
              label="LiveBarn Pano"
              checked={!!source.panorama}
              onCheckedChange={(panorama) => change({ panorama })}
            />
          )}
        </div>
        <Actions>
          <Pick act onPick={onPick}>
            Replace
          </Pick>
          <Action sign={<Trash2 />} onClick={onRemove}>
            Remove
          </Action>
        </Actions>
      </div>
    </div>
  );
}
