import type { ReactElement } from "react";
import { Block, type BlockProps } from "../../../packages/ui/src";
import type { Playhead } from "./film";
import type { HomeProps } from "./hub";
import { type Clips, clipsBlock, type Shown } from "./hub/clips";
import { prepBlock, scrimmageBlock, workBlock } from "./hub/rest";
import type { HoneJob } from "./jobs";
import { stepBlock } from "./learn/step";

/** What only a team with Hone+ has. */
export function plusBlock(
  id: HoneJob,
  props: HomeProps,
  film: Clips | undefined,
  head: Playhead,
  shown: Shown,
  show: (next: Shown) => void,
  pick: () => void,
): ReactElement<BlockProps> | undefined {
  const block =
    id === "clips"
      ? film && clipsBlock(props, film, head, shown, show)
      : id === "step"
        ? stepBlock(props, pick)
        : id === "prep"
          ? prepBlock(props)
          : id === "scrimmages"
            ? scrimmageBlock(props)
            : id === "work"
              ? workBlock(props)
              : undefined;
  return block && <Block key={id} id={id} {...block} />;
}
