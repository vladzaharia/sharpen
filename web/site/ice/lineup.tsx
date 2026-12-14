import {
  Button,
  ComponentProvider,
  Field,
  Form,
  Modal,
  useChangeMotion,
} from "@sharpen/ui";
import { ArrowLeftRight, Hash, RotateCcw } from "lucide-react";
import { type CSSProperties, type FormEvent, useState } from "react";
import {
  NO_FIRST_CHOICE,
  POSITION_NAMES,
  RANK_TWICE,
  RANK_WORDS,
} from "../../../src/copy";
import type { Ranking } from "../../../src/team/positions";
import { rinkPositionName } from "../../brand/rink";
import { Emoji } from "./common";
import { Sweater, useShifts } from "./sweater";

const skaters = ["C", "W", "D"] as const;

const stations = [
  ["C", 255, 101],
  ["W", 89, 118],
  ["W", 421, 118],
  ["D", 180, 157],
  ["D", 330, 157],
  ["G", 255, 262],
] as const;

function FirstChoice({ position }: { position: keyof Ranking | "G" }) {
  const spot = stations.find(([role]) => role === position);
  if (!spot) return null;
  const [, x, y] = spot;
  const goalie = position === "G";
  return (
    <svg className="ice-pick" viewBox="0 0 510 352" aria-hidden="true">
      <use href="#line-board" />
      {stations.map(([role, cx, cy]) => (
        <g
          key={`${cx}-${role}`}
          transform={`translate(${cx} ${cy})`}
          className="station"
          data-active={role === position || undefined}
        >
          <circle r="23" />
          <text textAnchor="middle" y="10">
            {role}
          </text>
        </g>
      ))}
      <g
        key={position}
        transform={`translate(${x} ${y})`}
        style={
          {
            "--ahead": `${86 - x}px`,
            "--back": `${236 - y}px`,
          } as CSSProperties
        }
      >
        <g className={goalie ? "lu-crease" : "lu-skate"}>
          {goalie ? (
            <>
              <use href="#lu-keeper" />
              <g transform="translate(-25 0)">
                <use className="lu-post" href="#lu-pad" />
              </g>
              <g transform="translate(25 0) scale(-1 1)">
                <use className="lu-slide" href="#lu-pad" />
              </g>
              <use href="#lu-block" />
              <use href="#lu-catcher" />
            </>
          ) : (
            <>
              <g transform="translate(-13 0) rotate(13)">
                <use href="#lu-leg" className="lu-push" />
              </g>
              <g transform="translate(13 0) scale(-1 1) rotate(15)">
                <use href="#lu-leg" className="lu-drive" />
              </g>
              <g className="lu-turn">
                <use href="#lu-hands" />
                <use href="#lu-core" />
              </g>
            </>
          )}
        </g>
      </g>
    </svg>
  );
}

export function Positions() {
  const [ranks, save] = useState<Ranking>({ C: 1, W: 3, D: 2 });
  const [draft, edit] = useState<Ranking | null>(null);
  const [choice, choose] = useState<"skater" | "goalie">();
  const goalie = choice === "goalie";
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
    choose("skater");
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
    <div className="positions-demo" id="skater" data-choice={choice}>
      <div className="demo-name">
        <Sweater number="27" />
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
        <FirstChoice position={ordered[0]?.position ?? "C"} />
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
          onClick={() => choose("goalie")}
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
  // Leave both markers absent on arrival. Keep a marker on replay so
  // the draft stays in place even when published without a swap.
  const [swapped, swap] = useState<boolean>();
  const [published, publish] = useState<boolean>();
  const board = useShifts<HTMLDivElement>();
  const stage = published ? "Published" : "Draft";
  const status = useChangeMotion<HTMLSpanElement>(stage, "receipt");
  const slots = [
    ["LW", swapped ? "Sam" : "Bo", swapped ? "7" : "12"],
    ["C", "Kim", "19"],
    ["RW", "Moe", "88"],
    ["LD", "Nik", "4"],
    ["RD", "Ola", "2"],
    ["G", "Dee", "31"],
  ] as const;
  const spare = swapped ? "Bo" : "Sam";
  const other = swapped ? "12" : "7";
  return (
    <div
      ref={board}
      className="line-demo"
      data-swapped={swapped}
      data-published={published}
    >
      <div className="line-title">
        <img
          width="28"
          height="28"
          src="/app-icons/gameday/hone-mono.svg"
          loading="lazy"
          alt=""
        />{" "}
        <strong className="display">Hone</strong>
        <span ref={status}>Line 1 · {stage}</span>
      </div>
      <div className="formation">
        <svg
          viewBox="0 0 510 352"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <use href="#line-board" />
        </svg>
        <ul>
          {slots.map(([position, name, number]) => (
            <li data-place={position} key={position}>
              <div
                key={number}
                className="line-player"
                data-shift={position === "LW" ? number : undefined}
              >
                <Sweater number={number} />
                <span className="rink-name">{name}</span>
                <span className="sr">
                  , number {number}, {rinkPositionName(position)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </div>
      <div className="line-result">
        <div className="spare">
          <div>
            <div key={other} className="line-player" data-shift={other}>
              <Sweater number={other} />
              <strong>{spare}</strong>
              <span className="sr">, number {other}</span>
            </div>
          </div>
          <span>Line 2 · Left wing</span>
        </div>
        <div className="line-post">
          <span>
            <Hash size={18} aria-hidden />
            ice-owls
          </span>
          <strong>
            {slots
              .slice(0, 3)
              .map(([, name]) => name)
              .join(" · ")}
          </strong>
        </div>
      </div>
      <div className="line-actions interactive">
        <Button
          onClick={() => {
            if (published) {
              publish(false);
              if (swapped) swap(false);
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
        {stage}. {swapped ? "Sam" : "Bo"} plays left wing with Kim and Moe.
      </span>
    </div>
  );
}
