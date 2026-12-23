import type { ReactElement } from "react";
import { Block, type BlockProps } from "../../../packages/ui/src";
import type { HomeProps } from "./hub";
import { drillBlock } from "./hub/drill";
import { gamesBlock, planBlock, sessionsBlock } from "./hub/rest";
import type { HoneJob } from "./jobs";
import type { choices } from "./training-choice";

export type Turning = {
  selection: ReturnType<typeof choices>;
  turn: number;
  onTurn(): void;
  library(): void;
  /** A pane beside the home holds the other drills. */
  beside: boolean;
};

/** Training: what every team has. */
export function basicBlock(
  id: HoneJob,
  props: HomeProps,
  { selection, turn, onTurn, library, beside }: Turning,
): ReactElement<BlockProps> | undefined {
  const block =
    id === "drill"
      ? drillBlock({ ...props, selection, library, beside }, turn, onTurn)
      : id === "plan"
        ? planBlock(props)
        : id === "sessions"
          ? sessionsBlock(props, selection)
          : id === "games"
            ? gamesBlock(props)
            : undefined;
  return block && <Block key={id} id={id} {...block} />;
}
