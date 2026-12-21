import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import type { EvidenceGame } from "../../../../src/team/coaching/topics";
import type { HoneData } from "../../../../src/team/coaching/view";
import type { Window } from "./timeline";

export type NetCut = Window & { id: string };
export type LoadNet = (id: string, signal: AbortSignal) => Promise<Blob>;

// Rink reviews use the analysis job ID for open ice. The private review
// belongs to the calendar session so the two can be uploaded in either order.
export function fixtureOf(r: Pick<ReplayListing, "game" | "sessionId">) {
  return r.sessionId ? `ice-goalie-${r.sessionId}` : r.game;
}

// Same sheet and start, never a title, calendar day, or nearest opponent.
// An indistinguishable pair of archives needs an explicit replay selection.
export function rinkFor(
  replays: ReplayListing[] | undefined,
  game: string,
  start: number,
  seconds?: number,
) {
  const matching = replays?.filter(
    (r) =>
      fixtureOf(r) === game &&
      r.startsAt === start &&
      (seconds === undefined || r.seconds === seconds),
  );
  return matching?.length === 1 ? matching[0] : undefined;
}

function timedCuts(game: EvidenceGame) {
  return game.clips.flatMap((c) =>
    c.angle === "goalie" &&
    c.net &&
    c.id &&
    Number.isFinite(c.net.start) &&
    Number.isFinite(c.net.end) &&
    c.net.start < c.net.end &&
    c.net.end - c.net.start <= 60.001 &&
    c.at >= c.net.start &&
    c.at <= c.net.end
      ? [{ id: c.id, ...c.net }]
      : [],
  );
}

// Index only the same private clips already present in this viewer's report.
// The ordinary clip endpoint rechecks visibility on every media read.
export function privateAngles(data: HoneData | undefined, staff: boolean) {
  const tracks = new Map<string, NetCut[]>();
  if (!data?.plus || !data.hone || !data.replays?.length || !data.evidence)
    return tracks;
  const findings = staff
    ? data.evidence.players.flatMap((p) => p.findings)
    : data.evidence.personal;
  const byGame = new Map<string, Map<string, NetCut>>();
  for (const f of findings)
    for (const g of f.games) {
      const cuts = timedCuts(g);
      if (!cuts.length) continue;
      const key = JSON.stringify([g.id, g.at]);
      const list = byGame.get(key) ?? new Map<string, NetCut>();
      for (const cut of cuts) list.set(cut.id, cut);
      byGame.set(key, list);
    }
  for (const replay of data.replays) {
    const match = byGame.get(
      JSON.stringify([fixtureOf(replay), replay.startsAt]),
    );
    if (!match) continue;
    const cuts = [...match.values()]
      .filter((c) => c.end > 0 && c.start < replay.seconds)
      .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
    if (cuts.length) tracks.set(replay.id, cuts);
  }
  // A rink example opened from a report still requests its own clip ID.
  // Share the clock with its exact parent, never the parent's media grant.
  if (tracks.size)
    for (const f of [...findings, ...data.evidence.team])
      for (const g of f.games)
        for (const c of g.clips) {
          if (c.angle !== "rink" || !c.replay || !c.reel || !c.id) continue;
          const cuts = tracks.get(c.reel);
          if (
            cuts &&
            data.replays.some(
              (r) => r.id === c.reel && r.game === g.id && r.startsAt === g.at,
            )
          )
            tracks.set(c.id, cuts);
        }
  return tracks;
}

// Keep the original cut start for decoder seeks. The part of that cut we
// can show may start later, or be split by a rink gap or another goalie.
export type Segment = Window & { cut: NetCut };
export function playableCuts(
  track: NetCut[],
  spans: Window[],
  preferred?: string,
) {
  const cuts = preferred ? track.filter((c) => c.id === preferred) : track;
  const result: Segment[] = [];
  for (const span of spans) {
    const nearby = cuts.filter((c) => c.start < span.end && c.end > span.start);
    const edges = [
      ...new Set(
        nearby.flatMap((c) => [
          Math.max(span.start, c.start),
          Math.min(span.end, c.end),
        ]),
      ),
    ].sort((a, b) => a - b);
    for (let i = 1; i < edges.length; i++) {
      const start = edges[i - 1],
        end = edges[i];
      if (start === undefined || end === undefined) continue;
      const here = nearby.filter((c) => c.start <= start && c.end >= end);
      const cut = here[0];
      if (cut && here.length === 1) result.push({ cut, start, end });
    }
  }
  return result;
}

export function activeCut(windows: Segment[], seconds: number) {
  return windows.find((w) => w.start <= seconds && seconds < w.end)?.cut;
}

export function nextCut(windows: Segment[], seconds: number) {
  return (windows.find((w) => w.start > seconds) ?? windows[0])?.start;
}
