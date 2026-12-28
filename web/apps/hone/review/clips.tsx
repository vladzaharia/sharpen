import { ChevronRight } from "lucide-react";
import { lazy, type ReactNode, Suspense, useContext } from "react";
import { Crest } from "../../../../packages/ui/src";
import {
  type ClipMarker,
  type EvidenceGame,
  type Finding,
  isRisk,
  type Metric,
  topics,
} from "../../../../src/team/coaching/topics";
import { clubDay } from "../club-zone";
import type { Shown } from "../prep-words";
import { AngleContext } from "../replay/context";
import { OneClip } from "../replay/drawings";
import { rinkFor } from "../replay/paired";
import { count } from "./model";

const Replay = lazy(async () => ({
  default: (await import("../replay/viewer")).Viewer,
}));

/** A clip of a finding with the game it is from. */
export type Seen = Shown & {
  id: string;
  matched: boolean;
  row: EvidenceGame;
  item: ClipMarker;
  /** A file of its own, without a recording around it. */
  plain: boolean;
  /** From the goalie's own camera, which the frame then shows. */
  net: boolean;
};

/** A file's length is known when it is there. */
const GUESS = 8;

function seenIn(
  { key, hits, seen, unclear }: Finding,
  row: EvidenceGame,
  item: ClipMarker,
): Seen {
  const from = item.sourceStart ?? 0;
  const net = item.angle === "goalie" ? item.net : undefined;
  const { start, end } = net ??
    item.replay ?? { start: from, end: from + GUESS };
  return {
    id: item.id,
    matched: item.matched,
    row,
    item,
    plain: !item.replay && !net,
    net: !!net,
    film: (!net && item.replay && item.reel) || item.id,
    at: row.at,
    vs: row.title,
    moment: {
      id: `${item.id}/${key}`,
      key,
      start,
      end,
      scope: "",
      matched: item.matched,
      goalie: topics[key].kind === "goalie",
      hits,
      seen,
      unclear,
      clip: item.id,
      ...(item.stills && { stills: item.stills }),
      decision:
        net || item.replay || item.sourceStart !== undefined ? item.at : start,
      ...(item.print && { print: item.print }),
      ...(item.sequence && { sequence: item.sequence }),
    },
  };
}

/** Every clip of a finding: what asks for something first, then the newest. */
export function clipsOf(finding: Finding): Seen[] {
  const all = finding.games.flatMap((row) =>
    row.clips.map((item) => seenIn(finding, row, item)),
  );
  return isRisk(finding.key)
    ? all
    : all.toSorted((one, other) => +one.matched - +other.matched);
}

/** The player of the whole recording around a clip, where there is one. */
export function useRecorded(clip: Seen | undefined, key: Metric) {
  const angles = useContext(AngleContext);
  if (!clip) return;
  const { item, row } = clip;
  const rink =
    item.angle === "goalie" &&
    item.net &&
    rinkFor(angles?.replays, row.id, row.at);
  const paired =
    rink && angles?.tracks.get(rink.id)?.some((c) => c.id === item.id)
      ? rink
      : undefined;
  const window = paired ? item.net : item.replay;
  if (!window) return;
  return (instead: ReactNode) => (
    <OneClip id={item.id}>
      <Suspense fallback={null}>
        <Replay
          key={item.id}
          id={paired?.id ?? item.id}
          netId={paired && item.id}
          at={window.start}
          clip={window}
          review={{
            key,
            decision: item.at,
            sequence: item.sequence,
            print: item.print,
          }}
          fallback={instead}
        />
      </Suspense>
    </OneClip>
  );
}

/** The same habit in the other games. */
export function Games({
  games,
  open,
  busy,
}: {
  games: readonly EvidenceGame[];
  open: (row: EvidenceGame) => void;
  busy?: boolean;
}) {
  if (!games.length) return null;
  return (
    <section className="hr-games">
      <h2>Recent games</h2>
      <ul>
        {games.map((row) => {
          const line = (
            <>
              <span className="hr-game__date">{clubDay(row.at)}</span>
              <Crest team={{ name: row.title }} size={28} decorative />
              <strong>{row.title}</strong>
              <span className="hr-game__count">
                {row.seen ? count(row) : "No clips yet"}
              </span>
            </>
          );
          return (
            <li key={row.id}>
              {row.seen ? (
                <button
                  type="button"
                  className="hr-game"
                  disabled={busy}
                  onClick={() => open(row)}
                >
                  {line}
                  <ChevronRight size={18} aria-hidden />
                </button>
              ) : (
                <div className="hr-game">{line}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
