import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { type CellyKind, celly, outcome } from "../../packages/ui/src/celly.ts";
import { drag } from "../../packages/ui/src/drag.ts";
import {
  flip,
  type Motion,
  move,
  useMotion,
} from "../../packages/ui/src/motion.ts";
import {
  durations,
  type Volume,
  volumes,
} from "../../packages/ui/src/tokens.ts";
import "../../packages/ui/src/tokens.css";
import "./motion.css";

const element = <T extends HTMLElement>(ref: RefObject<T | null>): T => {
  if (!ref.current) throw new Error("Not on the page");
  return ref.current;
};

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="parts-motion__part" aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** Says that a press arrived. */
function Press({ label = "Press" }: { label?: string }) {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      {label} {count}
    </button>
  );
}

const jobs = [
  { name: "Barn Owls", words: "Can you sub?" },
  { name: "Fog Hawks", words: "In or out?" },
  { name: "Your goal", words: "Watch it" },
  { name: "Ice Owls", words: "Who drives?" },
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
            data-color={id % jobs.length}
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
                  <div className="parts-motion__row">
                    <button type="button" onClick={change}>
                      Done
                    </button>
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
          <button
            type="button"
            aria-expanded={open === name}
            onClick={() => toggle(name)}
          >
            {name}
          </button>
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
  const [names, setNames] = useState(["Rae", "Pat", "Nik", "Sam", "Lou"]);
  const list = useRef<HTMLOListElement>(null);
  return (
    <>
      <button
        type="button"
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
      </button>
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
      <button type="button" onClick={() => setOpen(true)}>
        Open sheet
      </button>
      {open && (
        <div
          className="parts-motion__sheet"
          ref={panel}
          role="dialog"
          aria-label="Sheet"
        >
          <header className="parts-motion__sheet-head">
            <h3>Thursday</h3>
            <button type="button" onClick={() => shut.current()}>
              Close
            </button>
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

const times = ["8:30", "8:45", "9:10"] as const;
function Digits() {
  const [step, setStep] = useState(0);
  const root = useRef<HTMLSpanElement>(null);
  const now = times[step % times.length] ?? times[0];
  const was = step ? (times[(step - 1) % times.length] ?? times[0]) : now;
  useLayoutEffect(() => {
    if (!step) return;
    const up = was < now ? 1 : -1;
    const cells = [...element(root).children].filter(
      (cell) => cell.children.length > 1,
    );
    const motions = cells.reverse().flatMap((cell, index) => {
      const [old, fresh] = cell.children;
      if (!old || !fresh) return [];
      const delay = index * 50;
      return [
        move(
          fresh,
          { translate: "0 0%" },
          { from: { translate: `0 ${up * 105}%` }, spring: "digit", delay },
        ),
        move(
          old,
          { translate: `0 ${up * -105}%` },
          { from: { translate: "0 0%" }, spring: "digit", delay },
        ),
      ];
    });
    return () => {
      for (const motion of motions) motion.stop();
    };
  }, [step, now, was]);
  return (
    <div className="parts-motion__row">
      <button type="button" onClick={() => setStep(step + 1)}>
        Next time
      </button>
      <output className="sr-only" aria-label="Time">
        {now}
      </output>
      <span className="parts-motion__digits" ref={root} aria-hidden="true">
        {[...now].map((digit, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: A digit is its place.
          <span key={index}>
            {was[index] !== digit && <i key={`was-${step}`}>{was[index]}</i>}
            <i key={`now-${step}`}>{digit}</i>
          </span>
        ))}
      </span>
    </div>
  );
}

function WasNow() {
  const [moved, setMoved] = useState(false);
  const line = useRef<HTMLSpanElement>(null);
  const fresh = useRef<HTMLModElement>(null);
  useLayoutEffect(() => {
    if (!moved) return;
    move(
      element(line),
      { transform: "skewY(-9deg) scaleX(1)" },
      {
        from: { transform: "skewY(-9deg) scaleX(0)" },
        ms: 220,
      },
    );
    move(
      element(fresh),
      { translate: "0 0", opacity: 1 },
      { from: { translate: "-14px 0", opacity: 0 }, ms: 300, delay: 160 },
    );
  }, [moved]);
  return (
    <div className="parts-motion__row">
      <button type="button" onClick={() => setMoved(!moved)}>
        {moved ? "Back to 9:00" : "Move to 9:20"}
      </button>
      <p className="parts-motion__was">
        {moved ? (
          <>
            <del>
              9:00
              <span ref={line} />
            </del>{" "}
            <ins ref={fresh}>9:20</ins>
          </>
        ) : (
          "9:00"
        )}
      </p>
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
      <div className="parts-motion__row">
        {(Object.keys(teams) as (keyof typeof teams)[]).map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={team === name}
            onClick={() => setTeam(name)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="parts-motion__row">
        {(Object.keys(kinds) as CellyKind[]).map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={(event) => celly(event.currentTarget, { kind, colors })}
          >
            {kinds[kind]}
          </button>
        ))}
      </div>
      <div className="parts-motion__row">
        <button
          type="button"
          onClick={async (event) => {
            setHeld("Held");
            await outcome(event.currentTarget, { kind: "win", colors });
            setHeld("Went on");
          }}
        >
          Hold a win
        </button>
        <output aria-label="Outcome">{held}</output>
        <Press />
      </div>
    </>
  );
}

export default function MotionParts() {
  const { still, volume } = useMotion();
  return (
    <main className="parts-motion">
      <h1>Motion</h1>
      <div className="parts-motion__row">
        {(Object.keys(volumes) as Volume[]).map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={volume === name}
            onClick={() => {
              document.documentElement.dataset.volume = name;
            }}
          >
            {name}
          </button>
        ))}
        <output aria-label="Motion">{still ? "Still" : "Moves"}</output>
      </div>
      <Part title="Line change">
        <LineChange />
      </Part>
      <Part title="Open">
        <Strips />
      </Part>
      <Part title="Reorder">
        <Order />
      </Part>
      <Part title="Drag">
        <Swipe />
      </Part>
      <Part title="Sheet">
        <Sheet />
      </Part>
      <Part title="Digits">
        <Digits />
      </Part>
      <Part title="Old and new">
        <WasNow />
      </Part>
      <Part title="Confetti">
        <Celly />
      </Part>
    </main>
  );
}
