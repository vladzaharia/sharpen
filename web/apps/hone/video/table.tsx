import { type CSSProperties, useEffect, useState } from "react";
import { RinkLines } from "../../../../packages/ui/src/rink-lines";
import { clock } from "../../../../src/core/game-clock";
import { stillsOf } from "./stills";

/** One recording on the game's clock. */
export type Strand = {
  key: string;
  name: string;
  note?: string;
  /** Seconds from the scheduled start. */
  start: number;
  /** Unknown while the file is being read. */
  seconds?: number;
  /** Its own pictures. LiveBarn shows the ice. */
  file?: File;
  /** The share that is up, of a file on its way. */
  up?: number;
  /** What a press of the tape opens. */
  press?: { label: string; onClick: () => void };
  /** It is the one being moved. */
  loose?: boolean;
};

const at = (seconds: number, from: number, to: number) =>
  Math.max(-6, Math.min(106, ((seconds - from) / (to - from)) * 100));
const words = (seconds: number) => clock(seconds).replace(/\s?[AP]M$/, "");

function Frames({ file }: { file?: File }) {
  const [stills, show] = useState<string[]>([]);
  useEffect(() => {
    if (!file) return;
    const stop = new AbortController();
    void stillsOf(file, stop.signal).then((next) => {
      if (!stop.signal.aborted) show(next);
    });
    return () => stop.abort();
  }, [file]);
  if (!file)
    return (
      <span className="lt-tape__frames" data-ice>
        {Array.from({ length: 9 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: nine like pictures of one sheet
          <span key={i}>
            <svg
              viewBox="0 0 200 85"
              preserveAspectRatio="xMidYMid slice"
              aria-hidden="true"
            >
              <RinkLines px={1.7} />
            </svg>
          </span>
        ))}
      </span>
    );
  return (
    <span className="lt-tape__frames">
      {stills.map((src) => (
        <img key={src} src={src} alt="" />
      ))}
    </span>
  );
}

function Tape({ strand, style }: { strand: Strand; style: CSSProperties }) {
  const { file, up, press, loose, seconds } = strand;
  const content = seconds !== undefined && (
    <>
      <Frames file={file} />
      {up !== undefined && up < 1 && (
        <span
          className="lt-tape__left"
          style={{ transform: `translateX(${up * 100}%)` }}
        />
      )}
    </>
  );
  const shared = {
    className: "lt-tape",
    style,
    "data-loose": loose || undefined,
    "data-wait": seconds === undefined || undefined,
  };
  return press ? (
    <button
      type="button"
      {...shared}
      aria-label={press.label}
      onClick={press.onClick}
    >
      {content}
    </button>
  ) : (
    <span {...shared} aria-hidden>
      {content}
    </span>
  );
}

/** Games end to end on one strip, as long as their film. Before one is chosen
 * the strip is bare. */
export function Reel({
  games,
}: {
  games: { key: string; name: string; seconds: number }[];
}) {
  return (
    <div className="lt lt--reel" data-night="" aria-hidden>
      <div className="lt__in">
        {games.length ? (
          <ul className="lt__reel">
            {games.map(({ key, name, seconds }) => (
              <li key={key} style={{ flexGrow: seconds }}>
                <b>{name}</b>
                <span className="lt-tape">
                  <Frames />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Blank />
        )}
      </div>
    </div>
  );
}

const Blank = () => (
  <ul className="lt__lanes">
    <li className="lt-strand" data-blank aria-hidden>
      <span className="lt-tape" data-blank>
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
    </li>
  </ul>
);

/** Every recording of a game, laid on one clock. */
export function Table({
  startsAt,
  seconds,
  strands = [],
  form,
  view,
  running,
}: {
  /** Not known on a page without a game. */
  startsAt?: number;
  seconds?: number;
  strands?: Strand[];
  /** The bare strip: `ghost` while the page is on its way, `torn` when it did not come. */
  form?: "ghost" | "torn";
  /** The part of the clock on show, in seconds from the start. */
  view?: { from: number; to: number };
  running?: boolean;
}) {
  const span = seconds ?? 3600;
  const files = strands.filter((s) => s.file);
  const from =
    view?.from ?? Math.min(0, ...files.map((s) => s.start)) - span * 0.026;
  const to =
    view?.to ??
    Math.max(span, ...files.map((s) => s.start + (s.seconds ?? 0))) +
      span * 0.045;
  const known = startsAt !== undefined && seconds !== undefined;
  const step = view ? 60 : 900;
  const marks: { at: number; fine: boolean }[] = [];
  const ticks: number[] = [];
  if (known) {
    const first = startsAt + from;
    const last = startsAt + to;
    for (let t = Math.ceil(first / step) * step; t < last; t += step) {
      const place = at(t - startsAt, from, to);
      if (view ? t !== startsAt && place < 94 : place > 13 && place < 86)
        marks.push({
          at: t,
          fine: !view && (t % 1800 !== 0 || place < 26 || place > 74),
        });
    }
    const small = step / 3;
    for (let t = Math.ceil(first / small) * small; t < last; t += small)
      ticks.push(at(t - startsAt, from, to));
  }
  const ends = known && at(span, from, to);
  return (
    <div
      className="lt"
      data-night=""
      data-form={form}
      data-near={view ? true : undefined}
      data-running={running || undefined}
      data-many={strands.length > 3 || undefined}
      data-one={strands.length === 1 || undefined}
    >
      <div className="lt__in">
        <div className="lt__rule" aria-hidden>
          {known && (
            <>
              <b style={{ insetInlineStart: `${at(0, from, to)}%` }}>
                {clock(startsAt)}
              </b>
              {marks.map((mark) => (
                <b
                  key={mark.at}
                  data-fine={mark.fine || undefined}
                  style={{
                    insetInlineStart: `${at(mark.at - startsAt, from, to)}%`,
                  }}
                >
                  {words(mark.at)}
                </b>
              ))}
              {!view && (
                <b data-end style={{ insetInlineStart: `${ends}%` }}>
                  {words(startsAt + span)}
                </b>
              )}
              {ticks.map((place) => (
                <i key={place} style={{ insetInlineStart: `${place}%` }} />
              ))}
            </>
          )}
        </div>
        {strands.length ? (
          <ul className="lt__lanes">
            {strands.map((strand) => {
              const left = at(strand.start, from, to);
              const right = at(
                strand.start + (strand.seconds ?? span * 0.68),
                from,
                to,
              );
              return (
                <li key={strand.key} className="lt-strand">
                  <p className="lt-strand__name">
                    <b>{strand.name}</b>
                    {strand.note && <span>{strand.note}</span>}
                  </p>
                  <Tape
                    strand={strand}
                    style={{
                      insetInlineStart: `${left}%`,
                      inlineSize: `${Math.max(2, right - left)}%`,
                    }}
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <Blank />
        )}
        {known && (
          <>
            <span
              className="lt__drop"
              style={{ insetInlineStart: `${at(0, from, to)}%` }}
            />
            {!view && (
              <span
                className="lt__drop"
                style={{ insetInlineStart: `${ends}%` }}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
