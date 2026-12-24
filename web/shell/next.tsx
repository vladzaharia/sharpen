import { useLocation, useRouter } from "@tanstack/react-router";
import {
  type ReactElement,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type BlockProps,
  type Leaving,
  Poster,
  Stack,
} from "../../packages/ui/src";
import { paintProps } from "../../packages/ui/src/paint";
import { arrange, nextOf, openOf } from "../../packages/ui/src/stack-state";
import { type Job, nextJobs } from "../../src/shell/jobs";
import { Pending } from "../ui";
import { useRemembered } from "./memory";
import { useArrival } from "./place";
import { useStage, useTop } from "./stage";

/** A job says by its `kind` which block draws it. */
export type KindOfJob = Job & { kind: string };
export type Turn = {
  /** Puts the job behind the others. Missing where it cannot be put off. */
  later?: () => void;
};
type Render<J extends KindOfJob> = {
  /** Answers a `Block`, whose id is the job's. What needs state is a component in it. */
  [Kind in J["kind"]]: (
    job: Extract<J, { kind: Kind }>,
    turn: Turn,
  ) => ReactElement<BlockProps>;
};

const NOTHING: Record<string, number> = {};
/** Longer than this a timer of a browser runs off at once. */
const LONGEST = 2 ** 31 - 1;

/** What the person has to do now: one job open, the others waiting under it. */
export function Next<J extends KindOfJob>({
  jobs,
  render,
  leaving = "done",
  rest,
  beside,
  under,
}: {
  /** Undefined until they are known. */
  jobs: J[] | undefined;
  render: Render<J>;
  /** `withdrawn` when somebody else took the open job away. */
  leaving?: Leaving;
  /** On the clean sheet: what to do with the evening. */
  rest?: ReactNode;
  /** Drawn with the job that stands open, for what may only be said of a job on the screen. */
  beside?: (job: J | undefined) => ReactNode;
  /** Strips under the jobs, for what may only be said under the job that stands open. */
  under?: (job: J | undefined) => ReactNode;
}) {
  const heading = useArrival("next", "Next");
  const { setLit } = useStage();
  const [put, setPut] = useRemembered("next.put", NOTHING);
  const [wish, setWish] = useRemembered<string | null | undefined>(
    "next.open",
    undefined,
  );
  const [now, setNow] = useState(() => Date.now());
  const waiting = useMemo(
    () => (jobs ? (nextJobs(jobs, put, now) as J[]) : []),
    [jobs, put, now],
  );
  useAsked(jobs, setWish);

  const ends = Math.min(
    ...waiting.map(({ until }) => until ?? Number.POSITIVE_INFINITY),
  );
  useEffect(() => {
    if (ends === Number.POSITIVE_INFINITY) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(Math.max(ends - Date.now(), 0) + 1, LONGEST),
    );
    return () => clearTimeout(timer);
  }, [ends]);

  const open = openOf(
    waiting,
    wish === undefined ? (waiting[0]?.id ?? null) : wish,
  );
  // The job that came up by itself is the one that was left open.
  useLayoutEffect(() => {
    if (jobs && wish && wish !== open) setWish(open ?? undefined);
  }, [jobs, wish, open, setWish]);

  const timeUp = useTimeUp(open, waiting, jobs);
  const blocks = waiting.map((job) => {
    const draw = render[job.kind as J["kind"]] as (
      job: J,
      turn: Turn,
    ) => ReactElement<BlockProps>;
    const others = waiting.filter(({ id }) => id !== job.id);
    return draw(job, {
      later:
        job.pinned || !others.some(({ pinned }) => !pinned)
          ? undefined
          : () => {
              setPut((before) => ({ ...before, [job.id]: Date.now() }));
              setWish(nextOf(others));
            },
    });
  });
  const seen = arrange(waiting, open);
  const fieldOf = (id: string | null | undefined) =>
    blocks[waiting.findIndex((job) => job.id === id)]?.props;
  const top = fieldOf(seen[0]?.id);
  // A line that waits is dark, whatever its paint.
  const lies = top && (open === null || top.id === open);
  useTop(
    !jobs ? null : !waiting.length ? "snow" : lies ? top.paint : "black",
    lies ? top.quiet : false,
  );
  const shown = fieldOf(open);
  const lit =
    shown && (shown.paint === "trouble" || shown.quiet)
      ? JSON.stringify({ paint: shown.paint, quiet: shown.quiet })
      : null;
  useLayoutEffect(() => {
    setLit(lit && JSON.parse(lit));
    return () => setLit(null);
  }, [lit, setLit]);

  const standing = waiting.find(({ id }) => id === open);
  const below = under?.(standing);

  return (
    <>
      {beside?.(standing)}
      <h1 className="sr-only" tabIndex={-1} ref={heading}>
        Next
      </h1>
      {!jobs ? (
        <div className="shell-next shell-next--early">
          <Pending page />
        </div>
      ) : waiting.length ? (
        <div className="shell-next__jobs">
          <Stack
            label="Next"
            open={open}
            onOpen={setWish}
            leaving={timeUp ? "withdrawn" : leaving}
          >
            {blocks}
          </Stack>
          {below && <div className="shell-next__under">{below}</div>}
        </div>
      ) : (
        <section
          {...paintProps("snow")}
          className="shell-next shell-next--clean"
          data-dress=""
          aria-label="Next"
        >
          <Poster lines={["Clean", "sheet"]} />
          {rest && <div className="shell-next__rest">{rest}</div>}
        </section>
      )}
    </>
  );
}

/** Whether the job that was open left because its time was up. */
function useTimeUp(open: string | null, waiting: Job[], jobs?: Job[]) {
  const before = useRef(open);
  const last = before.current;
  useLayoutEffect(() => {
    before.current = open;
  });
  return (
    last !== null &&
    !waiting.some(({ id }) => id === last) &&
    !!jobs?.some(({ id }) => id === last)
  );
}

const front = (path: string) => path.replace(/\/+$/, "");

/** `?open=<job>` in a message or a link opens that job, once, and leaves the address. A link
 * may be pressed while Next stands. */
function useAsked(jobs: Job[] | undefined, open: (id: string) => void) {
  const { history } = useRouter();
  const known = !!jobs;
  const asks = useLocation({ select: ({ searchStr }) => searchStr });
  const [own] = useState(() => front(history.location.pathname));
  // biome-ignore lint/correctness/useExhaustiveDependencies: read when an address asks, not when a job changes
  useLayoutEffect(() => {
    if (!known) return;
    const { pathname, search, hash, state } = history.location;
    // What another page asks for is not for Next.
    if (front(pathname) !== own) return;
    const query = new URLSearchParams(search);
    const asked = query.get("open");
    if (asked === null) return;
    query.delete("open");
    if (jobs?.some(({ id }) => id === asked)) open(asked);
    const left = query.toString();
    const {
      key: _,
      __TSR_key: __,
      __TSR_index: ___,
      layers: ____,
      ...kept
    } = state;
    history.replace(`${pathname}${left && `?${left}`}${hash}`, kept);
  }, [known, asks]);
}
