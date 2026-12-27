import type { Scene } from "../../../../src/training/motion";
import { scriptFor } from "../../../ice/lesson/plays";
import type { Lesson } from "../../../ice/lesson/scene";
import { playOf } from "./answer-ice";
import type { Clubs } from "./answer-paint";

/** Keep the answer's exact curves. Only numbers assigned by this review
 * identify roles. A generic teaching example has no personal subject. */
export function answerScene(
  scene: Scene,
  assigned?: Record<string, string>,
  clubs?: Clubs,
): Lesson | undefined {
  if (!scriptFor(scene)) return;
  return {
    scene,
    kit: { assigned: assigned ?? {} },
    clubs,
    way: playOf(scene).way,
  };
}
