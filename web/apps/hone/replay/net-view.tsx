import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button, InFlight, Options } from "../../../../packages/ui/src";
import { decoderOffset } from "./clock";
import { AngleContext } from "./context";
import type { DeckState } from "./deck";
import {
  activeCut,
  type LoadNet,
  type NetCut,
  nextCut,
  playableCuts,
} from "./paired";
import type { Window } from "./timeline";

const views = [
  { id: "rink", name: "Rink view" },
  { id: "net", name: "Goalie view" },
  { id: "both", name: "Both angles" },
];

// The rink deck owns the clock, including pauses, skips across missing ice
// and speed changes. Never drive it from a second decoder's timeupdate.
export function NetMovie({
  cut,
  load,
  state,
  rate,
  small,
  fail,
}: {
  cut: NetCut;
  load: LoadNet;
  state: DeckState;
  rate: number;
  small: boolean;
  fail: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const requested = useRef<number | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const media = video.current;
    if (!media) return;
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    setReady(false);
    void load(cut.id, signal)
      .then((blob) => {
        if (signal.aborted) return;
        if (!blob.size) throw Error();
        url = URL.createObjectURL(blob);
        media.src = url;
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      media.pause();
      media.removeAttribute("src");
      media.load();
      if (url) URL.revokeObjectURL(url);
    };
  }, [cut.id, load]);

  useLayoutEffect(() => {
    if (failed) fail();
  }, [failed, fail]);
  const sync = useCallback(() => {
    const media = video.current;
    if (!ready || !media) return;
    const target = state.seconds - cut.start;
    const playing = state.playing && !state.loading && !state.ended;
    if (!playing) media.pause();
    else requested.current = undefined;
    // The rink decoder also reports loading for an in-place seek. A loaded
    // goalie clip can seek to the same clock immediately and stay paused
    // until the rink catches up. Leaving its covered span unmounts it.
    if (target < 0 || target >= media.duration) {
      media.hidden = true;
      media.pause();
      return;
    }
    if (media.seeking) return;
    const delta = target - media.currentTime;
    if (
      (playing || requested.current !== target) &&
      Math.abs(delta) > (playing ? 0.09 : 0.001)
    ) {
      requested.current = target;
      media.currentTime = decoderOffset(target, media.duration);
    }
    media.hidden = false;
    if (media.playbackRate !== rate) media.playbackRate = rate;
    if (playing && media.paused)
      void media.play().catch((error) => {
        if (error?.name !== "AbortError" && media.isConnected) setFailed(true);
      });
  }, [ready, state, rate, cut.start]);
  useLayoutEffect(sync, [sync]);

  return (
    <>
      <video
        className="rp-net"
        ref={video}
        aria-label="Behind the net"
        data-small={small || undefined}
        muted
        playsInline
        preload="auto"
        disablePictureInPicture
        onLoadedData={() => setReady(true)}
        onSeeked={sync}
        onError={() => setFailed(true)}
        hidden={!ready}
      />
      {!ready && (
        <div className="rp-wait">
          <InFlight>Loading goalie clip</InFlight>
        </div>
      )}
    </>
  );
}

export function useNetView(
  id: string,
  preferred: string | undefined,
  state: DeckState,
  rate: number,
  spans: Window[],
  go: (at: number) => void,
) {
  const angles = useContext(AngleContext);
  const [selected, choose] = useState(preferred ? "net" : "rink");
  const [failed, fail] = useState<string>();
  const cuts = useMemo(
    () => playableCuts(angles?.tracks.get(id) ?? [], spans, preferred),
    [angles, id, preferred, spans],
  );
  if (!angles || !cuts.length) return;
  const cut = activeCut(cuts, state.seconds);
  const at = nextCut(cuts, state.seconds);
  const unavailable = cut && failed === cut.id;
  const jump = () => {
    fail(undefined);
    if (at !== undefined) go(at);
    if (selected === "rink") choose("net");
  };
  return {
    cuts,
    cut,
    netOnly: !!cut && !unavailable && selected === "net" && !state.ended,
    movie: cut && !unavailable && selected !== "rink" && !state.ended && (
      <NetMovie
        key={cut.id}
        cut={cut}
        load={angles.clip}
        state={state}
        rate={rate}
        small={selected === "both"}
        fail={() => fail(cut.id)}
      />
    ),
    controls: (
      <div className="rp-net-controls">
        <Options
          aria-label="Camera angle"
          options={views}
          value={cut && !unavailable ? selected : "rink"}
          onChange={(event) => {
            const value = event.currentTarget.value;
            fail(undefined);
            if (!cut && value !== "rink" && at !== undefined) go(at);
            choose(value);
          }}
        />
        {unavailable && <span role="status">Goalie clip unavailable</span>}
        {!preferred && at !== undefined && (
          <Button variant="quiet" onClick={jump}>
            {cuts.length > 1 ? "Next goalie clip" : "Go to goalie clip"}
          </Button>
        )}
      </div>
    ),
  };
}
