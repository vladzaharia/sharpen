import {
  type ReactNode,
  type SyntheticEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Failure } from "./feedback.js";

function clock(time: number) {
  const tenths = Math.round(time * 10);
  const seconds = (tenths % 600) / 10;
  return `${Math.floor(tenths / 600)}:${seconds.toFixed(1).padStart(4, "0")}`;
}

export function Waveform({
  label,
  peaks,
  duration,
  time,
  onSeek,
}: {
  label: string;
  /** Equal-length samples, as absolute percentages of full scale. */
  peaks: readonly number[];
  duration: number;
  time: number;
  onSeek: (time: number) => void;
}) {
  const length = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const position = Number.isFinite(time)
    ? Math.min(length, Math.max(0, time))
    : 0;
  const width = Math.max(peaks.length, 1) * 5;
  const progress = length ? (position * 100) / length : 0;
  const path = peaks
    .map((peak, i) => {
      const height = Math.max(
        2,
        Math.min(50, Number.isFinite(peak) ? Math.round(peak / 2) : 0),
      );
      return `M${i * 5 + 2.5} ${50 - height}v${height * 2}`;
    })
    .join("");
  return (
    <div className="ui-waveform">
      <svg
        aria-hidden
        viewBox={`0 0 ${width} 100`}
        preserveAspectRatio="none"
        strokeWidth={3}
      >
        <path d={path} stroke="currentColor" />
        <path
          d={path}
          style={{ clipPath: `inset(0 ${100 - progress}% 0 0)` }}
        />
      </svg>
      <span aria-hidden style={{ left: `${progress}%` }} />
      <input
        type="range"
        min={0}
        max={length || 1}
        step={0.1}
        value={position}
        aria-label={label}
        aria-valuetext={`${clock(position)} of ${clock(length)}`}
        disabled={!length}
        onChange={(event) => onSeek(event.target.valueAsNumber)}
      />
    </div>
  );
}

export type PlaybackSource = { src: string; type: string };
export type CaptionTrack = { src: string; language: string; label: string };
type Player = {
  label: string;
  sources: readonly [PlaybackSource, ...PlaybackSource[]];
  transcript: ReactNode;
} & (
  | {
      kind: "video";
      poster?: string;
      captions: readonly [CaptionTrack, ...CaptionTrack[]];
    }
  | {
      kind: "audio";
      peaks?: readonly number[];
    }
);

/** Remount on a source change so an old error or playback position cannot
 * migrate to another recording. Only the browser's native controls start it. */
export function MediaPlayer(props: Player) {
  return <Recording key={JSON.stringify(props.sources)} {...props} />;
}

function Recording(props: Player) {
  const audio = useRef<HTMLAudioElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const retrying = useRef(false);
  const [failed, setFailed] = useState(false);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  useLayoutEffect(() => {
    // Metadata can arrive before an already-rendered page hydrates.
    const player = audio.current ?? video.current;
    if (failed || !player) return;
    if (player.error) {
      setFailed(true);
      return;
    }
    if (retrying.current) {
      retrying.current = false;
      player.focus();
    }
    if (player.readyState >= 1) {
      setDuration(player.duration);
      setTime(player.currentTime);
    }
  }, [failed]);
  const sources = props.sources.map(({ src, type }, i) => (
    <source
      key={src}
      src={src}
      type={type}
      onError={() => {
        if (i === props.sources.length - 1) setFailed(true);
      }}
    />
  ));
  const shared = {
    "aria-label": props.label,
    controls: true,
    preload: "metadata",
    onError: (event: SyntheticEvent<HTMLMediaElement>) => {
      if (event.target === event.currentTarget) setFailed(true);
    },
  } as const;
  return (
    <div className="ui-playback">
      {failed ? (
        <Failure
          error={new Error("Recording unavailable.")}
          retry={() => {
            retrying.current = true;
            setTime(0);
            setDuration(0);
            setFailed(false);
          }}
        />
      ) : props.kind === "video" ? (
        <video ref={video} {...shared} poster={props.poster} playsInline>
          {sources}
          {props.captions.map(({ src, language, label }, i) => (
            <track
              key={src}
              src={src}
              kind="captions"
              srcLang={language}
              label={label}
              default={i === 0}
            />
          ))}
        </video>
      ) : (
        <>
          {props.peaks?.length ? (
            <Waveform
              label={`Seek ${props.label}`}
              time={time}
              duration={duration}
              peaks={props.peaks}
              onSeek={(at) => {
                if (audio.current) audio.current.currentTime = at;
                setTime(at);
              }}
            />
          ) : null}
          <audio
            ref={audio}
            {...shared}
            onDurationChange={(event) =>
              setDuration(event.currentTarget.duration)
            }
            onLoadedMetadata={(event) =>
              setDuration(event.currentTarget.duration)
            }
            onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
          >
            {sources}
          </audio>
        </>
      )}
      <details>
        <summary>
          Transcript<span className="sr-only"> for {props.label}</span>
        </summary>
        <div>{props.transcript}</div>
      </details>
    </div>
  );
}
