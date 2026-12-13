import {
  Button,
  ComponentProvider,
  Field,
  Form,
  JerseyDisc,
  Modal,
} from "@sharpen/ui";
import { ArrowLeftRight, RotateCcw } from "lucide-react";
import { type FormEvent, useLayoutEffect, useRef, useState } from "react";
import {
  NO_FIRST_CHOICE,
  POSITION_NAMES,
  RANK_TWICE,
  RANK_WORDS,
} from "../../../src/copy";
import type { Ranking } from "../../../src/team/positions";
import { LineDiagram, TacticalRink } from "../../brand/rink";
import { Emoji } from "./common";

const skaters = ["C", "W", "D"] as const;

export function Positions() {
  const [ranks, save] = useState<Ranking>({ C: 1, W: 3, D: 2 });
  const [draft, edit] = useState<Ranking | null>(null);
  const [goalie, goal] = useState(false);
  const [error, warn] = useState("");
  const close = () => {
    edit(null);
    warn("");
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) return;
    const used = Object.values(draft).filter((rank) => rank !== null);
    if (new Set(used).size !== used.length) return warn(RANK_TWICE);
    if (!used.includes(1)) return warn(NO_FIRST_CHOICE);
    save(draft);
    goal(false);
    close();
  };
  const ordered = goalie
    ? [{ position: "G" as const, rank: 1 }]
    : skaters
        .flatMap((position) => {
          const rank = ranks[position];
          return rank === null ? [] : [{ position, rank }];
        })
        .sort((a, b) => a.rank - b.rank);
  return (
    <div className="positions-demo" id="skater">
      <div className="demo-name">
        <JerseyDisc size={32} number="27" variant="me" />
        <h3>Lu’s positions</h3>
        <span>Discord demo</span>
      </div>
      <div className="ranks-and-ice">
        <div className="ranking" aria-live="polite">
          {ordered.map(({ position, rank }) => (
            <div key={position + rank}>
              <Emoji id={`pos_${position.toLowerCase()}`} size={26} />
              <strong>{POSITION_NAMES[position]}</strong>
              {!goalie && <span>{RANK_WORDS[rank - 1]}</span>}
            </div>
          ))}
        </div>
        <LineDiagram
          key={ordered[0]?.position}
          position={ordered[0]?.position}
        />
      </div>
      <div className="position-actions interactive">
        <Button
          variant={goalie ? "secondary" : "primary"}
          aria-pressed={!goalie}
          aria-haspopup="dialog"
          onClick={() => edit(ranks)}
        >
          Skater
        </Button>
        <Button
          variant={goalie ? "primary" : "secondary"}
          aria-pressed={goalie}
          onClick={() => goal(true)}
        >
          Goalie
        </Button>
      </div>
      {draft && (
        <ComponentProvider>
          <Modal title="Rank Lu’s positions" onClose={close}>
            <Form className="rank-form" onSubmit={submit}>
              {skaters.map((position) => (
                <Field key={position} label={POSITION_NAMES[position]}>
                  <select
                    value={draft[position] ?? "no"}
                    onChange={(event) => {
                      const value = event.target.value;
                      edit({
                        ...draft,
                        [position]: value === "no" ? null : Number(value),
                      });
                      warn("");
                    }}
                  >
                    {RANK_WORDS.slice(0, 3).map((value, i) => (
                      <option key={value} value={i + 1}>
                        {value}
                      </option>
                    ))}
                    <option value="no">No</option>
                  </select>
                </Field>
              ))}
              {error && (
                <p className="rank-error" role="alert">
                  {error}
                </p>
              )}
              <div className="actions">
                <Button variant="secondary" onClick={close}>
                  Cancel
                </Button>
                <Button variant="primary" type="submit">
                  Save
                </Button>
              </div>
            </Form>
          </Modal>
        </ComponentProvider>
      )}
    </div>
  );
}

export function Lineup() {
  const [swapped, swap] = useState(false);
  const [published, publish] = useState(false);
  const field = useRef<HTMLDivElement>(null),
    was = useRef(false);
  useLayoutEffect(() => {
    if (was.current === swapped) return;
    was.current = swapped;
    const el = field.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const first = el.querySelector('[data-place="LW"] .jersey-disc');
    const second = el.querySelector(".spare .jersey-disc");
    if (!first || !second) return;
    const a = first.getBoundingClientRect(),
      b = second.getBoundingClientRect();
    const x = b.left - a.left + (b.width - a.width) / 2,
      y = b.top - a.top + (b.height - a.height) / 2;
    const move = (target: Element, dir: number) =>
      target.animate(
        [
          { translate: `${dir * x}px ${dir * y}px` },
          {
            translate: `${dir * (x / 2 + 35)}px ${(dir * y) / 2}px`,
            offset: 0.46,
          },
          { translate: "0px 0px" },
        ],
        { duration: 490, easing: "cubic-bezier(.36,.29,.22,1)" },
      );
    const slides = [move(first, 1), move(second, -1)];
    return () => {
      for (const slide of slides) slide.cancel();
    };
  }, [swapped]);
  const slots = [
    ["LW", swapped ? "Sam" : "Bo", swapped ? "7" : "12"],
    ["C", "Kim", "19"],
    ["RW", "Moe", "88"],
    ["LD", "Nik", "4"],
    ["RD", "Ola", "2"],
    ["G", "Dee", "31"],
  ] as const;
  return (
    <div className="line-demo" ref={field}>
      <div className="line-title">
        <img
          width="28"
          height="28"
          src="/app-icons/gameday/hone-mono.svg"
          loading="lazy"
          alt=""
        />{" "}
        <strong className="display">Hone</strong>
        <span>Line 1 · {published ? "Published" : "Draft"}</span>
      </div>
      <TacticalRink
        slots={slots.map(([position, name, number]) => ({
          position,
          name,
          number,
          mine: position === "C",
        }))}
      />
      <div className="spare">
        <JerseyDisc number={swapped ? "12" : "7"} size={32} />
        <strong>{swapped ? "Bo" : "Sam"}</strong>
        <span>Line 2 · Left wing</span>
      </div>
      <div className="line-actions interactive">
        <Button
          onClick={() => {
            if (published) {
              publish(false);
              swap(false);
            } else swap((v) => !v);
          }}
        >
          {published ? (
            <RotateCcw size={17} aria-hidden />
          ) : (
            <ArrowLeftRight size={18} aria-hidden />
          )}
          {published ? "Replay" : swapped ? "Swap back" : "Swap wings"}
        </Button>
        <Button
          variant="primary"
          disabled={published}
          onClick={() => publish(true)}
        >
          Publish lineup
        </Button>
      </div>
      <span className="sr" aria-live="polite">
        {published ? "Published" : "Draft"}. {swapped ? "Sam" : "Bo"} plays left
        wing with Kim and Moe.
      </span>
    </div>
  );
}
