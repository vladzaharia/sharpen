import type { BudgetQuote, BudgetUsage } from "./budget";
import {
  anthropicPacket,
  filmProtocol,
  openaiPacket,
  originalBatch,
  originalPacket,
  screenRates,
  verificationPacket,
} from "./budget-pricing";
import { expectVideo } from "./evidence";
import type { FilmProfile } from "./film-limits";
import type {
  AnalysisResult,
  Coverage,
  PassedOver,
  VideoDispatch,
} from "./video-api";

const us = 1_000_000;
const count = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= min &&
  value <= max;

// A dedicated net camera has one source. Charge the eight-second windows
// it intersects on the game clock, including both partial edges.
export function cameraWindows(
  feed: { offset: number; seconds: number },
  seconds: number,
) {
  const start = Math.max(0, feed.offset);
  const end = Math.min(seconds, feed.offset + feed.seconds);
  return Math.ceil(end / 8) - Math.floor(start / 8);
}

function screeningWindows(request: VideoDispatch["request"], seconds: number) {
  if (!request.goalieCamera) return Math.ceil(seconds / 8);
  const [feed] = request.feeds;
  expectVideo(
    !request.recording &&
      request.level === "own" &&
      request.feeds.length === 1 &&
      feed?.angle === "goalie",
  );
  return cameraWindows(feed, seconds);
}

// An uploaded movie authorizes only its own span on the game clock.
// Merge touching angles, but keep even a short hole between them.
function sourceSpans(request: VideoDispatch["request"], seconds: number) {
  if (request.recording) return [{ start: 0, end: seconds }];
  const spans: { start: number; end: number }[] = [];
  for (const feed of [...request.feeds].sort((a, b) => a.offset - b.offset)) {
    const end = feed.offset + feed.seconds;
    const prev = spans.at(-1);
    if (prev && feed.offset <= prev.end) prev.end = Math.max(end, prev.end);
    else spans.push({ start: feed.offset, end });
  }
  return spans;
}

// The processor takes one exposure in each whole recorded second. An edge
// shorter than one second may have no exposure. Gaps and simultaneous angles
// cannot buy additional screen or review calls.
function clock(
  coverage: Coverage,
  seconds: number,
  windows: number,
  request: VideoDispatch["request"],
) {
  expectVideo(
    coverage?.complete === false &&
      (coverage.mode === "full" || coverage.mode === "clips") &&
      count(coverage.sampledFrames, 1, 500000) &&
      Array.isArray(coverage.intervals) &&
      coverage.intervals.length > 0 &&
      coverage.intervals.length <= 32,
  );
  let end = -1;
  let elapsed = 0;
  let required = 0;
  const possible = new Map<number, number>();
  const mandatory = new Set<number>();
  let last = -1;
  const sources = sourceSpans(request, seconds);
  for (const span of coverage.intervals) {
    expectVideo(
      span && Number.isFinite(span.start) && Number.isFinite(span.end),
    );
    const lo = Math.round(span.start * us);
    const hi = Math.round(span.end * us);
    expectVideo(lo > end && hi > lo && hi <= seconds * us);
    expectVideo(sources.some((s) => s.start * us <= lo && hi <= s.end * us));
    elapsed += hi - lo;
    end = hi;
    for (let i = Math.floor(lo / us); i < Math.ceil(hi / us); i++) {
      // Disjoint partial exposures can fall in the same second.
      if (last === i) continue;
      last = i;
      const window = Math.floor(i / 8);
      possible.set(window, (possible.get(window) ?? 0) + 1);
      if (i * us >= lo && (i + 1) * us <= hi) {
        required++;
        mandatory.add(window);
      }
    }
  }
  expectVideo(
    Number.isFinite(coverage.seconds) &&
      Math.round(coverage.seconds * us) === elapsed &&
      count(windows, Math.max(1, mandatory.size), possible.size),
  );
  // Each optional window reported needs an exposure. Its capacity can
  // contribute only if that window was actually screened.
  const extra = windows - mandatory.size;
  let capacity = 0;
  const optional: number[] = [];
  for (const [index, size] of possible) {
    if (mandatory.has(index)) capacity += size;
    else optional.push(size);
  }
  optional.sort((a, b) => b - a);
  for (const size of optional.slice(0, extra)) capacity += size;
  return {
    min: required + extra,
    max: Math.min(coverage.sampledFrames, capacity),
  };
}

type Totals = Pick<BudgetUsage, "openaiMicros" | "anthropicMicros">;

function reviewedTime(
  {
    clips,
    reviewed,
    coverage,
  }: Pick<AnalysisResult, "clips" | "reviewed" | "coverage">,
  seconds: number,
) {
  expectVideo(Array.isArray(clips) && clips.length <= reviewed);
  let elapsed = 0;
  let stop = 0;
  const remaining = coverage.intervals.map(
    (i) => Math.round(i.end * us) - Math.round(i.start * us),
  );
  for (const c of clips)
    expectVideo(
      c &&
        Number.isFinite(c.start) &&
        Number.isFinite(c.end) &&
        c.start < c.end,
    );
  for (const c of [...clips].sort((a, b) => a.start - b.start)) {
    const index = coverage.intervals.findIndex(
      (i) => i.start <= c.start && c.end <= i.end,
    );
    expectVideo(index >= 0);
    const end = Math.round(c.end * us);
    const extra = Math.max(0, end - Math.max(stop, Math.round(c.start * us)));
    elapsed += extra;
    remaining[index] = (remaining[index] ?? 0) - extra;
    stop = Math.max(stop, end);
  }
  // A review can abstain. Only those unretained cuts can account for
  // additional time, and each cut must fit inside one recorded interval.
  const capacities: number[] = [];
  for (const left of remaining) {
    for (let t = left; t > 0; t -= 60 * us)
      capacities.push(Math.min(t, 60 * us));
  }
  const unretained = capacities
    .sort((a, b) => b - a)
    .slice(0, reviewed - clips.length);
  expectVideo(
    count(
      Math.round(seconds * us),
      elapsed,
      elapsed + unretained.reduce((sum, duration) => sum + duration, 0),
    ),
  );
}

/** What questions without an answer cost, bounded by how many there were. A late
 * answer can have cost less than the film program held for it. */
function lostMicros(
  p: PassedOver,
  reviewed: number,
  crossChecks: number,
  batches: number,
  profile?: FilmProfile,
) {
  const { lost } = p;
  expectVideo(
    lost &&
      typeof lost === "object" &&
      count(p.action, 0, batches) &&
      count(p.wide, 0, batches) &&
      // Each is asked at most twice.
      count(lost.action, 0, batches + p.action) &&
      count(lost.wide, 0, batches + p.wide) &&
      count(lost.read, 0, reviewed + 2 * p.plays) &&
      count(lost.check, 0, crossChecks + 2 * p.plays),
  );
  const rates = screenRates(profile);
  expectVideo(
    count(
      p.micros,
      0,
      lost.action * rates.action +
        lost.wide * rates.wide +
        lost.read * openaiPacket +
        lost.check * verificationPacket,
    ) && count(p.heldMicros, 0, p.micros),
  );
  return p.micros;
}

// Recheck both at delivery (before authorizing any clip/sidecar) and in the
// Workshop transaction. Neither screening nor a lone detailed review
// authorizes publication of a clip.
export function checkedScreening(
  quote: BudgetQuote,
  seconds: number,
  result: Omit<AnalysisResult, "usage">,
  total: Totals,
  request: VideoDispatch["request"] | undefined,
): Coverage["screening"] {
  const { screening: s, reviewed, crossChecks = reviewed, coverage } = result;
  const { passedOver } = result;
  // Advice reads no clips: its questions are all there is to bound.
  if (quote.advice) {
    expectVideo(
      s === undefined &&
        reviewed === 0 &&
        Array.isArray(result.clips) &&
        !result.clips.length &&
        total.anthropicMicros === 0 &&
        count(total.openaiMicros, 0, quote.openaiMicros),
    );
    // Every moment is asked of both readers, so each may be lost twice over.
    if (passedOver !== undefined)
      expectVideo(
        passedOver &&
          passedOver.plays === 0 &&
          total.openaiMicros >=
            lostMicros(
              passedOver,
              2 * quote.clips,
              2 * quote.clips,
              0,
              quote.profile,
            ),
      );
    return;
  }
  const limit = quote.screenWindows;
  const current = quote.protocol === filmProtocol;
  if (passedOver !== undefined)
    expectVideo(
      current &&
        passedOver &&
        typeof passedOver === "object" &&
        count(reviewed, 0, quote.clips) &&
        count(passedOver.plays, 0, quote.clips - reviewed) &&
        (!passedOver.plays ||
          count(result.offered, reviewed + passedOver.plays, quote.clips)),
    );
  if (current) {
    // Both models draw from a single balance. Validate the split before
    // using the clips or markers, including a zero-check abstention.
    const check = result.verificationMicros;
    const screen = s === undefined ? 0 : s?.openaiMicros;
    // The clips reviewed bound the program's bill, not what was paid before it.
    const billed = result.billed ?? total.openaiMicros;
    const lost = passedOver
      ? lostMicros(
          passedOver,
          reviewed,
          crossChecks,
          s ? Math.ceil(s.windows / 4) : 0,
          quote.profile,
        )
      : 0;
    expectVideo(
      (limit !== undefined || quote.upgrade) &&
        quote.anthropicMicros === 0 &&
        total.anthropicMicros === 0 &&
        count(total.openaiMicros, 0, quote.openaiMicros) &&
        count(billed, 0, total.openaiMicros) &&
        count(screen, 0, billed) &&
        count(reviewed, 0, quote.clips) &&
        count(crossChecks, 0, reviewed) &&
        Array.isArray(result.clips) &&
        result.clips.length <= crossChecks &&
        count(check, crossChecks, verificationPacket * crossChecks) &&
        // A film program from before read with the dearer one.
        count(
          billed - screen - check - lost,
          reviewed,
          verificationPacket * reviewed,
        ),
    );
  } else {
    expectVideo(
      quote.protocol === undefined && result.verificationMicros === undefined,
    );
  }
  if (result.crossChecks !== undefined) {
    expectVideo(
      (limit !== undefined || quote.upgrade) &&
        count(crossChecks, 0, reviewed) &&
        Array.isArray(result.clips) &&
        result.clips.length <= crossChecks,
    );
  }
  if (result.offered !== undefined)
    expectVideo(
      count(reviewed, 1, quote.clips) &&
        count(result.offered, reviewed + 1, quote.clips),
    );
  if (limit === undefined) {
    expectVideo(s === undefined);
    if (!current && quote.upgrade) {
      // Cached work has no new routing calls or synthesis. Its total is
      // bounded by the number actually reviewed, even on a partial delivery.
      expectVideo(
        count(reviewed, 0, quote.clips) &&
          Array.isArray(result.clips) &&
          result.clips.length <= crossChecks &&
          count(total.openaiMicros, reviewed, reviewed * originalPacket) &&
          count(
            total.anthropicMicros,
            crossChecks,
            crossChecks * anthropicPacket,
          ),
      );
    }
    return;
  }
  expectVideo(
    !quote.upgrade &&
      request &&
      count(seconds, 1, 14400) &&
      limit === screeningWindows(request, seconds) &&
      s &&
      typeof s === "object" &&
      Object.keys(s).length === 7 &&
      count(reviewed, 0, quote.clips),
  );
  const bounds = clock(coverage, seconds, s.windows, request);
  expectVideo(
    count(s.frames, bounds.min, bounds.max) &&
      count(s.reviewedFrames, reviewed * 3, reviewed * 8) &&
      count(s.audited, 0, reviewed) &&
      Number.isFinite(s.reviewedSeconds) &&
      (reviewed ? s.reviewedSeconds > 0 : s.reviewedSeconds === 0) &&
      Math.round(s.reviewedSeconds * us) <=
        Math.round(Math.min(coverage.seconds, reviewed * 60) * us),
  );
  reviewedTime(result, s.reviewedSeconds);
  const batches = Math.ceil(s.windows / 4);
  if (current) {
    const rates = screenRates(quote.profile);
    const wide = batches - (passedOver?.wide ?? 0);
    const action = batches - (passedOver?.action ?? 0);
    expectVideo(
      count(s.wideMicros, wide, wide * rates.wide) &&
        count(s.openaiMicros - s.wideMicros, action, action * rates.action),
    );
  } else {
    for (const key of ["openaiMicros", "anthropicMicros"] as const) {
      const packet = key === "openaiMicros" ? originalPacket : anthropicPacket;
      const calls = key === "openaiMicros" ? reviewed : crossChecks;
      const routed = s[key];
      expectVideo(
        count(routed, batches, batches * originalBatch) &&
          count(
            total[key],
            routed + calls,
            Math.min(quote[key], routed + calls * packet),
          ),
      );
    }
  }
  return {
    windows: s.windows,
    frames: s.frames,
    reviewed,
    reviewedFrames: s.reviewedFrames,
    reviewedSeconds: s.reviewedSeconds,
    audited: s.audited,
  };
}
