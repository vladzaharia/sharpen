import { motion, type Pair, type Scene } from "../../training/motion";
import { asTheirs } from "../../training/scene";
import { goalieCounters } from "./reads";
import { type JerseyPrint, type Metric, topics } from "./topics";

// Who stands for their player in a counter's drill. Anyone not listed is ours:
// the outlets a goalie passes to stay teammates.
const theirs: Record<number, string[]> = {
  7: ["A", "B"],
  30: ["A"],
  47: ["A"],
  48: ["A", "B"],
  50: ["A"],
  59: ["A"],
  60: ["A"],
  65: ["A", "B"],
  67: ["A", "B"],
};

/** The scenes of a goalie's counter, each player on the side they stand for. */
export function counterScene(key: Metric): Pair | undefined {
  const drill = goalieCounters[key]?.drill;
  const pair = drill === undefined ? undefined : motion[`d${drill}`];
  if (drill === undefined || !pair) return;
  const ids = theirs[drill] ?? [];
  return {
    ...pair,
    show: asTheirs(pair.show, ids),
    avoid: asTheirs(pair.avoid, ids),
  };
}

/** Our sweater numbers by role, for the kit of a drawn scene. A review knows one
 * thing: the player on a clip of their own played the role it teaches. A scout
 * topic teaches about their team, so it names nobody. Every other role stays
 * without a number. */
export function sceneNumbers(
  key: Metric,
  scene: Scene,
  print?: JerseyPrint,
): Record<string, string> {
  const number = print?.number;
  if (
    topics[key].kind === "scout" ||
    !Object.hasOwn(scene.tracks, scene.focus) ||
    scene.focus === "p" ||
    number === undefined ||
    !Number.isInteger(number) ||
    number < 0 ||
    number > 99
  )
    return {};
  return { [scene.focus]: String(number) };
}
