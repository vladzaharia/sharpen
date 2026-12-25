import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
} from "react";
import {
  Block,
  type BlockProps,
  Poster,
  Stack,
} from "../../../../packages/ui/src";
import { arrange, openOf } from "../../../../packages/ui/src/stack-state";
import { useStage, useTop } from "../../../shell/stage";

/** What stands under the desk where there is no room at its side. */
export const Under = createContext<BlockProps | undefined>(undefined);

/** The desk: one job open, the rest one line each. */
export function DeskStack({
  blocks,
  open: wish,
  onOpen,
}: {
  blocks: BlockProps[];
  open: string;
  /** `null` is a press on the open one's own line. */
  onOpen: (id: string | null) => void;
}) {
  const under = useContext(Under);
  const all = under ? [...blocks, under] : blocks;
  const open = openOf(all, wish);
  const first = arrange(all, open)[0];
  const lies = first?.id === open ? first : undefined;
  useTop(lies ? lies.paint : "black", lies ? lies.quiet : false);
  const { setLit } = useStage();
  const quiet = all.find(({ id }) => id === open && !!id)?.quiet;
  useLayoutEffect(() => {
    setLit(quiet ? { paint: "black", quiet: true } : null);
    return () => setLit(null);
  }, [quiet, setLit]);
  return (
    <Stack label="Game film" open={open} onOpen={onOpen} shuts>
      {all.map((block) => (
        <Block key={block.id} {...block} />
      ))}
    </Stack>
  );
}

/** The one large word of a job, and its one main button under it. */
export function Say({ lines, aside }: { lines: string[]; aside?: ReactNode }) {
  return (
    <div className="hv-say">
      <Poster as="p" lines={lines} cap={0.17} aside={aside} />
    </div>
  );
}

/** Something that went wrong, across the block, with the one way on. */
export function Trouble({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="hv-trouble">
      <p role="alert">{children}</p>
      {action}
    </div>
  );
}
