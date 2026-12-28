import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useState,
} from "react";
import {
  Block,
  type BlockProps,
  Button,
  Poster,
  Stack,
} from "../../../../packages/ui/src";
import { arrange, openOf } from "../../../../packages/ui/src/stack-state";
import { StageContext, useTop } from "../../../shell/stage";
import { Failure } from "../../../ui";
import { plusPaint } from "../film";

/** What stands under the desk where there is no room at its side. */
export const Under = createContext<BlockProps | undefined>(undefined);

/** Opens what stands under the desk. */
const Below = createContext<(() => void) | undefined>(undefined);

/** The desk: one job open, the rest one line each. */
export function DeskStack({
  blocks,
  open: wish,
  onOpen,
  alone,
}: {
  blocks: BlockProps[];
  open: string;
  /** `null` is a press on the open one's own line. */
  onOpen: (id: string | null) => void;
  /** One job and no other: the stack itself opens what lies under the desk. */
  alone?: boolean;
}) {
  const under = useContext(Under);
  const all = under ? [...blocks, under] : blocks;
  const [below, lay] = useState(false);
  const down = !!alone && below && !!under;
  const open = openOf(all, down ? under.id : wish);
  const press = (id: string | null) => {
    if (!alone) return onOpen(id);
    if (under && id === under.id) return lay(true);
    lay(false);
    if (!down) onOpen(id);
  };
  const first = arrange(all, open)[0];
  const lies = first?.id === open ? first : undefined;
  useTop(lies ? lies.paint : "black", lies ? lies.quiet : false);
  // The desk is also drawn where there is no shell.
  const setLit = useContext(StageContext)?.setLit;
  const quiet = all.find(({ id }) => id === open && !!id)?.quiet;
  useLayoutEffect(() => {
    setLit?.(quiet ? { paint: "black", quiet: true } : null);
    return () => setLit?.(null);
  }, [quiet, setLit]);
  return (
    <Below value={under && (() => press(under.id))}>
      <Stack label="Game film" open={open} onOpen={press} shuts>
        {all.map((block) => (
          <Block key={block.id} {...block} />
        ))}
      </Stack>
    </Below>
  );
}

/** From the strip down a job is one field in Hone's teal, with black on it. */
export const Field = ({ children }: { children: ReactNode }) => (
  <div className="hv-field" data-paint={plusPaint}>
    {children}
  </div>
);

/** The one large word of a job, and its one main button under it. */
export function Say({
  lines,
  of,
  aside,
}: {
  lines: string[];
  /** What the one number is a part of, small on its foot. */
  of?: string;
  aside?: ReactNode;
}) {
  return (
    <div className="hv-say">
      {of ? (
        <p className="hv-total">
          <b key={lines[0]}>{lines[0]}</b> <span>{of}</span>
        </p>
      ) : (
        <Poster as="p" lines={lines} cap={0.13} aside={aside} />
      )}
    </div>
  );
}

/** Something that went wrong, on the foot of the table, with the one way on. */
export function Trouble({
  error,
  action,
}: {
  error: Error | string;
  action?: ReactNode;
}) {
  const below = useContext(Below);
  const said = typeof error === "string" ? error : error.message;
  // Beside the desk the history is in sight already.
  const history = below && /analysis history/i.test(said) && (
    <Button onClick={below}>Analysis history</Button>
  );
  return (
    <div className="hv-trouble">
      <Failure error={error} action={history || action} />
    </div>
  );
}
