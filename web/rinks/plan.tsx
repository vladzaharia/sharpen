import {
  Maximize,
  Minimize,
  Minus,
  Plus,
  RefreshCw,
  ScanLine,
} from "lucide-react";
import {
  type ReactNode,
  type Ref,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button, Poster } from "../../packages/ui/src";
import { prefersReducedMotion } from "../../packages/ui/src/motion";
import { Styles } from "../shell/styles";
import {
  type Drawing,
  type Layout,
  media,
  type Pin,
  type Point,
  type Trace,
} from "./maps/model";
import { useArt } from "./plan/art";
import { Camera, choose, type SceneKind, shotOf } from "./plan/camera";
import { settle } from "./plan/flags";
import { useDrag, usePinch } from "./plan/hands";
import { moveBetween, pass, type Stand } from "./plan/moves";
import { Leader, Over, Route } from "./plan/route";
import { flagSign, RinkSign } from "./plan/signs";
import { Walk, type WalkOptions } from "./plan/walk";
import styles from "./plan.css?url";

/** The picture on top of a rink guide: the region with its rinks, a floor, the roof from the
 * air, the streets around it. One window, one set of flags, one camera. */
export type Scene = {
  kind: SceneKind;
  rink: string;
  level?: number;
  drawing: Layout<Drawing>;
  /** The name on the house, between its streets. */
  name?: string;
  /** The picture from the air. */
  shot?: string;
  say: (pin: Pin) => string;
  words?: Record<string, string>;
  /** The flag that is chosen. */
  pick?: string | null;
  /** The door the way starts at. */
  lit?: string | null;
  /** The ice the game is on. */
  ours?: string | 0;
  /** It stands upright where that costs little of its size. */
  tall?: boolean;
  trace?: Layout<Trace | undefined>;
  /** Where the picture came from: the rink on the map, the building on its floor. */
  from?: Point;
};
export type PlanHandle = {
  walk: (to: number, options?: WalkOptions) => boolean;
  near: (ms?: number) => void;
};
type Left = { node: HTMLElement; stand: Stand; at: Point; scroll: Point };

const FIRST = /^(\d) (.+)$/;
const AFTER = /^(.*?) (NHL|200 × 100 ft)$/;
function Words({ pin, text }: { pin: Pin; text: string }) {
  if (pin.style === "rink") {
    const [, name = text, small = ""] =
      FIRST.exec(text) ?? AFTER.exec(text) ?? [];
    return (
      <>
        <b data-digit={/^\w$/.test(name) || undefined}>{name}</b>
        {small && small !== "NHL" && <small>{small}</small>}
      </>
    );
  }
  if (pin.style === "door" && /^[A-Z] /.test(text))
    return (
      <>
        <b>{text[0]}</b>
        <span>{text.slice(2)}</span>
      </>
    );
  return (
    <>
      {pin.icon && <RinkSign name={flagSign(pin.id, pin.icon)} />}
      {text && <span>{text}</span>}
    </>
  );
}

const share = (part: number, whole: number) => `${(100 * part) / whole}%`;
function Picture({
  scene: { kind, shot },
  drawing,
  shapes,
}: {
  scene: Scene;
  drawing: Drawing;
  shapes: ReactNode;
}) {
  const { width, height, streets } = drawing;
  if (kind === "region")
    return (
      <img
        className="rinks-plan__country"
        src={media("seattle.svg")}
        alt=""
        draggable={false}
      />
    );
  if (kind === "aerial" && shot) {
    const its = shotOf(drawing);
    return (
      <img
        className="rinks-plan__shot"
        src={media(shot)}
        alt=""
        draggable={false}
        style={{
          width: share(its.w, width),
          left: share((width - its.w) / 2, width),
          top: share((height - its.h) / 2, height),
        }}
      />
    );
  }
  if (streets) {
    const { center, scale } = streets;
    return (
      <img
        className="rinks-plan__streets"
        src={media(streets.base)}
        alt=""
        draggable={false}
        style={{
          width: share(2200 * scale, width),
          left: share(center[0] - 1100 * scale, width),
          top: share(center[1] - 1100 * scale, height),
        }}
      />
    );
  }
  return (
    <svg
      className="rinks-plan__art"
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      {shapes}
    </svg>
  );
}

const on = (yes: unknown) => (yes ? "" : undefined);
/** Where a flag stands, as shares of its drawing. */
const spotOf = ({ style }: HTMLElement) => ({
  x: Number.parseFloat(style.left) / 100,
  y: Number.parseFloat(style.top) / 100,
});
/** Whether the middle of a flag is inside the window. */
function inSight(pin: HTMLElement, window: HTMLElement) {
  const at = pin.getBoundingClientRect();
  const box = window.getBoundingClientRect();
  const [x, y] = [at.left + at.width / 2, at.top + at.height / 2];
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}
const BOXED = new Set(["room", "rink"]);
/** Where one sign stands for all numbered rooms of a drawing: in their middle, or nearer
 * the far end of a hallway, clear of the screens at its door. */
function signOfRooms({ pins, width, height }: Drawing) {
  const rooms = pins.filter(({ style }) => style === "room");
  if (!rooms.length) return null;
  const across = rooms.map(({ x }) => x);
  const down = rooms.map(({ y }) => y);
  const [left, right] = [Math.min(...across), Math.max(...across)];
  const [top, low] = [Math.min(...down), Math.max(...down)];
  const middle = share((left + right) / 2, width);
  return {
    left:
      right - left > low - top
        ? `min(${middle}, ${share(left, width)} + 42px)`
        : middle,
    top: share((top + low) / 2, height),
  };
}

function View({
  scene,
  layout,
  shapes,
  near,
  only,
  walker,
  box,
  camera,
  walk,
  left,
  onPick,
  onRooms,
  onZoomed,
}: {
  scene: Scene;
  layout: keyof Layout<Drawing>;
  shapes: ReactNode;
  near?: string | null;
  only?: readonly string[];
  walker?: ReactNode;
  box: { current: HTMLDivElement | null };
  camera: { current: Camera | null };
  walk: { current: Walk | null };
  left: { current: Left | null };
  onPick: (id: string) => void;
  /** The one sign that stands for every room here, and what it opens. */
  onRooms?: () => void;
  onZoomed: () => void;
}) {
  const view = useRef<HTMLDivElement>(null);
  const map = useRef<HTMLDivElement>(null);
  const drawing = scene.drawing[layout];
  const { width, height } = drawing;
  const { kind, rink, level } = scene;
  const trace = scene.trace?.[layout];
  const from = scene.from;
  const middle =
    onRooms && kind === "floor" && !only ? signOfRooms(drawing) : null;
  const shown = (id: string) => id === scene.pick || id === scene.lit;
  const pins = middle
    ? drawing.pins.filter((pin) => pin.style !== "room" || shown(pin.id))
    : drawing.pins;
  // A room that was picked has its own flag, and needs no second one beside it.
  const together =
    middle && !pins.some((pin) => pin.style === "room") ? middle : null;

  const rested = useCallback(
    (fitted: boolean) => {
      if (kind !== "region" && box.current && view.current && map.current)
        settle(
          { box: box.current, view: view.current, map: map.current },
          camera.current?.scale ?? 1,
          fitted,
        );
      onZoomed();
    },
    [box, camera, kind, onZoomed],
  );

  // A new picture: it stands as a whole, and the last one goes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the place it came from is read once.
  useLayoutEffect(() => {
    const [its, sheet] = [view.current, map.current];
    // Not `box.current`: coming back from a wait for a stylesheet, this runs
    // before the box around it has its ref again.
    const window = its?.parentElement as HTMLDivElement | null;
    if (!window || !its || !sheet) return;
    const stand = { kind, rink, level };
    const eye = new Camera(window, its, sheet, drawing, kind, rested);
    camera.current = eye;
    walk.current = new Walk(sheet);
    eye.near();
    const old = left.current;
    left.current = null;
    if (old && !prefersReducedMotion() && !document.hidden) {
      window.appendChild(old.node);
      old.node.scrollTo(...old.scroll);
      const middle: Point = [
        window.clientWidth / 2,
        window.clientHeight * 0.46,
      ];
      pass(
        moveBetween(old.stand, stand),
        old.node,
        its,
        old.at,
        from ? eye.spot(from) : middle,
      );
    }
    return () => {
      eye.stop();
      walk.current?.stop();
      const node = its.cloneNode(true) as HTMLElement;
      node.dataset.old = "";
      node.inert = true;
      node.setAttribute("aria-hidden", "true");
      const spot =
        sheet.querySelector<HTMLElement>("[data-pressed]") ??
        sheet.querySelector<HTMLElement>("[data-near], [data-picked]");
      const [x, y] = [its.scrollLeft, its.scrollTop];
      left.current = {
        node,
        stand,
        scroll: [x, y],
        at: spot
          ? [
              sheet.offsetLeft + spot.offsetLeft - x,
              sheet.offsetTop + spot.offsetTop - y,
            ]
          : [window.clientWidth / 2, window.clientHeight * 0.46],
      };
    };
  }, [drawing, kind, rink, level]);

  // The same picture with another flag chosen keeps its place.
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is drawn decides, not what is read.
  useLayoutEffect(() => {
    walk.current?.reset();
    if (camera.current) rested(camera.current.fitted);
  }, [shapes, scene.pick, scene.lit, trace, scene.words, !!together]);

  // Zoomed in, a new mark that stands out of sight comes to the middle.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new mark moves the picture.
  useLayoutEffect(() => {
    const eye = camera.current;
    if (!eye || eye.fitted || !view.current) return;
    const pin = map.current?.querySelector<HTMLElement>(
      "[data-picked], [data-lit]",
    );
    if (!pin || inSight(pin, view.current)) return;
    eye.read();
    eye.look(eye.scale, spotOf(pin));
  }, [scene.pick, scene.lit]);

  return (
    <div ref={view} className="rinks-plan__view" data-kind={kind}>
      <div
        ref={map}
        className="rinks-plan__map"
        data-portrait={on(height > width && kind !== "region")}
      >
        <Picture scene={scene} drawing={drawing} shapes={shapes} />
        <svg
          className="rinks-plan__over"
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden="true"
        >
          <Over
            drawing={drawing}
            aerial={kind === "aerial"}
            name={scene.name}
          />
          {kind === "region" && (
            <text className="rinks-plan__town" x={176} y={628}>
              Seattle
            </text>
          )}
          {drawing.pins.map((pin) => (
            <Leader
              key={`${pin.id} ${pin.x} ${pin.y}`}
              pin={pin}
              data-on={on(pin.id === scene.pick || pin.id === scene.lit)}
              data-near={on(pin.id === near)}
              data-kind={pin.style}
              data-dim={on(only && !only.includes(pin.id))}
            />
          ))}
          {trace && (
            <Route key={String(trace)} trace={trace} turn={drawing.transform} />
          )}
        </svg>
        {together && (
          <button
            type="button"
            className="rinks-plan__pin"
            data-kind="service"
            data-on=""
            style={together}
            onClick={onRooms}
          >
            <RinkSign name="room" />
            <span>Locker rooms</span>
          </button>
        )}
        {pins.map((pin) => (
          <button
            key={`${pin.id} ${pin.x} ${pin.y}`}
            type="button"
            className="rinks-plan__pin"
            data-kind={pin.style}
            data-pin={pin.id}
            data-anchor={pin.anchor}
            data-lit={on(pin.id === scene.lit)}
            data-ours={on(scene.kind === "floor" && pin.id === scene.ours)}
            data-picked={on(pin.id === scene.pick)}
            data-near={on(pin.id === near)}
            data-dim={on(only && !only.includes(pin.id))}
            aria-pressed={pin.id === scene.pick}
            aria-label={scene.say(pin)}
            style={{
              left: share(pin.x, width),
              top: share(pin.y, height),
              ...(BOXED.has(pin.style) && {
                width: share(pin.width, width),
                height: share(pin.height, height),
              }),
            }}
            onClick={(event) => {
              event.currentTarget.dataset.pressed = "";
              onPick(nearest(event.currentTarget, event) ?? pin.id);
            }}
          >
            <Words pin={pin} text={scene.words?.[pin.id] ?? pin.text} />
          </button>
        ))}
        {typeof trace === "string" && (
          <span className="rinks-plan__walker" hidden>
            {walker}
          </span>
        )}
      </div>
    </div>
  );
}

/** Doors stand closer together than a thumb is wide: a tap goes to the room nearest to it. */
function nearest(
  hit: HTMLElement,
  {
    detail,
    clientX,
    clientY,
  }: { detail: number; clientX: number; clientY: number },
) {
  if (hit.dataset.kind !== "room" || !detail) return null;
  const rooms = hit.parentElement?.querySelectorAll<HTMLElement>(
    ".rinks-plan__pin[data-kind=room]",
  );
  let best: string | null = null;
  let least = Number.POSITIVE_INFINITY;
  for (const room of rooms ?? []) {
    const { x, y, width, height } = room.getBoundingClientRect();
    const far = Math.hypot(x + width / 2 - clientX, y + height / 2 - clientY);
    if (far >= least) continue;
    least = far;
    best = room.dataset.pin ?? null;
  }
  return best;
}

export function Plan({
  scene,
  near = null,
  only,
  walker,
  credit,
  full = false,
  ref,
  onFull,
  onLarge,
  onPick,
  onRooms,
}: {
  scene: Scene;
  /** The flag a row in the list points at. */
  near?: string | null;
  /** The flags a search leaves. */
  only?: readonly string[];
  walker?: ReactNode;
  credit?: ReactNode;
  full?: boolean;
  ref?: Ref<PlanHandle>;
  onFull?: (full: boolean) => void;
  /** Opens it as a place, where the plan is large. */
  onLarge?: () => void;
  onPick: (id: string) => void;
  /** All locker rooms: their one sign where a plan is too narrow for the numbers. */
  onRooms?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const camera = useRef<Camera | null>(null);
  const walk = useRef<Walk | null>(null);
  const left = useRef<Left | null>(null);
  const [layout, setLayout] = useState<keyof Layout<Drawing> | null>(null);
  const [zoom, setZoom] = useState({ least: true, close: false, most: false });
  const [small, setSmall] = useState(false);
  const [tight, setTight] = useState(false);
  const { drawing, kind, tall } = scene;
  const file = kind === "floor" ? drawing[layout ?? "wide"].image : undefined;
  const { shapes, failed, again } = useArt(layout ? file : undefined);
  const waiting = Boolean(file) && !shapes;

  const zoomed = useCallback(() => {
    const eye = camera.current;
    if (!eye) return;
    const next = {
      least: eye.fitted,
      close: eye.scale >= eye.least * 1.6,
      most: eye.scale >= eye.most * 0.995,
    };
    setZoom((was) =>
      was.least === next.least &&
      was.close === next.close &&
      was.most === next.most
        ? was
        : next,
    );
  }, []);

  useLayoutEffect(() => {
    const window = box.current;
    if (!window) return;
    let [w, h] = [0, 0];
    const measure = () => {
      const { clientWidth, clientHeight } = window;
      if (Math.abs(clientWidth - w) < 1 && Math.abs(clientHeight - h) < 1)
        return;
      [w, h] = [clientWidth, clientHeight];
      setSmall(
        clientWidth < 560 || window.closest(".rinks-guide--side") !== null,
      );
      setTight(clientWidth < 360);
      setLayout(choose(window, drawing, kind, tall));
      // Another layout is another picture, which stands as a whole by itself.
      camera.current?.resize();
    };
    // What a finger brought to the middle, while the window kept its size.
    const scrolled = () => {
      const { clientWidth, clientHeight } = window;
      if (clientWidth === w && clientHeight === h) camera.current?.read();
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(window);
    window.addEventListener("scroll", scrolled, true);
    return () => {
      seen.disconnect();
      window.removeEventListener("scroll", scrolled, true);
    };
  }, [drawing, kind, tall]);

  useImperativeHandle(ref, () => ({
    walk: (to, options) =>
      walk.current?.to(to, prefersReducedMotion(), options) ?? false,
    near: (ms = 260) => camera.current?.near(prefersReducedMotion() ? 0 : ms),
  }));
  const dragged = useDrag(box);
  usePinch(box, camera, zoomed);

  const step = (by: 1 | -1) => {
    const chosen =
      camera.current?.map.querySelector<HTMLElement>("[data-picked]");
    camera.current?.zoom(
      by,
      chosen ? spotOf(chosen) : null,
      prefersReducedMotion() ? 0 : 260,
    );
  };
  const torn = failed && !shapes;

  return (
    <div
      ref={box}
      className="rinks-plan"
      data-paint="black"
      data-kind={kind}
      data-small={on(small)}
      data-calm={on(small && kind === "floor" && !zoom.close && !only)}
      data-waiting={on(waiting)}
      data-torn={on(torn)}
      aria-busy={waiting && !torn}
    >
      <Styles href={styles} />
      {layout && (
        <View
          key={`${scene.rink} ${kind} ${scene.level ?? ""} ${layout}`}
          {...{ scene, layout, shapes, near, only, walker }}
          {...{ box, camera, walk, left }}
          onPick={(id) => {
            if (!dragged.current) onPick(id);
          }}
          onRooms={
            onRooms && tight && !zoom.close
              ? () => {
                  if (!dragged.current) onRooms();
                }
              : undefined
          }
          onZoomed={zoomed}
        />
      )}
      {credit && <p className="rinks-plan__credit">{credit}</p>}
      {kind !== "region" && !torn && (
        // biome-ignore lint/a11y/useSemanticElements: a set of buttons, not a set of fields.
        <div className="rinks-plan__zoom" role="group" aria-label="Zoom">
          {onLarge && (
            <button type="button" aria-label="Open large" onClick={onLarge}>
              <Maximize aria-hidden />
            </button>
          )}
          {onFull && (
            <button
              type="button"
              aria-pressed={full}
              aria-label="Whole plan"
              onClick={() => onFull(!full)}
            >
              {full ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
            </button>
          )}
          <button
            type="button"
            aria-label="Zoom in"
            disabled={zoom.most}
            onClick={() => step(1)}
          >
            <Plus aria-hidden />
          </button>
          <button
            type="button"
            data-back
            aria-label="Zoom out"
            disabled={zoom.least}
            onClick={() => step(-1)}
          >
            <Minus aria-hidden />
          </button>
          <button
            type="button"
            data-back
            aria-label="Fit map"
            disabled={zoom.least}
            onClick={() =>
              camera.current?.near(prefersReducedMotion() ? 0 : 260)
            }
          >
            <ScanLine aria-hidden />
          </button>
        </div>
      )}
      {torn && (
        <div className="rinks-plan__torn" role="alert">
          <Poster lines={["The plan", "didn’t load"]} />
          <Button variant="primary" onClick={() => again()}>
            <RefreshCw aria-hidden />
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}
