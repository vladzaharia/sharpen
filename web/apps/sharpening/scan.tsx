import {
  Camera,
  Check,
  CircleAlert,
  CircleHelp,
  CloudOff,
  Hash,
  Image,
  LogIn,
  type LucideIcon,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  TriangleAlert,
  Undo2,
  X,
  Zap,
} from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useState,
} from "react";
import { Action, Button, Plate, Poster } from "../../../packages/ui/src";
import { WALK_IN } from "../../../src/copy";
import type { EventRoster, LabelDetails } from "../../client";
import { SignIn } from "../../workspace";
import { useBenchState } from "./bench/context";
import { Glove } from "./bench/pair";
import { betweenLabels } from "./jobs";
import type { FaultKind } from "./scan-code";

export type CamView =
  | { kind: "off" | "idle" | "looking" }
  | { kind: "fault"; fault: FaultKind; said?: string }
  | { kind: "foreign"; code: string; guild: string; name: string }
  | { kind: "unassigned"; label: LabelDetails }
  | {
      kind: "held";
      player: string;
      name: string;
      sharpened: boolean;
      /** The hollow and the passes, to catch a wrong one while Undo is there. */
      cut?: string;
      undo?: () => void;
    };
export type ScanActs = {
  light: () => void;
  again: () => void;
  cancel: () => void;
  code: () => void;
  photo: () => void;
  find: () => void;
  assign: () => void;
  stop: () => void;
  open: (code: string, guild: string) => void;
};

type Way = "again" | "next" | "code" | "photo" | "find" | "signin";
type Screen = {
  sign: LucideIcon;
  lines: string[];
  line?: ReactNode;
  ways: Way[];
};
const WORDS: Record<Exclude<Way, "signin">, string> = {
  again: "Try again",
  next: "Scan next",
  code: "Enter code",
  photo: "Photo",
  find: "Find",
};
export const FAULTS: Record<FaultKind, Screen> = {
  blocked: {
    sign: Camera,
    lines: ["Camera blocked"],
    line: "Allow camera access in the browser.",
    ways: ["again", "code"],
  },
  nocamera: { sign: Camera, lines: ["No camera"], ways: ["code", "photo"] },
  discord: { sign: Camera, lines: ["No camera here"], ways: [] },
  unknown: {
    sign: CircleHelp,
    lines: ["Unknown label"],
    ways: ["again", "code"],
  },
  unavailable: {
    sign: CircleAlert,
    lines: ["Label unavailable"],
    ways: ["again", "code"],
  },
  lookup: {
    sign: TriangleAlert,
    lines: ["Couldn’t load", "this label"],
    ways: ["again"],
  },
  notsharpen: {
    sign: QrCode,
    lines: ["Not a Sharpen label"],
    line: "Use a Sharpen label.",
    ways: ["again"],
  },
  toobig: {
    sign: Image,
    lines: ["Image too large"],
    line: "Choose an image under 12 MB.",
    ways: ["photo", "again"],
  },
  noqr: {
    sign: Image,
    lines: ["No label found"],
    ways: ["photo", "again"],
  },
  revoked: {
    sign: CircleAlert,
    lines: ["Label revoked"],
    ways: ["next", "find"],
  },
  otherclub: {
    sign: CircleAlert,
    lines: ["Another club’s label"],
    ways: ["next", "find"],
  },
  signin: { sign: LogIn, lines: ["Sign in again"], ways: ["signin"] },
};

/** What is said about a label that was read: the picture of it stays. */
const READ: FaultKind[] = [
  "unknown",
  "unavailable",
  "lookup",
  "notsharpen",
  "revoked",
  "otherclub",
];

/** The picture of the camera between the two cuts, with the mark a label is held in. */
export function CamPicture({
  look,
  ready,
  quiet,
  sign: Sign,
  video,
  children,
}: {
  look: "aim" | "wait" | "looking" | "wrong" | "held";
  ready?: boolean;
  /** Held, and nothing was sharpened. */
  quiet?: boolean;
  /** Stands in the middle where there is no picture. */
  sign?: LucideIcon;
  video?: RefObject<HTMLVideoElement | null>;
  children?: ReactNode;
}) {
  return (
    <div
      className="grind-scan__cam"
      data-night
      data-look={look}
      data-ready={ready || undefined}
      data-quiet={quiet || undefined}
    >
      {video && <video ref={video} playsInline muted autoPlay aria-hidden />}
      <span className="grind-scan__aim" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        {look === "aim" && <span className="grind-scan__line" />}
      </span>
      {Sign && (
        <span className="grind-scan__sign" aria-hidden="true">
          <Sign />
        </span>
      )}
      {children}
    </div>
  );
}

/** A fact in large words, and what can be done about it. */
export function Said({
  lines,
  line,
  children,
}: {
  lines: string[];
  line?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grind-scan__said">
      <div role="status">
        <Poster as="p" lines={lines} cap={0.17} />
        {line && <p>{line}</p>}
      </div>
      <div className="grind-scan__ways">{children}</div>
    </div>
  );
}

/** The body of the scanner's block on the bench. */
export function ScanBody({
  view,
  video,
  ready,
  lit,
  signal,
  roster,
  acts,
  onStand,
}: {
  view: CamView;
  video: RefObject<HTMLVideoElement | null>;
  /** The camera shows a picture. */
  ready: boolean;
  /** The camera's light, absent where there is none to switch. */
  lit?: boolean;
  signal: boolean;
  roster?: EventRoster;
  acts: ScanActs;
  /** The camera opens with this block and stops with it. */
  onStand: (here: boolean) => void;
}) {
  useLayoutEffect(() => {
    onStand(true);
    return () => onStand(false);
  }, [onStand]);
  const bench = useBenchState();
  const lost = !signal && view.kind !== "held";
  const fault = view.kind === "fault" ? FAULTS[view.fault] : undefined;
  const offered: string[] = fault?.ways ?? [];
  const noLabel = signal ? undefined : "Labels need a signal";
  const noFind = signal ? undefined : "Finding a player needs a signal";

  const look = lost
    ? "wrong"
    : view.kind === "held"
      ? "held"
      : view.kind === "looking"
        ? "looking"
        : view.kind === "idle"
          ? ready
            ? "aim"
            : "wait"
          : "wrong";
  const seen =
    ready &&
    !lost &&
    (view.kind === "foreign" ||
      view.kind === "unassigned" ||
      (view.kind === "fault" && READ.includes(view.fault)));
  const sign = seen
    ? undefined
    : lost
      ? CloudOff
      : view.kind === "held"
        ? view.sharpened
          ? Check
          : X
        : view.kind === "looking"
          ? ready
            ? undefined
            : RefreshCw
          : fault
            ? fault.sign
            : view.kind === "foreign"
              ? CircleAlert
              : view.kind === "unassigned"
                ? QrCode
                : undefined;
  return (
    <div className="grind-scan" data-view={lost ? "lost" : view.kind}>
      <CamPicture
        look={look}
        quiet={view.kind === "held" && !view.sharpened}
        ready={ready && (seen || look !== "wrong")}
        sign={sign}
        video={video}
      >
        {look === "wait" && (
          <span className="grind-scan__wait" role="status">
            Starting camera…
          </span>
        )}
      </CamPicture>
      <div className="grind-scan__words">
        {lost ? (
          <Said lines={["Scanning waits"]} line="Labels need a signal.">
            <Button variant="primary" size="big" onClick={bench.add}>
              {WALK_IN}
            </Button>
          </Said>
        ) : view.kind === "looking" ? (
          <Said lines={["Looking up label"]}>
            <Button variant="primary" size="big" onClick={acts.cancel}>
              Cancel
            </Button>
          </Said>
        ) : view.kind === "held" ? (
          <Held view={view} roster={roster} onNext={acts.again} />
        ) : view.kind === "foreign" ? (
          <Said lines={[view.name]} line="This label uses a different server.">
            <Button
              variant="primary"
              size="big"
              onClick={() => acts.open(view.code, view.guild)}
            >
              Open result
            </Button>
            <Button size="big" onClick={acts.again}>
              Scan next
            </Button>
          </Said>
        ) : view.kind === "unassigned" ? (
          <Said
            key="unassigned"
            lines={["Unassigned label"]}
            line={
              <code>
                {view.label.label.code.slice(0, 6)}
                <wbr />
                {view.label.label.code.slice(6)}
              </code>
            }
          >
            <Button variant="primary" size="big" onClick={acts.assign}>
              Assign label
            </Button>
            <Button size="big" onClick={acts.again}>
              Scan next
            </Button>
          </Said>
        ) : (
          fault && (
            <Said
              lines={fault.lines}
              line={
                view.kind === "fault" && view.fault === "lookup"
                  ? view.said
                  : fault.line
              }
            >
              {fault.ways.map((way, index) =>
                way === "signin" ? (
                  <SignIn key={way} />
                ) : (
                  <Button
                    key={way}
                    variant={index ? "secondary" : "primary"}
                    size="big"
                    onClick={acts[way === "next" ? "again" : way]}
                  >
                    {WORDS[way]}
                  </Button>
                ),
              )}
            </Said>
          )
        )}
        <Glove>
          {lit !== undefined && ready && !fault && (
            <Action
              sign={<Zap aria-hidden />}
              aria-pressed={lit}
              onClick={acts.light}
            >
              Light
            </Action>
          )}
          {!offered.includes("code") && (
            <Action
              sign={<Hash aria-hidden />}
              blocked={noLabel}
              onClick={acts.code}
            >
              Code
            </Action>
          )}
          {!offered.includes("photo") && (
            <Action
              sign={<Image aria-hidden />}
              blocked={noLabel}
              onClick={acts.photo}
            >
              Photo
            </Action>
          )}
          {!offered.includes("find") && (
            <Action
              sign={<Search aria-hidden />}
              blocked={noFind}
              onClick={acts.find}
            >
              Find
            </Action>
          )}
          <Action sign={<X aria-hidden />} onClick={acts.stop}>
            Stop
          </Action>
        </Glove>
      </div>
    </div>
  );
}

/** Between two labels: whose pair is done, how far the session is, and who is next. */
function Held({
  view,
  roster,
  onNext,
}: {
  view: Extract<CamView, { kind: "held" }>;
  roster?: EventRoster;
  onNext: () => void;
}) {
  const [undone, setUndone] = useState(false);
  const session = roster && betweenLabels(roster, view.player, undone);
  const next = session?.next;
  return (
    <div className="grind-scan__ran">
      <div role="status">
        <Poster
          as="p"
          lines={
            view.sharpened
              ? [`${view.name} sharpened`]
              : [view.name, "not sharpened"]
          }
          cap={0.1}
        />
        {view.cut && <p className="grind-scan__cut">{view.cut}</p>}
      </div>
      {session && (
        <div className="grind-scan__how">
          <span className="grind-scan__ticks" aria-hidden="true">
            {Array.from({ length: session.total }, (_, place) => (
              <i
                // biome-ignore lint/suspicious/noArrayIndexKey: a tick is its place
                key={place}
                data-done={place < session.done || undefined}
                data-new={place === session.done - 1 || undefined}
              />
            ))}
          </span>
          <p>
            <span>
              {session.done} of {session.total} done
            </span>
            {next && (
              <span>
                Next{" "}
                <Plate
                  number={next.number}
                  name={next.name}
                  letter={next.letter}
                />{" "}
                {next.name}
              </span>
            )}
          </p>
        </div>
      )}
      <div className="grind-scan__ways">
        {view.undo && (
          <Button
            size="big"
            disabled={undone}
            onClick={() => {
              setUndone(true);
              view.undo?.();
              onNext();
            }}
          >
            <Undo2 aria-hidden /> Undo
          </Button>
        )}
        <Button variant="primary" size="big" onClick={onNext}>
          <ScanLine aria-hidden /> Scan next
        </Button>
      </div>
    </div>
  );
}
