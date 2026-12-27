// Adapter for the local Hone measurement page. It sees the same frame as the
// film view. The model library never receives an ID, record or recording URL.
import { centre, heading, suggested } from "../apps/hone/rig/coach";
import { type Finish, finishes } from "../apps/hone/rig/looks";
import type { Stance } from "../apps/hone/rig/pose";
import type { Rink } from "../apps/hone/rig/rink";
import { button, menu } from "./choices";
import type { Lens } from "./lens";
import { folder } from "./library";
import { createLift, type LiftData } from "./lift";
import { highlights, nextRoute, readTracks, type Tracks } from "./paths";
import { tactics } from "./tactics";
import { approach, leadTime, spanAvailable, type Trial } from "./trial";
import { type CameraMode, viewer } from "./viewer";
import type { Body, Disc, Picture } from "./world";

type XY = { x: number; y: number };
type Thing = {
  id: string;
  kind: string;
  team?: string;
  number?: string | null;
  number_sure?: number;
  second?: boolean;
  key?: string;
};
type Entry = XY & {
  thing: Thing;
  was?: XY;
  dir?: number;
  doubled?: boolean;
  carried?: boolean;
  unsure?: boolean;
};
type Frame = {
  t: number;
  playing: boolean;
  everyone: Entry[];
  trail: { points: XY[] }[];
  lanes: { from: Entry; to: Entry; open: boolean }[];
  chosen?: Entry | null;
  zoom: boolean;
  puck?: { at: Disc | null } | null;
};
type RecordData = LiftData & {
  rink: Rink;
  body?: { camera?: Lens; things: Tracks };
};
type RecordPage = {
  rate: number;
  seconds: number;
  data: RecordData;
  film?: { start?: number; width?: number; height?: number };
  teams: unknown;
  body?: { spatial: boolean } | null;
  things: Thing[];
  pieceAt: (person: { id: string; key?: string }, at: number) => Entry | null;
};
type Tools = {
  kitOf: (
    item: Thing,
    teams: unknown,
  ) => { fabric: string; trim: string; stripes?: boolean };
  pathsOf: (thing: Thing, time: number, rate: number) => string[];
  meta: { name: string };
  state: {
    chosen: { id: string } | null;
    zoom: boolean;
    view: string;
    playing: boolean;
    t: number;
    speed: number;
  };
  choose: (thing: Thing | null) => void;
  setTime: (v: number) => void;
  play: (on: boolean) => void;
  film: {
    video: HTMLVideoElement;
    stop: () => void;
    seek: (at: number) => void;
  };
};

type Hit = { id: string; x: number; y: number; r: number; entry: Entry };
type Mode = "overview" | "camera";
const link = document.createElement("link");
link.rel = "stylesheet";
link.href = folder("replay.css");
document.head.appendChild(link);
function create(
  layer: HTMLElement,
  record: RecordPage,
  invalidate: () => void,
  tools: Tools,
) {
  const { state, pathsOf, kitOf, film, meta } = tools;
  const { body, rink } = record.data;
  const spatial = !!record.body?.spatial;
  const lift = !spatial && body ? createLift(record.data) : null;
  const lens = body?.camera ?? lift?.camera ?? null;
  const rate = body?.rate ?? record.rate;
  const read = body && spatial ? readTracks(body.things, rate) : null;
  const stage = layer.parentElement as HTMLElement;
  const marks = new Map<string, Stance>();
  const cameras = viewer(
    layer,
    rink,
    lens,
    {
      video: film.video,
      width: record.film?.width ?? 3840,
      height: record.film?.height ?? 1920,
      start: record.film?.start ?? 0,
    },
    invalidate,
  );
  const bar = document.createElement("div");
  bar.className = "rigbar";
  stage.parentElement?.insertBefore(bar, stage);
  const status = document.createElement("span");
  status.className = "rig-message";
  status.setAttribute("role", "status");
  layer.appendChild(status);
  let loading = true,
    failed = false,
    request = 0;
  let hits: Hit[] = [];
  let tags: Hit[] = [];
  const height = new Map<string, number>();
  let exact = false,
    alone = false;
  let trial: Trial | undefined;
  let running = false;
  let preview: Trial | undefined;
  const cancel = () => {
    if (running) tools.play(false);
    running = false;
    trial = undefined;
  };
  const plan = tactics(
    layer,
    rink,
    cameras,
    () => tools.play(false),
    () => {
      cancel();
      tools.setTime(state.t);
    },
    invalidate,
  );
  const run = button("Replay 2s", () => {
    if (running && trial) {
      tools.play(false);
      tools.setTime(trial.end);
      running = false;
      return;
    }
    if (!preview) return;
    trial = preview;
    running = true;
    plan.drawing(false);
    plan.strokes.length = 0;
    tools.setTime(trial.end - leadTime);
    tools.play(true);
  });
  plan.panel.appendChild(run);
  const known = new Set(
    record.data.things.filter((t) => t.kind === "skater").map((t) => t.id),
  );
  let cuts: ReturnType<typeof highlights> | undefined;
  let segment: { start: number; length: number; path?: string } | undefined;
  function single(t: Thing) {
    return t.kind === "goalie" && meta.name === "scrimmage";
  }
  function show(next: Finish) {
    if (next === "playbook" && window.matchMedia("(min-width: 740px)").matches)
      plan.set(true);
    const version = ++request;
    hits = [];
    tags = [];
    layer.dataset.loading = "true";
    delete layer.dataset.look;
    layer.dataset.count = "0";
    loading = true;
    failed = false;
    status.textContent = "Loading model";
    status.hidden = false;
    cameras.world
      .select(next, {
        team: true,
        goalie: record.things.some((t) => t.kind === "goalie" && !single(t)),
      })
      .then((open) => {
        if (version !== request || !open) return;
        loading = false;
        invalidate();
      })
      .catch(() => {
        if (version !== request) return;
        failed = true;
        loading = false;
        status.replaceChildren(
          "Couldn’t open the model",
          button("Try again", () => show(next)),
        );
        status.hidden = false;
      });
  }
  const styles = menu("Model", finishes, show);
  const fade = document.createElement("input");
  fade.type = "range";
  fade.min = "0";
  fade.max = "1";
  fade.step = ".01";
  fade.value = ".5";
  fade.hidden = true;
  fade.setAttribute("aria-label", "Film opacity");
  fade.addEventListener("input", () => cameras.fade(fade.valueAsNumber));
  function selectView(mode: CameraMode) {
    if (cameras.mode === "pair" || cameras.mode === "blend") film.stop();
    cameras.set(mode);
    camera.value = cameras.mode;
    fade.hidden = cameras.mode !== "blend";
    if (mode === "pair" || mode === "blend") film.seek(state.t);
    invalidate();
  }
  const options: Record<CameraMode, string> = {
    free: "Free",
    top: "Overhead",
    lens: "Film angle",
    pair: "Side by side",
    blend: "Overlay film",
  };
  const camera = menu("Camera", options, selectView);
  if (!lens)
    for (const option of Array.from(camera.options))
      if (!["free", "top"].includes(option.value)) option.remove();
  const reset = button("Reset view", () => {
    state.zoom = false;
    tools.choose(null);
    alone = false;
    solo.setAttribute("aria-pressed", "false");
    selectView("free");
  });
  const solo = button("Solo", () => {
    alone = !alone;
    solo.setAttribute("aria-pressed", String(alone));
    invalidate();
  });
  solo.setAttribute("aria-pressed", "false");
  const precision = menu(
    "Motion",
    { smooth: "Smooth", frames: "Source frames" },
    (next) => {
      exact = next === "frames";
      invalidate();
    },
  );
  precision.hidden = !body;
  const jump = menu(
    "Clip",
    { all: "Scrimmage", one: "Skater · 12s", minute: "Full ice · 1m" },
    (id) => {
      tools.play(false);
      if (!spatial || !body) return;
      cuts ??= highlights(body.things, rate, record.seconds, known);
      if (id === "all") segment = undefined;
      if (id === "one")
        segment = { ...cuts.follow, path: cuts.follow.id, length: 12 };
      if (id === "minute") segment = { start: cuts.busiest, length: 60 };
      tools.choose(null);
      alone = false;
      solo.setAttribute("aria-pressed", "false");
      if (segment) {
        tools.setTime(segment.start);
        if (segment.path) {
          const match = record.things.find((t) =>
            pathsOf(t, segment?.start ?? 0, record.rate).includes(
              segment?.path ?? "",
            ),
          );
          if (match) tools.choose(match);
          state.zoom = true;
        }
      }
      selectView("free");
    },
  );
  jump.hidden = !spatial || record.seconds < 60;
  for (const tool of [
    styles,
    camera,
    fade,
    jump,
    precision,
    solo,
    plan.coach,
    reset,
  ])
    bar.appendChild(tool);
  const note = document.createElement("span");
  note.className = "rig-source";
  note.textContent = body ? "Depth estimated" : "Places only";
  note.hidden = spatial;
  bar.appendChild(note);
  bar.appendChild(plan.panel);
  function stance(entry: Entry, t: number) {
    const thing = entry.thing;
    if (!body) return null;
    const time = exact ? Math.round(t * rate) / rate : t;
    let row: Stance | null = null;
    for (const path of pathsOf(thing, t, record.rate)) {
      row = read
        ? read(path, time, exact, marks.get(thing.id))
        : (lift?.at(path, time, marks.get(thing.id), exact) ?? null);
      if (row) {
        marks.set(thing.id, row);
        break;
      }
    }
    return row;
  }
  show("pro");
  function render(frame: Frame) {
    bar.hidden = false;
    const id = frame.chosen?.thing.id;
    if (trial) {
      if (
        !plan.open ||
        id !== trial.id ||
        frame.t < trial.end - leadTime - 0.001 ||
        (!running &&
          (Math.abs(frame.t - trial.end) > 0.001 ||
            frame.playing ||
            frame.chosen?.was))
      )
        cancel();
      else if (running && frame.t >= trial.end) {
        tools.play(false);
        tools.setTime(trial.end);
        running = false;
        return true;
      } else if (running && !frame.playing) cancel();
    }
    const shift = trial
      ? approach({ ...trial, change: plan.advice }, frame.t)
      : null;
    plan.adjust(
      frame.t,
      id ?? "",
      frame.playing,
      !!shift || frame.everyone.some((person) => !!person.was),
      !!trial,
    );
    run.textContent = running ? "Stop" : "Replay 2s";
    run.setAttribute("aria-pressed", String(running));
    layer.dataset.trial = String(running);
    solo.disabled = !id;
    plan.allow();
    if (loading || failed) return false;
    const chosen = frame.chosen;
    const by =
      trial?.by ??
      (chosen?.was
        ? { x: chosen.x - chosen.was.x, y: chosen.y - chosen.was.y }
        : { x: 0, y: 0 });
    preview =
      chosen &&
      (plan.changes || by.x || by.y) &&
      !frame.playing &&
      !frame.everyone.some((e) => e.thing.id !== id && e.was) &&
      spanAvailable(frame.t, segment?.start ?? 0, (t) => {
        const entry = record.pieceAt(chosen.thing, t);
        return entry?.thing.id === id ? entry : null;
      })
        ? { id: chosen.thing.id, end: frame.t, by, change: plan.advice }
        : undefined;
    run.disabled = !preview && !running;
    if (
      segment &&
      (frame.t < segment.start - 0.05 ||
        frame.t >= segment.start + segment.length)
    ) {
      if (
        frame.playing &&
        frame.t >= segment.start + segment.length &&
        frame.t < segment.start + segment.length + 0.5
      ) {
        tools.setTime(segment.start);
        return true;
      }
      segment = undefined;
      jump.value = "all";
    }
    height.clear();
    const picture: Picture = { people: [], puck: frame.puck?.at };
    let aim: XY | null = frame.chosen ?? null;
    let primary = false;
    let subject: Stance | undefined;
    const showRoutes = plan.open || styles.value === "playbook";
    const owners = new Map<string, Entry>();
    const shown: { point: XY; entry: Entry }[] = [];
    for (const raw of frame.everyone) {
      const t = raw.thing;
      const e =
        shift && t.id === id && (by.x || by.y)
          ? {
              ...raw,
              was: { x: raw.x, y: raw.y },
              x: Math.min(rink.length, Math.max(0, raw.x + shift.x)),
              y: Math.min(rink.width, Math.max(0, raw.y + shift.y)),
            }
          : raw;
      if (t.kind === "puck") {
        picture.puck = { x: e.x, y: e.y };
        continue;
      }
      if (single(t)) continue;
      const lead =
        segment?.path &&
        pathsOf(t, frame.t, record.rate).includes(segment.path);
      const selected = lead || t.id === id;
      if (alone && id && !selected) continue;
      const s = stance(e, frame.t);

      const { fabric, trim, stripes } = kitOf(t, record.teams);
      const number =
        t.number == null ||
        e.unsure ||
        e.doubled ||
        e.carried ||
        t.second ||
        (t.number_sure ?? 1) < 0.6
          ? null
          : String(t.number);
      const kit = {
        primary: fabric,
        secondary: trim,
        number,
        official: !!stripes,
      };
      if (!s) {
        // A spot may continue through a pose gap. Do not infer the movement
        // of any limb, or a stick, from the skater's path.
        picture.places ??= [];
        const places = picture.places;
        const from = e.was ?? e;
        const moved = !!e.was && plan.mode !== "actual";
        const point = moved ? e : from;
        owners.set(`magnet:${places.length}`, e);
        if (!moved || plan.mode === "both")
          places.push({ x: from.x, y: from.y, kit, selected: !!selected });
        if (moved)
          places.push({
            x: e.x,
            y: e.y,
            kit,
            selected: !!selected,
            coach: plan.mode === "both",
          });
        if (selected) {
          aim = point;
          primary = true;
          if (moved || showRoutes)
            picture.marks = { actual: from, target: moved ? point : undefined };
        }
        height.set(t.id, 0.32);
        shown.push({ point, entry: e });
        continue;
      }
      const item: Body = {
        id: t.id,
        stance: s,
        kit,
        goalie: t.kind === "goalie",
        selected: !!selected,
      };
      const dx = e.was ? e.x - e.was.x : 0,
        dy = e.was ? e.y - e.was.y : 0;
      owners.set(`skater:${item.id}`, e);
      owners.set(`skater:guide-${item.id}`, e);
      const altered = !!(dx || dy || (selected && plan.changes));
      const proposed = altered
        ? suggested(
            s,
            dx,
            dy,
            selected ? (shift?.advice ?? plan.advice) : {},
            shift?.weight,
          )
        : null;
      const played = plan.mode === "actual" || !proposed;
      const overlay = plan.mode === "both" && proposed;
      if (played || overlay) picture.people.push(item);
      if (proposed && !played)
        picture.people.push({
          ...item,
          id: `guide-${item.id}`,
          stance: proposed,
          coach: !!overlay,
          selected: !overlay && !!selected,
        });
      const pos = centre(played ? s : proposed);
      if (selected) {
        subject = s;
        aim = pos;
        primary = true;
        if (showRoutes || altered) {
          picture.marks = {
            actual: centre(s),
            facing: s.as[2] === 0 && s.as[3] === 0 ? heading(s) : undefined,
            target: !played && (dx || dy) ? pos : undefined,
          };
        }
      }
      shown.push({ point: pos, entry: e });
    }
    if (segment?.path && !primary && read) {
      const path = segment.path;
      const s = read(path, frame.t, exact);
      const raw = record.data.things.find((t) => t.id === path);
      if (s && raw) {
        const { fabric, trim } = kitOf(raw as Thing, record.teams);
        picture.people.push({
          id: path,
          stance: s,
          kit: { primary: fabric, secondary: trim, number: null },
          selected: true,
        });
        aim = {
          x: ((s.points[6] as number) + (s.points[9] as number)) / 2,
          y: ((s.points[7] as number) + (s.points[10] as number)) / 2,
        };
      }
    }
    plan.allow(subject, !!frame.chosen);
    if (showRoutes) {
      picture.marks ??= {};
      const ink = picture.marks;
      ink.pen = plan.strokes;
      const route = plan.route;
      if (frame.chosen && !alone && route === "pass" && !frame.playing) {
        const available = frame.lanes.filter(
          (l) =>
            l.open &&
            shown.some(({ entry }) => entry.thing.id === l.to.thing.id),
        );
        ink.passer = available[0]?.from;
        ink.lanes = available.map((l) => l.to);
      }
      if (frame.chosen) {
        if (route === "route" || route === "trail")
          ink.history = frame.trail.map((run) => run.points);
        if (route === "route" || route === "future") {
          const person = frame.chosen.thing;
          ink.future = [
            nextRoute(frame.chosen.was ?? frame.chosen, frame.t, (t) => {
              if (t > record.seconds) return;
              const entry = record.pieceAt(person, t);
              return entry?.thing.id === person.id ? entry : null;
            }),
          ];
        }
      }
    }
    const labels = cameras.render(
      picture,
      frame.t,
      aim,
      frame.zoom && !!(id || segment?.path),
    );
    tags = [];
    for (const area of labels ?? []) {
      const entry = owners.get(area.id);
      if (entry) tags.push({ ...area, entry });
    }
    hits = [];
    for (const { point, entry } of shown) {
      const z = height.get(entry.thing.id) ?? 2.7;
      const p = cameras.screen(point.x, point.y, z);
      if (!p.seen) continue;
      const top = cameras.screen(point.x, point.y, z < 1 ? 1.15 : 5.1);
      hits.push({
        id: entry.thing.id,
        entry,
        x: p.x,
        y: p.y,
        r: Math.max(14, Math.abs(top.y - p.y) * 0.82),
      });
    }
    delete layer.dataset.loading;
    const total = picture.people.length + (picture.places?.length ?? 0);
    layer.dataset.count = String(total);
    layer.dataset.poses = String(picture.people.length);
    layer.dataset.look = styles.value;
    status.hidden = !!total;
    if (!status.hidden) status.textContent = "No poses in this frame";
    return false;
  }
  return {
    render,
    get mode() {
      return cameras.orbit() ? "overview" : "camera";
    },
    get filmClock() {
      return cameras.mode === "pair" || cameras.mode === "blend";
    },
    setMode(mode: Mode) {
      selectView(mode === "camera" ? "lens" : "free");
    },
    drag: true,
    points: () => hits.map(({ id, x, y }) => ({ id, x, y })),
    resize: cameras.size,
    screen: cameras.screen,
    toRink: cameras.toRink,
    look: cameras.look,
    widen: cameras.widen,
    freeze: cameras.drag,
    heightOf: (entry: Entry) => height.get(entry.thing.id) ?? 2.7,
    hit(x: number, y: number) {
      const tag = tags.find(
        (area) => Math.hypot(x - area.x, y - area.y) <= area.r,
      );
      if (tag) return tag.entry;
      let best = 1,
        choice: Entry | null = null;
      for (const h of hits) {
        const score = Math.hypot(x - h.x, y - h.y) / h.r;
        if (score < best) {
          best = score;
          choice = h.entry;
        }
      }
      return choice;
    },
    hide() {
      bar.hidden = true;
      cancel();
      plan.hide();
      film.stop();
    },
    dispose() {
      request++;
      plan.dispose();
      bar.remove();
      cameras.dispose();
    },
  };
}

type LocalViews = Window & {
  HL_VIEWS?: Record<string, { name: string; create: typeof create }>;
};
const page = window as LocalViews;
page.HL_VIEWS ??= {};
page.HL_VIEWS.codex = { name: "Codex", create };
