import {
  type ComponentType,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import {
  Button,
  type CellyKind,
  celly,
  drag,
  flip,
  type Motion,
  move,
  outcome,
  Roll,
  useMotion,
  WasNow,
} from "../../packages/ui/src";
import { type Paint, paintProps } from "../../packages/ui/src/paint";
import { durations } from "../../packages/ui/src/tokens";
import type { States } from "./main";
import "./motion.css";

const element = <T extends HTMLElement>(ref: RefObject<T | null>): T => {
  if (!ref.current) throw new Error("Not on the page");
  return ref.current;
};

/** Says that a press arrived. */
function Press({ label = "Press" }: { label?: string }) {
  const [count, setCount] = useState(0);
  return (
    <Button onClick={() => setCount(count + 1)}>
      {label} {count}
    </Button>
  );
}

const jobs: { name: string; words: string; paint: Paint }[] = [
  {
    name: "Barn Owls",
    words: "Can you sub?",
    paint: { team: "#f3d9a4", second: "#4a1610" },
  },
  {
    name: "Fog Hawks",
    words: "In or out?",
    paint: { team: "#12355f", second: "#d5f1fc" },
  },
  { name: "Your goal", words: "Watch it", paint: "snow" },
  {
    name: "Ice Owls",
    words: "Who drives?",
    paint: { team: "#7fd6f7", second: "#12355f" },
  },
];

function LineChange() {
  const [{ first, leaving }, setLine] = useState<{
    first: number;
    leaving: number | null;
  }>({ first: 0, leaving: null });
  const stack = useRef<HTMLDivElement>(null);
  const under = useRef<Motion[]>([]);

  const change = () => {
    for (const motion of under.current) motion.stop();
    const root = element(stack);
    const at = (id: number) => {
      const found = root.querySelector<HTMLElement>(`[data-job="${id}"]`);
      if (!found) throw new Error("No such job");
      return found;
    };
    const boards = root.querySelectorAll("[data-waits]:not([data-next])");
    const rest = flip(
      boards,
      () => flushSync(() => setLine({ first: first + 1, leaving: first })),
      { delay: 60 },
    );
    const out = at(first);
    const next = at(first + 1).firstElementChild ?? at(first + 1);
    const { offsetWidth: width, offsetHeight: height } = out;
    const tan = Number(getComputedStyle(root).getPropertyValue("--tan"));
    const rise = width * tan;
    const lean = Math.min(height * 0.16, width * 0.24);
    // The trailing edge leans without an animated shape, which would cost a
    // frame: the field draws back under a fixed cut that starts outside it.
    out.style.clipPath = `polygon(0px 0px, 100% 0px, 100% ${height - rise}px, ${-lean}px ${height + lean * tan}px)`;
    const leaves = move(
      out,
      [
        {
          translate: `${width * 0.12 + lean}px ${-rise * 0.12}px`,
          offset: 0.4,
        },
        { translate: `${width + 8 + lean}px ${-rise}px` },
      ],
      { ms: durations.leave },
    );
    const field = move(
      out.firstElementChild ?? out,
      [
        { translate: `${-lean}px 0`, offset: 0.4 },
        { translate: `${-lean}px 0` },
      ],
      { ms: durations.leave },
    );
    const comes = move(
      next,
      { translate: "0 0" },
      { from: { translate: "0 92px" }, spring: "hop", delay: 210 },
    );
    const joins = move(
      at(first + 4),
      { translate: "0 0" },
      { from: { translate: "0 100%" }, spring: "settle", delay: 60 },
    );
    const all = [leaves, field, rest, comes, joins];
    under.current = all;
    // Taken off the page once everything rests, so that nothing is laid out
    // while it moves.
    void Promise.all(all.map((motion) => motion.finished)).then(() =>
      setLine((line) =>
        line.leaving === first ? { ...line, leaving: null } : line,
      ),
    );
  };

  const ids = Array.from({ length: 4 }, (_, index) => first + index);
  return (
    <div className="parts-motion__stack" ref={stack}>
      {[...(leaving === null ? [] : [leaving]), ...ids].map((id) => {
        const job = jobs[id % jobs.length];
        if (!job) return null;
        const open = id === first || id === leaving;
        return (
          <article
            key={id}
            data-job={id}
            {...paintProps(open ? job.paint : "steel")}
            data-waits={open ? undefined : ""}
            data-next={id === first + 1 ? "" : undefined}
            data-leaves={id === leaving ? "" : undefined}
            inert={id === leaving}
          >
            <div>
              <h3>{job.name}</h3>
              {open && (
                <>
                  <p>{job.words}</p>
                  <div className="actions">
                    <Button onClick={change}>Done</Button>
                    <Press />
                  </div>
                </>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function Strips() {
  const [open, setOpen] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const names = ["Tuesday", "Thursday", "Sunday"];
  const toggle = (name: string) => {
    const now = open === name ? null : name;
    flip(element(list).children, () => flushSync(() => setOpen(now)), {
      ms: durations.open,
    });
    if (now)
      move(
        element(body),
        { clipPath: "inset(0px 0px 0%)" },
        {
          from: { clipPath: "inset(0px 0px 100%)" },
          spring: "settle",
          ms: durations.open,
        },
      );
  };
  return (
    <div className="parts-motion__strips" ref={list}>
      {names.map((name) => (
        <article className="parts-motion__strip" key={name}>
          <Button aria-expanded={open === name} onClick={() => toggle(name)}>
            {name}
          </Button>
          {open === name && (
            <div className="parts-motion__strip-body" ref={body}>
              <p>Doors 8:45 PM, ice 9:15 PM.</p>
              <Press />
            </div>
          )}
        </article>
      ))}
    </div>
  );
}

function Order() {
  const [names, setNames] = useState([
    "Germaine",
    "Mendoza",
    "Dolo",
    "Dunlop",
    "Reed",
  ]);
  const list = useRef<HTMLOListElement>(null);
  return (
    <>
      <Button
        onClick={() =>
          flip(element(list).children, () =>
            flushSync(() =>
              setNames(([one, two, ...rest]) =>
                one && two ? [...rest.reverse(), two, one] : rest,
              ),
            ),
          )
        }
      >
        Sort
      </Button>
      <ol ref={list}>
        {names.map((name) => (
          <li key={name}>
            <Press label={name} />
          </li>
        ))}
      </ol>
    </>
  );
}

const rows = Array.from({ length: 14 }, (_, row) => `Row ${row + 1}`);
function Sheet() {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const shut = useRef(() => {});
  shut.current = () => {
    const leaves = move(element(panel), { translate: "0 100%" });
    void leaves.finished.then(() => setOpen(false));
  };
  useLayoutEffect(() => {
    if (!open) return;
    const sheet = element(panel);
    move(sheet, { translate: "0 0" }, { from: { translate: "0 100%" } });
    return drag(sheet, {
      axis: "y",
      start: (down, delta) =>
        !(down.target instanceof Node) ||
        !element(scroller).contains(down.target) ||
        (delta > 0 && !element(scroller).scrollTop),
      move(delta) {
        sheet.style.translate = `0 ${delta > 0 ? delta : delta / 6}px`;
      },
      end(delta, velocity) {
        const from = { translate: sheet.style.translate };
        sheet.style.translate = "";
        if (delta > 12 && (velocity > 0.5 || delta > sheet.offsetHeight / 3))
          void move(sheet, { translate: "0 100%" }, { from }).finished.then(
            () => setOpen(false),
          );
        else move(sheet, { translate: "0 0" }, { from, spring: "settle" });
      },
    });
  }, [open]);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open sheet</Button>
      {open && (
        <div
          className="parts-motion__sheet"
          ref={panel}
          role="dialog"
          aria-label="Sheet"
        >
          <header className="parts-motion__sheet-head">
            <h3>Thursday</h3>
            <Button onClick={() => shut.current()}>Close</Button>
          </header>
          <div className="parts-motion__scroll" ref={scroller}>
            <Press />
            {rows.map((row) => (
              <p key={row}>{row}, words to select</p>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function Swipe() {
  const row = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState("Not dragged");
  useEffect(() => {
    const card = element(row);
    return drag(card, {
      axis: "x",
      move(delta) {
        card.style.translate = `${delta}px 0`;
      },
      end(delta) {
        const from = { translate: card.style.translate };
        card.style.translate = "";
        move(card, { translate: "0 0" }, { from, spring: "settle" });
        setSaid(delta ? "Dragged" : "Cancelled");
      },
    });
  }, []);
  return (
    <>
      <div className="parts-motion__swipe" ref={row}>
        <Press label="Edge" />
        <img
          alt="Blue square"
          src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='48' height='48'%3E%3Cpath fill='%237fd6f7' d='M0 0h48v48H0z'/%3E%3C/svg%3E"
        />
        <span>Words on the row</span>
      </div>
      <output aria-label="Drag">{said}</output>
    </>
  );
}

const times = ["8:30", "8:45", "9:10", "10:05"] as const;
function Digits() {
  const [step, setStep] = useState(0);
  const now = times[step % times.length] ?? times[0];
  return (
    <div className="actions">
      <Button onClick={() => setStep(step + 1)}>Next time</Button>
      <output aria-label="Time" className="parts-motion__time">
        <Roll value={now} />
      </output>
    </div>
  );
}

function OldAndNew() {
  const [moved, setMoved] = useState(false);
  return (
    <div className="actions">
      <Button onClick={() => setMoved(!moved)}>
        {moved ? "Back to 9:00" : "Move to 9:20"}
      </Button>
      <output aria-label="Start" className="parts-motion__time">
        <WasNow
          was={moved ? "9:00" : undefined}
          now={moved ? "9:20" : "9:00"}
        />
      </output>
    </div>
  );
}

const kinds: Record<CellyKind, string> = {
  win: "Win",
  mvp: "MVP",
  goalie: "Goalie found",
  best: "New best",
  lineup: "Lineup out",
  sub: "Sub in",
  goal: "Goal",
  target: "Target met",
  here: "Everyone here",
};
const teams = {
  "Ice Owls": ["#7fd6f7", "#f3f7f8", "#bfeafa", "#3f9fd6"],
  "Barn Owls": ["#f3d9a4", "#a83024", "#fbeed3", "#6b231b"],
  "No team": [],
};

function Celly() {
  const [team, setTeam] = useState<keyof typeof teams>("Ice Owls");
  const [held, setHeld] = useState("Not held");
  const colors = teams[team];
  return (
    <>
      <div className="actions">
        {(Object.keys(teams) as (keyof typeof teams)[]).map((name) => (
          <Button
            key={name}
            aria-pressed={team === name}
            onClick={() => setTeam(name)}
          >
            {name}
          </Button>
        ))}
      </div>
      <div className="actions">
        {(Object.keys(kinds) as CellyKind[]).map((kind) => (
          <Button
            key={kind}
            onClick={(event) => celly(event.currentTarget, { kind, colors })}
          >
            {kinds[kind]}
          </Button>
        ))}
      </div>
      <div className="actions">
        <Button
          onClick={async (event) => {
            setHeld("Held");
            await outcome(event.currentTarget, { kind: "win", colors });
            setHeld("Went on");
          }}
        >
          Hold a win
        </Button>
        <output aria-label="Outcome">{held}</output>
        <Press />
      </div>
    </>
  );
}

function Preference() {
  const { still, volume } = useMotion();
  return (
    <output aria-label="Motion">
      {still ? "Still" : "Moves"}, {volume}
    </output>
  );
}

const parts: Record<string, ComponentType> = {
  Preference,
  "Line change": LineChange,
  Open: Strips,
  Reorder: Order,
  Drag: Swipe,
  Sheet,
  Digits,
  "Old and new": OldAndNew,
  Confetti: Celly,
};
export const states: States = Object.fromEntries(
  Object.entries(parts).map(([name, Part]) => [
    name,
    () => (
      <section className="parts-motion" aria-label={name}>
        <Part />
      </section>
    ),
  ]),
);
