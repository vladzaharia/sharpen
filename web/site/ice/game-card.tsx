import { AnswerControl, JerseyDisc, useChangeMotion } from "@sharpen/ui";
import { Hash } from "lucide-react";
import {
  type CSSProperties,
  Fragment,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { CapacityTicks } from "../../brand/capacity-ticks";
import { Emoji, mark } from "./common";
import {
  answers,
  asReply,
  type Reply,
  result,
  roster,
  seats,
  team,
} from "./game";
import { Sweater } from "./sweater";

function figure() {
  const bench = document.querySelector<HTMLElement>('[data-scene="bench"]');
  if (!bench) throw new Error("Missing Ice Owls bench");
  return bench;
}
function subscribe(notify: () => void) {
  const board = figure();
  board.addEventListener("icechange", notify);
  return () => board.removeEventListener("icechange", notify);
}
const reply = (value: string) =>
  window.sharpenIce.reply(figure(), asReply(value));
const useAnswer = () =>
  useSyncExternalStore(
    subscribe,
    () => asReply(figure().dataset.answer),
    () => null,
  );
const count = () => Number(figure().dataset.arrivals ?? seats);
const capacity = 15;

export function TryReply() {
  const value = useAnswer();
  const arrived = useSyncExternalStore(subscribe, count, () => seats);
  const { skating, goalies, tally } = result(value, arrived);
  return (
    <div className="reply interactive" data-answered={value ?? undefined}>
      <div className="identity">
        <JerseyDisc key={value} number="27" size={32} variant="me" />
        <strong>Try Lu’s reply</strong>
        <span className="discord">
          Discord demo<span> · #ice-owls</span>
        </span>
      </div>
      <AnswerControl
        value={value}
        options={answers}
        onChange={reply}
        label="Try Lu’s reply"
      />
      <div className="headcount">
        <div>
          <CapacityTicks label="Skaters" filled={skating} capacity={capacity} />
        </div>
        <span className="goalie" data-filled={goalies === 1}>
          <b>{goalies}</b> {goalies === 1 ? "goalie" : "goalies"}
        </span>
      </div>
      <span className="sr" aria-live="polite">
        {value ? `Lu answered ${value}. ${tally}.` : ""}
      </span>
    </div>
  );
}

// One seat for each skater the captain can take. The goalie is counted
// separately. Use the same helmets and pads as the opening bench.
const benchSlots = Array.from({ length: capacity }, (_, i) => ({
  x: 32 + i * 64,
  player: team[i],
}));
function Bench({ joining }: { joining: boolean }) {
  return (
    <svg className="game-bench" viewBox="0 0 960 116" aria-hidden="true">
      <path fill="#1c2b36" d="M0 0H960V116H0Z" />
      <path fill="#324955" d="M0 38H960V46H0ZM0 88H960V106H0Z" />
      <path stroke="#8298a6" strokeWidth="2" d="M0 88H960" />
      {benchSlots.map(({ x, player }) => {
        const [number, order, rise, lean, , lid] = player ?? [];
        const seated = number && number !== 31;
        return (
          <g key={x} transform={`translate(${x} 125) scale(.83)`}>
            <path
              fill="#10181e"
              stroke="#546773"
              strokeWidth="2"
              d="M-30-20v-49q0-7 7-7h46q7 0 7 7v49Z"
            />
            {number === 27 && (
              // A fixed stop behind the moving pads. The shirt's baseline at
              // y=54 lands at y=-44 like every other number on the bench.
              <rect
                data-seat=""
                x="-44"
                y="-98"
                width="88"
                height="78"
                fill="none"
              />
            )}
            {seated && (
              <g
                className={
                  number === 27 && !joining ? "empty-seat" : "game-arrival"
                }
                data-lu={number === 27 || undefined}
                style={{ "--seat": order, "--lid": lid } as CSSProperties}
              >
                <g transform={`translate(0 ${rise}) rotate(${lean})`}>
                  <use href="#bench-pad" />
                  {number !== 27 && (
                    <text textAnchor="middle" fill="currentColor" y="-44">
                      {number}
                    </text>
                  )}
                  <use href="#bench-helmet" />
                </g>
              </g>
            )}
          </g>
        );
      })}
      <path fill="#10181e" d="M0 102H960V116H0Z" />
      <path d="M0 105H960" stroke="#8298a6" strokeWidth="3" />
    </svg>
  );
}

// Keep one shirt mounted so a quick change can turn it around in flight.
// Its number stays on the pads when Lu reaches the bench.
function ReplyMarker({ answer }: { answer: Reply }) {
  const origin = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const home = origin.current;
    const area = home?.closest(".message");
    if (!home || !area) return;
    const stop =
      answer === "In"
        ? area.querySelector("[data-seat]")
        : answer === "Maybe"
          ? area.querySelector(".teamsheet .reply-stop")
          : home;
    if (!stop) return;
    const place = () => {
      const a = home.getBoundingClientRect();
      const b = stop.getBoundingClientRect();
      if (!a.width || !b.width) return;
      // Round the end of the row clear of the other skaters' numbers.
      const lift = answer === "In" ? b.height * 0.92 : 0;
      home.style.setProperty("--seat-lift", `${-lift}px`);
      home.style.setProperty(
        "--seat-x",
        `${b.left - a.left + (b.width - a.width) / 2}px`,
      );
      home.style.setProperty(
        "--seat-y",
        `${b.top - a.top + (b.height - a.height) / 2 + lift}px`,
      );
      home.style.setProperty("--seat-size", String(b.width / a.width));
    };
    place();
    // Keep Lu seated across a resize without replaying the journey.
    let width = area.clientWidth;
    let height = area.clientHeight;
    const size = new ResizeObserver(() => {
      if (width === area.clientWidth && height === area.clientHeight) return;
      width = area.clientWidth;
      height = area.clientHeight;
      place();
      for (const move of home.getAnimations({ subtree: true })) move.finish();
    });
    size.observe(area);
    return () => size.disconnect();
  }, [answer]);
  return (
    <i className="reply-stop" ref={origin} aria-hidden="true">
      <i data-shift="27">
        <Sweater number="27" />
      </i>
    </i>
  );
}

export function Card() {
  const value = useAnswer();
  const { joining, skating, status, tally } = result(value);
  const inRef = useChangeMotion<HTMLSpanElement>(skating, "count");
  const maybes = value === "Maybe" ? ["Pip", "Lu"] : ["Pip"];
  const names = [
    ["pos_g", "Goalie", roster.goalie],
    ["pos_c", "Centers", joining ? [...roster.centers, "Lu"] : roster.centers],
    ["pos_w", "Wings", roster.wings],
    ["pos_d", "Defense", roster.defense],
    ["answer_maybe", `Maybe ${maybes.length}`, maybes],
  ] as const;
  return (
    <article className="channel" data-answered={value ?? undefined}>
      <div className="channel-heading">
        <Hash size={20} aria-hidden />
        ice-owls <small>Discord demo</small>
      </div>
      <div className="message">
        <div className="sender">
          <img loading="lazy" src={mark()} width="26" height="26" alt="" />
          <strong>Sharpen</strong>
          <time dateTime="2026-12-10T21:30:00-08:00">Dec 10 · 9:30 PM</time>
        </div>
        <div className="message-body">
          <h3 className="display">Ice Owls vs Northshore</h3>
          <p>Thursday, Dec 17 · 9:30 PM PT</p>
          <p>Kirkland, Rink 2 · Locker room 3</p>
          <p>
            <Emoji id="jersey_dark" /> Dark jerseys
          </p>
          <div className="message-line">
            <Emoji id="answer_in" />
            <b>
              Skaters <span ref={inRef}>{skating}</span> of {capacity} ·{" "}
              <span>1 goalie</span>
            </b>
          </div>
          <Bench joining={joining} />
          <div className="teamsheet">
            {names.map(([id, label, players]) => (
              <div key={id}>
                <span>
                  <Emoji id={id} />
                  {label}
                </span>
                <span className="players">
                  {players.map((name, i) => (
                    <Fragment key={name}>
                      {i > 0 && ", "}
                      {name === "Lu" ? <strong data-lu>{name}</strong> : name}
                    </Fragment>
                  ))}
                </span>
                {id === "answer_maybe" && (
                  <i className="reply-stop" aria-hidden="true" />
                )}
              </div>
            ))}
          </div>
          <div className="message-line duty">
            <Emoji id="duty_pucks" />
            Pucks · Jo
          </div>
          <div className="tally">
            <span data-lu={value === "Out" || undefined}>
              <Emoji id="answer_out" />
              Out {value === "Out" ? 4 : 3}
            </span>
            <span>
              <Emoji id="answer_none" />
              No reply {value ? 3 : 4}
            </span>
          </div>
        </div>
        <div className="interactive">
          <div className="reply-heading">
            <strong>Lu’s reply</strong>
            <span aria-live="polite">
              {value && (
                <>
                  {status}.<span className="sr"> {tally}.</span>
                </>
              )}
            </span>
            <ReplyMarker answer={value} />
          </div>
          <AnswerControl
            label="Lu’s game card reply"
            options={answers}
            value={value}
            onChange={reply}
          />
        </div>
      </div>
    </article>
  );
}
