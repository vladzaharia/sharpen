import {
  type ComponentProps,
  useContext,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReplayIndex } from "../../../../src/team/coaching/replay-format";
import { AngleContext, ReadContext } from "../replay/context";
import { Deck } from "../replay/deck";
import { NetMovie } from "../replay/net-view";
import type { NetCut } from "../replay/paired";
import { ReplaySurface } from "../replay/surface";
import { ranges, seekable, validIndex } from "../replay/timeline";
import { type Playhead, troubleOf, useFilmValue } from "./playhead";

export type FilmView = Omit<
  ComponentProps<typeof ReplaySurface>,
  "lens" | "className"
>;
export type FilmPictureProps = {
  film: Playhead;
  /** Camera, marks, puck and trail, as the film's own picture takes them. */
  view?: FilmView;
  /** The same seconds from behind the net, alone or beside the rink. */
  net?: { cut: NetCut; shows: "net" | "both" };
  /** Told what has just been drawn, to keep it. */
  taken?: (layers: Iterable<HTMLCanvasElement>) => void;
};

type Opened = {
  index: ReplayIndex;
  load: ConstructorParameters<typeof Deck>[0]["load"];
  movieUrl?: (part: number) => URL | undefined;
};

/** The real film under a playhead. Loaded when somebody wants to see it. */
export default function FilmPicture({
  film,
  view,
  net,
  taken,
}: FilmPictureProps) {
  const read = useContext(ReadContext);
  const angles = useContext(AngleContext);
  const clip = angles?.clip;
  const image = useRef<React.ComponentRef<typeof ReplaySurface>>(null);
  const [opened, setOpened] = useState<Opened>();
  const side = useRef<HTMLDivElement>(null);
  const keep = useEffectEvent(() => {
    if (taken && side.current)
      taken(side.current.querySelectorAll("canvas"));
  });
  const { id, start, end, camera } = film.source;
  /** The goalie's clip that did not load. */
  const [lost, setLost] = useState<string>();
  const covered = useFilmValue(
    film,
    ({ seconds }) =>
      !!net && seconds >= net.cut.start && seconds < net.cut.end,
  );
  // Without the goalie's picture for this second, the rink is there.
  const alone =
    net?.shows === "net" && !!clip && lost !== net.cut.id && covered;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function open(): Promise<Opened> {
      if (camera === "net") {
        if (!clip) throw Error("No clips here");
        const movie = await clip(id, signal);
        return {
          index: {
            version: 1,
            seconds: end,
            parts: [{ index: 0, start, seconds: end - start }],
          },
          load: async () => new Response(movie),
        };
      }
      if (!read) throw Error("No films here");
      const index: unknown = await (await read(id, {}, signal)).json();
      if (!validIndex(index)) throw Error("Not a film");
      return {
        index,
        load: (part, map, signal) =>
          read(id, { part, ...(map && { map: 1 as const }) }, signal),
        movieUrl: (part) => read.movieUrl?.(id, part),
      };
    }
    open()
      .then((next) => {
        if (!signal.aborted) setOpened(next);
      })
      .catch((error) => {
        if (!signal.aborted) film.fail(troubleOf(error, navigator.onLine));
      });
    return () => controller.abort();
  }, [film, read, clip, id, start, end, camera]);

  useLayoutEffect(() => {
    if (!opened) return;
    const { index, load, movieUrl } = opened;
    const spans = ranges(index, { start, end });
    if (!spans.length) return film.fail("gone");
    const partAt = (seconds: number) =>
      index.parts.find(
        (part) => part.start <= seconds && seconds < part.start + part.seconds,
      );
    /** The last second that was drawn. */
    let drawn = film.state.seconds;
    const deck = new Deck({
      index,
      load,
      movieUrl,
      frame: (video, seconds, tick, join, skipped) => {
        image.current?.frame(
          video,
          seconds,
          tick,
          !tick && (!index.lens || !!partAt(seconds)?.plain),
          join,
          skipped,
          deck.preview,
        );
        drawn = seconds;
        film.drawn();
        keep();
      },
      clear: (join) => image.current?.clear(join),
      state: (state) => film.report(state),
      error: (reason) => {
        if (reason === "blocked") film.pause();
        else
          film.fail(
            reason === "revoked"
              ? "gone"
              : troubleOf(undefined, navigator.onLine),
          );
      },
    });
    const at = (seconds: number) => seekable(spans, seconds, seconds < drawn);
    let cued = false;
    film.attach({
      play: () => deck.play(),
      pause: () => deck.pause(),
      seek: (seconds) => {
        if (cued) return deck.seek(at(seconds));
        cued = true;
        deck.cue(start, end, at(seconds));
      },
      near: (seconds) => film.state.shown && deck.buffered(at(seconds)),
      speed: (rate) => deck.speed(rate),
    });
    return () => {
      film.detach();
      deck.dispose();
    };
  }, [film, opened, start, end]);

  useImperativeHandle(view?.ref, () => ({
    frame: (...args) => image.current?.frame(...args),
    clear: (join) => image.current?.clear(join),
    zoom: (direction) => image.current?.zoom(direction),
    reset: () => image.current?.reset(),
    selectJersey: (...args) => image.current?.selectJersey(...args) ?? false,
  }));

  return (
    <>
      <div
        ref={side}
        className="hone-reel__side"
        hidden={alone}
      >
        <ReplaySurface
          {...view}
          ref={image}
          lens={opened?.index.lens}
          className="hone-reel__film"
        />
      </div>
      {net && clip && (
        <div className="hone-reel__side" data-net="" hidden={!covered}>
          <Net
            film={film}
            cut={net.cut}
            load={clip}
            key={net.cut.id}
            fail={() => setLost(net.cut.id)}
          />
        </div>
      )}
    </>
  );
}

function Net({
  film,
  cut,
  load,
  fail,
}: {
  film: Playhead;
  cut: NetCut;
  load: React.ComponentProps<typeof NetMovie>["load"];
  fail: () => void;
}) {
  const [failed, setFailed] = useState(false);
  useFilmValue(film, ({ seconds }) => seconds);
  useFilmValue(film, ({ playing }) => playing);
  useFilmValue(film, ({ loading }) => loading);
  if (failed)
    return (
      <p className="hone-reel__off" role="status">
        Goalie clip didn’t load
      </p>
    );
  return (
    <NetMovie
      cut={cut}
      load={load}
      state={film.state}
      rate={film.rate}
      small={false}
      fail={() => {
        setFailed(true);
        fail();
      }}
    />
  );
}
