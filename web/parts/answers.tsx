import type { ReactNode } from "react";
import { goalieCounters } from "../../src/team/coaching/reads";
import { type Metric, topics } from "../../src/team/coaching/topics";
import { FilmStyles } from "../apps/hone/film/styles";
import { answerPaint } from "../apps/hone/replay/answer";
import href from "../apps/hone/replay/answer.css?url";
import { stepTimes } from "../apps/hone/replay/answer-ice";
import { AnswerRink } from "../apps/hone/replay/answer-rink";
import { answerWords } from "../apps/hone/replay/answer-words";
import type { States } from "./main";
import "./answer.css";

/** The three pictures of one play, large enough to be judged. */
function Drawn({ topic, goalie }: { topic: Metric; goalie: boolean }) {
  const theirs = topics[topic].kind === "scout";
  const { film, play } = answerWords(
    { key: topic, matched: theirs, print: { number: 14 } },
    goalie,
  );
  if (!play) return <p>{topic}: nothing drawn</p>;
  return (
    <article
      className="parts-answer__drawn"
      data-topic={topic}
      {...answerPaint("do")}
    >
      <h3>
        {topic}: {film} / {play.title}
      </h3>
      {stepTimes(play.scene).map((at, i) => (
        <figure key={at}>
          <div>
            <AnswerRink play={play} at={at} />
          </div>
          <figcaption>
            {i + 1} {play.steps[i]}
          </figcaption>
        </figure>
      ))}
    </article>
  );
}
const Sheet = ({ children }: { children: ReactNode }) => (
  <div className="parts-answer__sheet">
    <FilmStyles href={href} />
    {children}
  </div>
);

export const states: States = {
  Topics: () => (
    <Sheet>
      {(Object.keys(topics) as Metric[]).map((topic) => (
        <Drawn key={topic} topic={topic} goalie={false} />
      ))}
    </Sheet>
  ),
  "In net": () => (
    <Sheet>
      {(Object.keys(goalieCounters) as Metric[]).map((topic) => (
        <Drawn key={topic} topic={topic} goalie />
      ))}
    </Sheet>
  ),
};
