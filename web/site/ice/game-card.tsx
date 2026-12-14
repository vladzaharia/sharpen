import { AnswerControl, JerseyDisc, useChangeMotion } from "@sharpen/ui";
import { Hash } from "lucide-react";
import { Fragment, useSyncExternalStore } from "react";
import { CapacityTicks } from "../../brand/capacity-ticks";
import { Emoji, mark } from "./common";
import { answers, asReply, result, roster, seats } from "./game";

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
          <CapacityTicks label="Skaters" filled={skating} capacity={15} />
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
              Skaters <span ref={inRef}>{skating}</span> of 15 ·{" "}
              <span>1 goalie</span>
            </b>
          </div>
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
