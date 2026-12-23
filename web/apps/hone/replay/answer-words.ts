import { goalieCounters } from "../../../../src/team/coaching/reads";
import {
  counterScene,
  sceneNumbers,
} from "../../../../src/team/coaching/scenes";
import { isRisk, teaching, topics } from "../../../../src/team/coaching/topics";
import { motion, type Scene } from "../../../../src/training/motion";
import { fromNet } from "../../../../src/training/scene";
import { validScene } from "../lesson/geometry";
import type { Moment } from "./moments";
import { questions } from "./stops";

export type AnswerWords = {
  /** What went wrong, or what was done right. */
  film: string;
  /** What to look for on the film. */
  asks: string;
  /** Ours did it as it should be done. */
  good: boolean;
  /** Without one there is only the film. */
  play?: {
    title: string;
    action: string;
    steps: readonly string[];
    scene: Scene;
    numbers: Record<string, string>;
  };
};

/** The words on both sides of a moment. A goalie reads what another team does
 * from the net, and gets the answer of a goalie. */
export function answerWords(
  { key, matched, print }: Pick<Moment, "key" | "matched" | "print">,
  goalie: boolean,
): AnswerWords {
  const topic = topics[key];
  const theirs = topic.kind === "scout";
  if (theirs && !matched)
    return { film: "Another look", asks: questions[key][2], good: false };
  if (teaching(key, matched) === "Repeat")
    return { film: topic.right, asks: topic.observed, good: true };
  const counter = theirs && goalie ? goalieCounters[key] : undefined;
  const words = counter ?? topic;
  const drawn = counter ? counterScene(key)?.show : motion[topic.scheme]?.show;
  const valid = drawn && validScene(drawn) ? drawn : undefined;
  if (!valid)
    // Never an empty rink. What to do stands under the film.
    return { film: words.wrong, asks: words.action, good: false };
  const inNet = valid.focus === "G";
  const scene = (inNet && fromNet(valid)) || valid;
  return {
    // A puck that was held did not bounce off: it goes by the name of its play.
    film: matched && !theirs && !isRisk(key) ? topic.name : words.wrong,
    asks: questions[key][1],
    good: false,
    play: {
      title: words.right,
      action: words.action,
      steps: words.steps,
      scene,
      numbers: sceneNumbers(key, scene, print),
    },
  };
}
