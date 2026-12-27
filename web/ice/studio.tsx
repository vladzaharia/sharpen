import {
  Download,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  StepBack,
  StepForward,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "../../packages/ui/src/buttons";
import { Field } from "../../packages/ui/src/forms";
import { Slab } from "../../packages/ui/src/slab";
import { away, falcons, home } from "../apps/hone/rig/demo/drill";
import { type Finish, finishes } from "../apps/hone/rig/looks";
import { clubColours, type Uniform } from "../apps/hone/rig/uniform";
import { save } from "./export";
import {
  type Action,
  actions,
  type Direction,
  directions,
  duration,
  rehearsal,
  type Settings,
} from "./rehearsal";
import "./studio.css";

const clock = (time: number) =>
  `${Math.floor(time / 60)}:${(time % 60).toFixed(2).padStart(5, "0")}`;
const looks = Object.entries(finishes).map(([value, label]) => ({
  value: value as Finish,
  label,
}));
const defaults: Settings = {
  style: "signature",
  action: "rush",
  kit: falcons,
  coach: false,
  offset: 2.5,
  turn: 10,
  compare: "both",
  bend: 0,
};
const presets = [
  { name: "Falcons", primary: falcons.primary, secondary: falcons.secondary },
  { name: "North", primary: home.primary, secondary: home.secondary },
  { name: "West", primary: away.primary, secondary: away.secondary },
  { name: "Spruce", primary: "#005d44", secondary: "#ffce54" },
  { name: "Ice", primary: "#60c4e4", secondary: "#0b2344" },
  { name: "Flame", primary: "#f66118", secondary: "#142338" },
];
const still = matchMedia("(prefers-reduced-motion: reduce)");
const texts: Record<Action, string> = {
  rush: "Skater",
  stride: "Skater",
  crossover: "Skater",
  shot: "Skater",
  goalie: "Goalie",
  team: "Team",
  stick: "Stick",
  puck: "Puck",
  rink: "Rink",
};
const clips = Object.entries(actions);
function Scene() {
  const [options, set] = useState(defaults);
  const { action, style, kit, coach, offset, turn } = options;
  const [playing, play] = useState(false);
  const [speed, rate] = useState(0.5);
  const [direction, aim] = useState<Direction>("angle");
  const [full, expand] = useState(false);
  const [failure, fail] = useState("");
  const [busy, opening] = useState(true);
  const [saving, downloading] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null),
    slider = useRef<HTMLInputElement>(null),
    time = useRef<HTMLOutputElement>(null);
  const stage = useRef<ReturnType<typeof rehearsal> | null>(null);
  const latest = useRef(options);
  const fraction = useRef(0.16);
  latest.current = options;
  const keeper = action === "goalie";
  const personal = keeper || texts[action] === "Skater";
  const stored = useRef({ home: falcons, away });
  const [side, choose] = useState<"home" | "away">("home");
  const update = useCallback((t: number) => {
    fraction.current = t;
    if (slider.current) slider.current.value = String(t);
    if (time.current)
      time.current.value = clock(t * duration[latest.current.action]);
  }, []);
  const onError = useCallback((e: unknown) => {
    console.error(e);
    fail("Couldn’t display the model");
    opening(false);
    play(false);
  }, []);
  useEffect(() => {
    if (!canvas.current) return;
    try {
      stage.current = rehearsal(
        canvas.current,
        latest.current,
        update,
        onError,
      );
    } catch (e) {
      onError(e);
    }
    const hide = () => {
      if (document.hidden || still.matches) play(false);
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") expand(false);
    };
    const watch = new IntersectionObserver(([entry]) => {
      if (entry && !entry.isIntersecting) play(false);
    });
    watch.observe(canvas.current);
    document.addEventListener("visibilitychange", hide);
    document.addEventListener("keydown", onEscape);
    still.addEventListener("change", hide);
    return () => {
      watch.disconnect();
      document.removeEventListener("visibilitychange", hide);
      document.removeEventListener("keydown", onEscape);
      still.removeEventListener("change", hide);
      stage.current?.dispose();
      stage.current = null;
    };
  }, [update, onError]);
  useEffect(() => {
    let current = true;
    opening(true);
    fail("");
    const scene = stage.current;
    scene
      ?.show({ ...latest.current, action, style })
      .then(() => {
        if (current) {
          scene.update(latest.current);
          opening(false);
        }
      })
      .catch((e) => {
        if (current) onError(e);
      });
    return () => {
      current = false;
    };
  }, [action, style, onError]);
  useEffect(() => {
    stage.current?.update(options);
  }, [options]);
  useEffect(() => {
    stage.current?.resume(playing && !busy, speed);
  }, [playing, speed, busy]);
  function patch(changes: Partial<Settings>) {
    set((o) => ({ ...o, ...changes }));
  }
  function wear(next: Uniform) {
    stored.current[side] = next;
    patch({ kit: next });
  }
  function changeSide(next: "home" | "away") {
    choose(next);
    patch({ kit: stored.current[next] });
  }
  function scene(next: Action) {
    if (next === action) return;
    aim("angle");
    const team = next === "goalie" ? "away" : keeper ? "home" : side;
    choose(team);
    patch({ action: next, coach: false, kit: stored.current[team] });
  }
  function view(next: Direction) {
    aim(next);
    stage.current?.direction(next);
  }
  function seek(next: number) {
    play(false);
    stage.current?.scrub(next);
  }
  async function exportFile() {
    downloading(true);
    try {
      const kind = keeper
        ? "goalie"
        : personal
          ? "skater"
          : action === "stick" || action === "puck"
            ? action
            : "rink";
      await save(style, kind, kit);
    } catch (e) {
      onError(e);
    } finally {
      downloading(false);
    }
  }
  const plate = kit.rehearsal ?? { name: "" };
  const gear = clubColours(kit, style);
  const embroider = (changes: Partial<NonNullable<Uniform["rehearsal"]>>) =>
    wear({ ...kit, rehearsal: { ...plate, ...changes } });
  const { compare = "both", bend = 0, blade = false, gaze } = options;
  return (
    <div className="studio" data-expanded={full || undefined}>
      <header>
        <h1>Hockey models</h1>
        <Slab
          label="Model"
          views
          options={looks}
          value={style}
          onChange={(value) => patch({ style: value })}
        />
        <select
          className="small-model"
          aria-label="Model"
          value={style}
          onChange={(e) => patch({ style: e.target.value as Finish })}
        >
          {looks.map((one) => (
            <option key={one.value} value={one.value}>
              {one.label}
            </option>
          ))}
        </select>
      </header>
      <div className="work">
        <section className="player-area" aria-label="3D preview">
          <div className="ice-window" aria-busy={busy}>
            <canvas
              ref={canvas}
              style={{ visibility: busy || failure ? "hidden" : "visible" }}
              aria-label={`${finishes[style]} · ${texts[action]}`}
            />
            {busy && !failure && (
              <span className="loading" role="status">
                Loading model
              </span>
            )}
            {failure && (
              <div className="loading">
                <p role="alert">{failure}</p>
                <Button onClick={() => location.reload()}>Try again</Button>
              </div>
            )}
          </div>
          <div className="transport">
            <Button
              className="square"
              aria-label="Previous frame"
              onClick={() =>
                seek(fraction.current - 1 / (duration[action] * 30))
              }
            >
              <StepBack />
            </Button>
            <Button
              variant="primary"
              className="square"
              disabled={busy || !!failure}
              aria-label={playing ? "Pause" : "Play"}
              onClick={() => play(!playing)}
            >
              {playing ? <Pause /> : <Play />}
            </Button>
            <Button
              className="square"
              aria-label="Next frame"
              onClick={() =>
                seek(fraction.current + 1 / (duration[action] * 30))
              }
            >
              <StepForward />
            </Button>
            <input
              className="track"
              ref={slider}
              aria-label="Time"
              type="range"
              min="0"
              max="1"
              step=".00001"
              defaultValue=".16"
              onChange={(e) => seek(e.target.valueAsNumber)}
            />
            <output ref={time} aria-label="Elapsed time">
              {clock(0.16 * duration[action])}
            </output>
            <select
              aria-label="Speed"
              value={speed}
              onChange={(e) => rate(Number(e.target.value))}
            >
              {[0.125, 0.25, 0.5, 1, 2].map((s) => (
                <option key={s} value={s}>
                  {s}×
                </option>
              ))}
            </select>
            <Button
              className="square"
              aria-label={full ? "Show controls" : "Expand"}
              onClick={() => expand(!full)}
            >
              {full ? <Minimize /> : <Maximize />}
            </Button>
          </div>
        </section>
        <aside>
          <div className="section">
            <Field label="Scene">
              <select
                value={action}
                onChange={(e) => scene(e.target.value as Action)}
              >
                {clips.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <div className="line">
              <Field label="Camera">
                <select
                  value={direction}
                  onChange={(e) => view(e.target.value as Direction)}
                >
                  {directions(action).map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
              <Button
                className="square"
                aria-label="Reset view"
                onClick={() => view("angle")}
              >
                <RotateCcw />
              </Button>
            </div>
          </div>
          {personal && (
            <div className="section">
              <Slab
                label="Uniform"
                options={[
                  { value: "home", label: "Home" },
                  { value: "away", label: "Away" },
                ]}
                value={side}
                onChange={changeSide}
              />
              <fieldset className="uniform-presets" aria-label="Team colors">
                {presets.map(({ name, primary, secondary }) => (
                  <Button
                    key={name}
                    aria-label={name}
                    aria-pressed={
                      primary === kit.primary && secondary === kit.secondary
                    }
                    onClick={() => wear({ ...kit, primary, secondary })}
                  >
                    <span style={{ backgroundColor: primary }}>
                      <i style={{ backgroundColor: secondary }} />
                    </span>
                  </Button>
                ))}
              </fieldset>
              <div className="pair colors">
                <Field label="Jersey">
                  <input
                    type="color"
                    value={kit.primary}
                    onChange={(e) => wear({ ...kit, primary: e.target.value })}
                  />
                </Field>
                <Field label="Stripe">
                  <input
                    type="color"
                    value={kit.secondary}
                    onChange={(e) =>
                      wear({ ...kit, secondary: e.target.value })
                    }
                  />
                </Field>
              </div>
              <div className="pair lettering">
                <Field label="Name">
                  <input
                    maxLength={14}
                    autoComplete="off"
                    spellCheck="false"
                    value={plate.name}
                    onFocus={() => view("back")}
                    onChange={(e) =>
                      wear({
                        ...kit,
                        rehearsal: { ...plate, name: e.target.value },
                      })
                    }
                  />
                </Field>
                <Field label="Number">
                  <input
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={3}
                    value={kit.number ?? ""}
                    onFocus={() => view("back")}
                    onChange={(e) =>
                      wear({
                        ...kit,
                        number: e.target.value.replace(/\D/g, "").slice(0, 3),
                      })
                    }
                  />
                </Field>
              </div>
              <div className="pair">
                <Field label="Chest">
                  <select
                    value={plate.crest ?? ""}
                    onChange={(e) => {
                      wear({
                        ...kit,
                        rehearsal: {
                          ...plate,
                          crest: (e.target.value ||
                            undefined) as typeof plate.crest,
                        },
                      });
                      view("front");
                    }}
                  >
                    <option value="">Team</option>
                    <option value="falcon">Falcon</option>
                    <option value="shield">Shield</option>
                    <option value="number">Number</option>
                    <option value="plain">Plain</option>
                  </select>
                </Field>
                <Field label="Pattern">
                  <select
                    value={plate.pattern ?? ""}
                    onChange={(e) =>
                      embroider({
                        pattern: (e.target.value ||
                          undefined) as typeof plate.pattern,
                      })
                    }
                  >
                    <option value="">Team</option>
                    <option value="wing">Wing</option>
                    <option value="classic">Classic</option>
                    <option value="sash">Sash</option>
                    <option value="solid">Solid</option>
                  </select>
                </Field>
              </div>
              <details className="gear">
                <summary>Gear and letter</summary>
                <div className="pair">
                  <Field label="Helmet">
                    <input
                      type="color"
                      value={gear.shell}
                      onChange={(e) => embroider({ shell: e.target.value })}
                    />
                  </Field>
                  <Field label="Gloves">
                    <input
                      type="color"
                      value={gear.team}
                      onChange={(e) => embroider({ gloves: e.target.value })}
                    />
                  </Field>
                  <Field label="Pants">
                    <input
                      type="color"
                      value={gear.pants}
                      onChange={(e) => embroider({ pants: e.target.value })}
                    />
                  </Field>
                  <Field label="Letter">
                    <select
                      value={plate.letter ?? ""}
                      onChange={(e) => {
                        embroider({
                          letter: (e.target.value ||
                            undefined) as typeof plate.letter,
                        });
                        view("front");
                      }}
                    >
                      <option value="">None</option>
                      <option value="C">C</option>
                      <option value="A">A</option>
                    </select>
                  </Field>
                </div>
                <Button
                  wide
                  onClick={() =>
                    embroider({
                      shell: undefined,
                      gloves: undefined,
                      pants: undefined,
                      letter: undefined,
                    })
                  }
                >
                  Reset gear
                </Button>
              </details>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={coach}
                  onChange={(e) => patch({ coach: e.target.checked })}
                />
                Coach overlay
              </label>
              {coach && (
                <>
                  <Slab
                    label="Compare"
                    value={compare}
                    options={[
                      { value: "both", label: "Both" },
                      { value: "played", label: "Played" },
                      { value: "coached", label: "Coached" },
                    ]}
                    onChange={(value) => patch({ compare: value })}
                  />
                  <Field label={`Offset · ${offset} ft`}>
                    <input
                      type="range"
                      min="-6"
                      max="6"
                      step=".25"
                      value={offset}
                      onChange={(e) =>
                        patch({ offset: e.target.valueAsNumber })
                      }
                    />
                  </Field>
                  <Field label={`Turn · ${turn}°`}>
                    <input
                      type="range"
                      min="-90"
                      max="90"
                      step="5"
                      value={turn}
                      onChange={(e) => patch({ turn: e.target.valueAsNumber })}
                    />
                  </Field>
                  <Field label={`Lower hips · ${bend} in`}>
                    <input
                      type="range"
                      min="0"
                      max="6"
                      step=".5"
                      value={bend}
                      onChange={(e) => patch({ bend: e.target.valueAsNumber })}
                    />
                  </Field>
                  <div className="pair">
                    <Field label="Head">
                      <select
                        value={gaze ?? ""}
                        onChange={(e) =>
                          patch({
                            gaze:
                              e.target.value === ""
                                ? undefined
                                : Number(e.target.value),
                          })
                        }
                      >
                        <option value="">Original</option>
                        <option value="55">Left</option>
                        <option value="0">Ahead</option>
                        <option value="-55">Right</option>
                      </select>
                    </Field>
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={blade}
                        onChange={(e) => patch({ blade: e.target.checked })}
                      />
                      Blade down
                    </label>
                  </div>
                </>
              )}
            </div>
          )}
          <div className="section">
            <Button
              wide
              disabled={busy || saving || !!failure}
              onClick={exportFile}
            >
              <Download />
              {action === "team" ? "Export rink GLB" : "Export GLB"}
            </Button>
          </div>
        </aside>
      </div>
    </div>
  );
}
const root = document.getElementById("app");
if (root) createRoot(root).render(<Scene />);
