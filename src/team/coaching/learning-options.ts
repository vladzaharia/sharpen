import { minimum, summaries } from "../../training/summary";
import type {
  LearningJump,
  LearningSample,
  Opportunity,
} from "./learning-types";
import {
  goalieContext,
  highlightLesson,
  playLesson,
  topicLesson,
} from "./lessons";
import { decisionExample, lessons, trainingPosition } from "./practice-reads";
import {
  groupFindings,
  lastly,
  scoutReads,
  sharedCounters,
  teamReads,
} from "./reads";
import { highlightNames } from "./replay-highlights";
import { reportedShift } from "./scrimmage-types";
import type { Book } from "./study-library";
import { digest } from "./study-library";
import {
  type ClipMarker,
  type Finding,
  isRisk,
  type Metric,
  topics,
} from "./topics";
import type { HoneData, HoneGame, Recap } from "./view";

const keyOf = (...values: unknown[]) => digest(values).slice(0, 16);
type Decision = "personal" | "team" | "opponent";
export function decisions(
  source: Decision,
  f: Finding,
  opponent?: string,
  counter = false,
): Opportunity[] {
  const lesson = topicLesson(f.key, counter);
  if (!lesson) return [];
  const cards: Opportunity[] = [];
  // Keep each context independent, even when an older session is the
  // player's only evidence for the same decision.
  const contexts =
    source === "personal"
      ? [...new Set(f.games.map((g) => g.session))]
      : [undefined];
  for (const context of contexts) {
    const games = f.games.filter((g) => g.session === context && g.seen > 0);
    if (
      !games.length ||
      ((isRisk(f.key) || source === "opponent") &&
        !games.some((g) => g.hits > 0))
    )
      continue;
    const samples: LearningSample[] = games
      .map((g) => {
        const jump = (c?: ClipMarker): LearningJump | undefined =>
          c && {
            kind: "clip",
            subject: source === "opponent" ? "scout" : source,
            opponent,
            key: f.key,
            game: g.id,
            watch: c.id,
            matched: c.matched,
            at: c.at,
            ...(counter && { goalie: true }),
          };
        const first = decisionExample(f, g.id)?.clip;
        const other =
          first &&
          g.clips.find(
            (c) =>
              !c.out &&
              c.id !== first.id &&
              c.matched !== first.matched &&
              c.angle === first.angle,
          );
        return {
          game: g.id,
          title: g.title,
          startsAt: g.at,
          session: g.session,
          count: { hits: g.hits, seen: g.seen, unclear: g.unclear },
          jump: jump(first),
          other: jump(other),
        };
      })
      .sort((a, b) => b.startsAt - a.startsAt);
    cards.push({
      id: keyOf(source, f.key, context, opponent, counter),
      source,
      key: f.key,
      title: topics[f.key].name,
      role: lesson.ice.net ? "goalie" : "skater",
      lesson,
      samples,
    });
  }
  return cards;
}

function report(r: Recap): Opportunity | undefined {
  const { drill, plan, role } = r;
  const item = summaries[drill];
  if (!item) return;
  const key = (Object.keys(topics) as Metric[]).find(
    (k) => topics[k].kind === "goalie" && topics[k].drill === drill,
  );
  const action =
    role === "goalie"
      ? key && topicLesson(key)
      : playLesson({
          drill,
          count: Math.max(2, minimum(drill)),
          cue: plan.during,
          rep: plan.measure,
        });
  if (!action || action.ice.net !== (role === "goalie")) return;
  return {
    id: keyOf("report", r.gameId, r.number, role, drill, r.archiveRevision),
    source: "report",
    title: item.title,
    role,
    lesson: { ...action, cue: plan.during, check: plan.measure },
    samples: [
      {
        game: r.gameId,
        title: r.title,
        startsAt: r.startsAt,
        ...(r.kind === "practice" || r.kind === "scrimmage"
          ? { session: r.kind }
          : {}),
        fact: plan.strength,
        jump: { kind: "report", game: r.gameId },
      },
    ],
  };
}

// Reported shifts can provide context. They never attribute the play or
// corroborate a particular jersey reading. Keep the link on the full reel.
function onShift(book: Book, at: number, staff: boolean) {
  const s = book.session;
  if (staff || !s || s.myNumber === undefined) return;
  return reportedShift(s, s.myNumber, at);
}

export function studyCards(book: Book, staff: boolean) {
  return Array.from(studyMoments(book, staff));
}

function* studyMoments(
  book: Book,
  staff: boolean,
  position?: Opportunity["role"],
): Generator<Opportunity> {
  const { source: id, title, game, startsAt, edition } = book;
  const scrimmage = book.scrimmage || !!book.session;
  if (scrimmage && position === "goalie") return;
  const goalie = !scrimmage && position !== "skater";
  const skater = position !== "goalie";
  const sample = (
    at: number,
    target:
      | { play: number; step: number; start: number }
      | { highlight: NonNullable<Opportunity["kind"]> },
  ): LearningSample => ({
    game,
    title,
    startsAt,
    shift: shift(at),
    ...(scrimmage && { session: "scrimmage" }),
    jump: { kind: "replay", id, at, ...target },
  });
  // A reported shift is context, never attribution. Prioritize relevant
  // moments within a recording before the cross-date display cap.
  const windows = new Map<number, number | undefined>();
  function shift(at: number) {
    if (!windows.has(at)) windows.set(at, onShift(book, at, staff));
    return windows.get(at);
  }
  for (const during of !staff && book.session?.myNumber !== undefined
    ? [true, false]
    : [false]) {
    for (const p of skater ? book.plays : []) {
      if ((shift(p.at) !== undefined) !== during) continue;
      const lesson = playLesson(p);
      if (lesson)
        yield {
          id: keyOf(id, edition, "play", p.index, p.at),
          source: "play",
          ...(p.scene && { scene: p.scene }),
          title: p.title,
          role: "skater",
          lesson,
          samples: [
            sample(p.at, { play: p.index, step: p.step, start: p.start }),
          ],
        };
    }
    for (const context of goalie ? [false, true] : [false]) {
      for (const { at, kind } of book.highlights) {
        if ((shift(at) !== undefined) !== during) continue;
        for (const net of [false, true]) {
          if (
            !(net ? goalie : skater) ||
            context !== (net && goalieContext(kind))
          )
            continue;
          const lesson = highlightLesson(kind, net);
          if (lesson)
            yield {
              id: keyOf(id, edition, "highlight", at, kind, net),
              source: "highlight",
              kind,
              title: highlightNames[kind],
              role: net ? "goalie" : "skater",
              lesson,
              samples: [sample(at, { highlight: kind })],
            };
        }
      }
    }
  }
}

export function groupOptions(data: HoneData, target: HoneGame | null) {
  const e = data.evidence;
  if (!e) return [];
  const last = data.rate?.last.topics;
  const group = groupFindings(e);
  const ours = lessons(
    [...teamReads(group), ...teamReads(group, "goalie")],
    last,
  ).flatMap(({ f }) => decisions("team", f));
  const scout =
    target?.opponent && e.scouts.find((s) => s.id === target.opponent);
  if (
    !scout ||
    !target ||
    (target.kind !== "game" && target.kind !== "playoff")
  )
    return ours;
  // A captain can only pin a counter the player surface may read.
  const counters = scoutReads(
    sharedCounters(scout).filter((f) =>
      scout.findings.slice(0, 3).some((s) => s.key === f.key),
    ),
  )
    .sort(lastly(last))
    .flatMap((f) => [
      ...decisions("opponent", f, scout.id),
      ...decisions("opponent", f, scout.id, true),
    ]);
  return [...counters, ...ours];
}

export function opportunities(
  data: HoneData,
  staff: boolean,
  books: Book[],
  keep: ReadonlyMap<string, Set<string>> = new Map(),
) {
  if (!data.hone || !data.plus) return [];
  const role = trainingPosition(data, staff);
  const last = data.rate?.last.topics;
  const mine = staff
    ? []
    : lessons(data.evidence?.personal ?? [], last).flatMap(({ f }) =>
        decisions("personal", f),
      );
  const history = staff
    ? []
    : (data.reviews ?? []).flatMap((r) => {
        const card =
          r.personId === data.practice.self?.id ? report(r) : undefined;
        return card ? [card] : [];
      });
  const team = groupOptions(data, data.next);
  // Resolve at most three pins from the actor's current books before the
  // round-robin cap. The picker never gains access via a saved reference.
  const moments: Opportunity[] = [];
  const included = new Set<string>();
  for (const book of books) {
    const ids = keep.get(book.source);
    if (!ids) continue;
    let found = 0;
    for (const card of studyMoments(book, staff)) {
      if (!ids.has(card.id)) continue;
      moments.push(card);
      included.add(card.id);
      if (++found === ids.size) break;
    }
  }
  // Only instantiate the rows we actually display. Every remaining marker
  // still teaches directly in the full replay.
  // Allocate the selected view first. Otherwise the two perspectives on
  // each shot can consume the display limit before later plays are reached.
  const selected = staff
    ? undefined
    : (data.practice.position ?? data.practice.usual);
  const order: (Opportunity["role"] | undefined)[] = selected
    ? [selected, selected === "goalie" ? "skater" : "goalie"]
    : [undefined];
  for (const position of order) {
    let movies = books.map((b) => studyMoments(b, staff, position));
    while (movies.length && moments.length < 104) {
      const rest = [];
      for (const movie of movies) {
        let card = movie.next();
        while (!card.done && included.has(card.value.id)) card = movie.next();
        if (card.done) continue;
        moments.push(card.value);
        rest.push(movie);
        if (moments.length === 104) break;
      }
      movies = rest;
    }
  }
  // Keep the same order in Discord and both apps. Within each set of
  // on-shift examples, offer a setup the player hasn't tried since the
  // recording first. A teammate's log never chooses the group lesson.
  const recent = new Map<string, number>();
  if (!staff)
    for (const l of data.practice.log ?? [])
      for (const i of l.drills) {
        const k = [i, l.people, l.goalie].join("/");
        recent.set(k, Math.max(recent.get(k) ?? 0, l.at));
      }
  function lastPractice(card: Opportunity) {
    const { i, count, net } = card.lesson.ice;
    const last = recent.get([i, count, net].join("/")) ?? 0;
    return last > (card.samples[0]?.startsAt ?? 0) ? last : 0;
  }
  moments.sort(
    (a, b) =>
      Number(b.samples[0]?.shift !== undefined) -
        Number(a.samples[0]?.shift !== undefined) ||
      lastPractice(a) - lastPractice(b) ||
      Number(b.source === "play") - Number(a.source === "play") ||
      (b.samples[0]?.startsAt ?? 0) - (a.samples[0]?.startsAt ?? 0),
  );
  const cards = [
    ...[...mine, ...history, ...team].sort(lastly(last)),
    ...moments,
  ];
  return cards.sort(
    (a, b) => Number(b.role === role) - Number(a.role === role),
  );
}
