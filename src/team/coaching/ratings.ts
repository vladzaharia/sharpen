import { counted } from "../../copy";
import { tryIn } from "../../core/game-clock";
import { slotTitle } from "../lineup-slots";
import {
  decisionTime,
  deliveredGames,
  type Evidence,
  nearby,
} from "./evidence";
import { iceReviewSql } from "./ice-sql";
import { assignedNumbers } from "./identity";
import { drillsFor } from "./next-step";
import { pressWait } from "./rating-store";
import {
  COMMENT,
  habitKey,
  lineupKey,
  type RateData,
  type Rating,
  type RatingChange,
  type RatingWrite,
  REASONS,
  type Reason,
  reviewKey,
  type Subject,
  stepKey,
  type Verdict,
} from "./rating-types";
import { moved, serverOrder } from "./ratings-choice";
import { groupFindings, lastly, roleOf } from "./reads";
import { overallReview } from "./review-coach";
import { reviewHistory } from "./review-summary";
import { stepDrill } from "./step-card";
import { stepList } from "./steps";
import { happened } from "./told";
import {
  type ClipMarker,
  type Finding,
  isRisk,
  type Metric,
  topics,
} from "./topics";
import type { CoachingActor, HoneData } from "./view";

type Sql = Pick<SqlStorage, "exec">;
export type Maker = "hosted" | "tracking" | "rules";
export type Answer = {
  subject: Subject;
  /** The words that were shown, never a person's name. */
  said(): string;
  maker: Maker;
  /** What made it: the versions of a film's reading, or of our own rule. */
  made(): object;
  /** The films a written review was made of. */
  films?(): string[];
  /** A written review as it reads. */
  advice?: ReturnType<typeof overallReview>["advice"];
};
/** An answer a press is being made on: its page is drawn again around it. */
export type Kept = Answer & { key: string };
type Row = {
  id: string;
  subject: Subject;
  verdict: Verdict;
  reason: Reason | null;
  comment: string | null;
  films: string[];
  first: number;
  at: number;
};

/** The version of each choice our own rules make. Whoever changes a rule raises its number. */
const CHOICE = { step: 1, lineup: 1, review: 1 };
const SAID = 600;
/** Ratings of one person in one team. */
const MOST = 1_000;

/** A person of ours, in a team with Hone+, who did not ask to be left out. */
export function mayRate(
  sql: Sql,
  a: CoachingActor,
  data: Pick<HoneData, "plus">,
) {
  return (
    data.plus &&
    !a.review &&
    !!a.personId &&
    !sql
      .exec("SELECT 1 FROM lineup_excluded WHERE person_id=?", a.personId)
      .toArray().length
  );
}

/** The id a film is shown under. */
const shownAs = `coalesce(j.game_id,CASE WHEN j.level='own' THEN ${iceReviewSql} END,j.id)`;

/** What read a film: the versions its run wrote down. Empty where none is known. */
function runOf(
  sql: Sql,
  team: string,
  film: { job: string } | { game: string },
) {
  const [by, id] = "job" in film ? ["j.id", film.job] : [shownAs, film.game];
  const run = sql
    .exec<{ versions: string | null; commit_sha: string | null }>(
      `SELECT r.versions,r.commit_sha FROM hone_jobs j JOIN hone_runs r ON r.job=j.id
        WHERE j.team_id=?1 AND ${by}=?2 AND j.state='complete' ORDER BY j.active DESC,r.at DESC LIMIT 1`,
      team,
      id,
    )
    .toArray()[0];
  return {
    ...(run?.versions && { versions: JSON.parse(run.versions) as unknown }),
    ...(run?.commit_sha && { commit: run.commit_sha }),
  };
}

/** Films by the ids they are shown under, as `hone_ratings.films` has them. A scrimmage is its own film. */
const filmsOf = (sql: Sql, team: string, ids: string[]) => [
  ...sql
    .exec<{ film: string }>(
      `SELECT DISTINCT j.fixture film FROM hone_jobs j WHERE j.team_id=?1 AND j.state='complete'
        AND ${shownAs} IN (SELECT value FROM json_each(?2)) ORDER BY 1`,
      team,
      JSON.stringify(ids),
    )
    .toArray()
    .map((row) => row.film),
  ...new Set(ids.filter((id) => id.startsWith("scrimmage-"))),
];

function plays(
  sql: Sql,
  a: CoachingActor,
  report: Evidence,
  answers: Map<string, Answer>,
) {
  const shown = new Map(
    deliveredGames(report).flatMap((game) =>
      game.clips.map((clip) => [clip.rate, { game: game.id, clip }] as const),
    ),
  );
  if (!shown.size) return;
  for (const row of sql.exec<{
    key: string;
    job: string;
    fixture: string;
    metric: Metric;
    ours: number;
    number: number | null;
    person: string | null;
  }>(
    `WITH valid AS MATERIALIZED (${assignedNumbers()} AND j.team_id=?1)
      SELECT 'play:'||r.clip||CASE WHEN r.side=j.our_side THEN '.us.' ELSE '.them.' END||r.metric key,
        j.id job,j.fixture,r.metric,coalesce(r.side=j.our_side,0) ours,r.jersey%100 number,n.person_id person
      FROM hone_reads r JOIN hone_clips c ON c.id=r.clip JOIN hone_jobs j ON j.id=c.job
      LEFT JOIN valid n ON n.job=j.id AND n.number=r.jersey AND j.our_side=r.side
      WHERE j.team_id=?1 AND r.clip IN (SELECT value FROM json_each(?2))`,
    a.teamId,
    JSON.stringify([...new Set([...shown.values()].map((s) => s.clip.id))]),
  )) {
    const play = shown.get(row.key);
    if (!play) continue;
    const { game, clip } = play;
    const about = !row.ours
      ? "them"
      : row.person
        ? row.person === a.personId
          ? "me"
          : "mate"
        : "team";
    answers.set(row.key, {
      subject: {
        kind: "play",
        game,
        fixture: row.fixture,
        at: clip.at,
        metric: row.metric,
        side: row.ours ? "us" : "them",
        about,
        number: row.ours ? row.number : null,
        observed: clip.matched,
      },
      said: () => happened(row.metric, clip.matched),
      maker: "hosted",
      made: () => runOf(sql, a.teamId, { job: row.job }),
    });
  }
}

const latest = (findings: Finding[]) =>
  findings.flatMap((f) => f.games).sort((x, y) => y.at - x.at)[0]?.id;

function habits(
  sql: Sql,
  a: CoachingActor,
  report: Evidence,
  answers: Map<string, Answer>,
) {
  for (const { id: opponent, findings, group = [] } of report.scouts) {
    const all = [...findings, ...group];
    const add = (metric: Metric | "all", of: Finding[]) =>
      answers.set(habitKey(opponent, metric), {
        subject: { kind: "habit", opponent, metric },
        said: () => [...new Set(of.map((f) => topics[f.key].name))].join("\n"),
        maker: "hosted",
        made: () => {
          const game = latest(of);
          return game ? runOf(sql, a.teamId, { game }) : {};
        },
      });
    for (const f of all)
      add(
        f.key,
        all.filter((other) => other.key === f.key),
      );
    if (all.length) add("all", all);
  }
}

/** The written review of all games: the player's own, a Captain's of the team. It has a page for each position. */
function reviews(
  sql: Sql,
  a: CoachingActor,
  data: HoneData,
  report: Evidence,
  answers: Map<string, Answer>,
) {
  const who = a.staff ? "team" : "me";
  const findings = a.staff ? groupFindings(report) : report.personal;
  const recaps = a.staff ? [] : (reviewHistory(data, false) ?? []);
  // The words as they stood before a rating moved them can still be open.
  const before = { ...data, rate: undefined };
  const views = [
    { seen: data, lead: undefined },
    { seen: before, lead: undefined },
    ...(data.rate?.last.topics ?? []).map((lead) => ({ seen: before, lead })),
  ];
  for (const { seen, lead } of views)
    for (const role of [undefined, "skater", "goalie"] as const) {
      const of = findings
        .filter((f) => !role || roleOf(f) === role)
        .sort((a, b) => Number(b.key === lead) - Number(a.key === lead));
      const films = role ? recaps.filter((r) => r.role === role) : recaps;
      const { advice } = overallReview(of, films, {
        data: seen,
        staff: a.staff,
      });
      if (!advice) continue;
      const topic = advice.topic ?? "film";
      const key = reviewKey("all", who, advice);
      if (answers.has(key)) continue;
      const game = advice.topic
        ? latest(of.filter((f) => f.key === advice.topic))
        : films[0]?.gameId;
      answers.set(key, {
        advice,
        subject: {
          ...{ kind: "review", game: "all", who, topic },
          role: advice.goalie ? "goalie" : "skater",
        },
        said: () =>
          advice.notes.map((n) => `${n.heading}\n${n.text}`).join("\n"),
        maker: advice.topic ? "hosted" : "tracking",
        made: () => ({
          choice: CHOICE.review,
          ...(game && runOf(sql, a.teamId, { game })),
        }),
        films: () =>
          filmsOf(sql, a.teamId, [
            ...of.flatMap((f) => f.games.map((g) => g.id)),
            ...films.map((r) => r.gameId),
          ]),
      });
    }
}

/**
 * Everything this viewer may rate, by the key a page or message names it with: what `honeView` gave them, and any step
 * with one of its own drills. A key that is not here is somebody else's, or gone.
 */
export function answersOf(
  sql: Sql,
  actor: CoachingActor,
  data: HoneData,
): Map<string, Answer> {
  const answers = new Map<string, Answer>();
  if (!mayRate(sql, actor, data)) return answers;
  const { evidence: report, draft, next } = data;
  if (report) {
    plays(sql, actor, report, answers);
    habits(sql, actor, report, answers);
    reviews(sql, actor, data, report, answers);
  }
  for (const step of stepList.steps)
    for (const drill of drillsFor(step))
      answers.set(stepKey(step.id, drill.id), {
        subject: { kind: "step", step: step.id, drill: drill.id },
        said: () => `${step.name}\n${stepDrill(drill)?.title ?? ""}`,
        maker: "rules",
        made: () => ({ choice: CHOICE.step }),
      });
  const swap = draft && next && lineupKey(next.id, draft);
  if (swap && draft.alternative) {
    const { from, to } = draft.alternative;
    const { gains = [], costs = [] } = draft.comparison ?? {};
    answers.set(swap, {
      subject: {
        kind: "lineup",
        game: next.id,
        from,
        to,
        revision: draft.revision,
      },
      said: () =>
        [`${slotTitle(from)} and ${slotTitle(to)}`, ...gains, ...costs].join(
          "\n",
        ),
      maker: "rules",
      made: () => ({ choice: CHOICE.lineup }),
    });
  }
  return answers;
}

/** The lasting facts of a subject as its row has them. */
function lasting(s: Subject): { game: string; key: string } {
  switch (s.kind) {
    case "play":
      return {
        game: s.game,
        key: [
          ...[s.metric, s.side, s.about, s.number ?? "", s.observed],
          Math.round(s.at * 1000),
        ].join("."),
      };
    case "step":
      return { game: "", key: `${s.step}.${s.drill}` };
    case "habit":
      return { game: "", key: `${s.opponent}.${s.metric}` };
    case "lineup":
      return { game: s.game, key: `${s.from}.${s.to}.${s.revision}` };
    case "review":
      return { game: s.game, key: `${s.who}.${s.role}.${s.topic}` };
  }
}

type Play = Subject & { kind: "play" };
const kindOfPlay = (s: Play) =>
  `${s.metric}.${s.side}.${s.about}.${s.number ?? ""}`;
const apart = (a: Play, b: Play) =>
  Math.abs(decisionTime(a.at) - decisionTime(b.at));

/**
 * A person's ratings beside the answers they are of, the best match first. A film that was read again has new clips
 * and may place a play a little earlier or later: a rating goes to the nearest play of its kind within two seconds, in
 * each film of the game. It shows only while the film is read as it was. "Not me" stands on the number alone. A rating
 * of a review shows with its topic and position, whatever words those have by now.
 */
function matched(answers: Map<string, Answer>, rows: Row[]) {
  const found = new Map<string, Row[]>();
  const add = (key: string, row: Row) =>
    found.set(key, [...(found.get(key) ?? []), row]);
  const exact = new Map<string, string[]>();
  const films = new Map<string, { key: string; play: Play }[]>();
  for (const [key, { subject }] of answers) {
    if (subject.kind !== "play") {
      const facts = JSON.stringify([subject.kind, lasting(subject)]);
      exact.set(facts, [...(exact.get(facts) ?? []), key]);
      continue;
    }
    const kind = kindOfPlay(subject);
    films.set(kind, [...(films.get(kind) ?? []), { key, play: subject }]);
  }
  for (const row of rows) {
    const { subject: was } = row;
    if (was.kind !== "play") {
      const keys = exact.get(JSON.stringify([was.kind, lasting(was)]));
      for (const key of keys ?? []) add(key, row);
      continue;
    }
    const close = (films.get(kindOfPlay(was)) ?? []).filter(
      ({ play }) =>
        (play.game === was.game || play.fixture === was.fixture) &&
        nearby(decisionTime(play.at), decisionTime(was.at)),
    );
    const nearest = new Map<string, number>();
    for (const { play } of close)
      nearest.set(
        play.fixture,
        Math.min(nearest.get(play.fixture) ?? Infinity, apart(play, was)),
      );
    for (const { key, play } of close)
      if (
        apart(play, was) === nearest.get(play.fixture) &&
        (play.observed === was.observed || row.reason === "notMe")
      )
        add(key, row);
  }
  for (const [key, list] of found) {
    const now = answers.get(key)?.subject;
    if (now?.kind !== "play") continue;
    const rank = ({ subject }: Row) =>
      subject.kind === "play"
        ? apart(subject, now) + (subject.observed === now.observed ? 0 : 1e9)
        : 0;
    list.sort((a, b) => rank(a) - rank(b) || b.at - a.at);
  }
  return found;
}

const rowsOf = (sql: Sql, a: CoachingActor): Row[] =>
  sql
    .exec<Omit<Row, "subject" | "films"> & { subject: string; films: string }>(
      `SELECT id,subject,verdict,reason,comment,films,first,at FROM hone_ratings
        WHERE team_id=? AND person_id=?`,
      a.teamId,
      a.personId ?? "",
    )
    .toArray()
    .map((row) => ({
      ...row,
      subject: JSON.parse(row.subject) as Subject,
      films: JSON.parse(row.films) as string[],
    }));

const shownRating = ({
  verdict,
  reason,
  comment,
}: Pick<Row, "verdict" | "reason" | "comment">): Rating => ({
  verdict,
  ...(reason && { reason }),
  ...(comment && { noted: true }),
});

/** How long "Not useful" puts something last. */
const LAST = 60 * 86_400;
const topicOf = (s: Subject): Metric | undefined => {
  const topic =
    s.kind === "play" || s.kind === "habit"
      ? s.metric
      : s.kind === "review"
        ? s.topic
        : undefined;
  return topic === "all" || topic === "film" ? undefined : topic;
};

/** The viewer's own plays they called somebody else's, or never played. */
const goneOf = (answers: Map<string, Answer>, mine: RateData["mine"]) =>
  new Set(
    Object.entries(mine).flatMap(([key, { reason }]) => {
      const subject = answers.get(key)?.subject;
      return subject?.kind === "play" &&
        subject.about === "me" &&
        (reason === "notMe" || reason === "didntHappen")
        ? [key]
        : [];
    }),
  );

/** Topics none of whose plays that ask for work is left. A player has their own plays, a Captain the team's. */
function spent(
  actor: CoachingActor,
  answers: Map<string, Answer>,
  gone: Set<string>,
) {
  const left = new Map<Metric, boolean>();
  for (const [key, { subject: s }] of answers) {
    if (
      s.kind !== "play" ||
      s.side !== "us" ||
      (!actor.staff && s.about !== "me") ||
      s.observed !== isRisk(s.metric)
    )
      continue;
    left.set(s.metric, !!left.get(s.metric) || !gone.has(key));
  }
  return [...left].flatMap(([metric, some]) => (some ? [] : [metric]));
}

const nothing = (): RateData => ({
  mine: {},
  last: { drills: [], topics: [] },
  first: { drills: [], topics: [] },
});

/** This viewer's own ratings of these answers. */
export function ratingsFor(
  sql: Sql,
  actor: CoachingActor,
  answers: Map<string, Answer>,
): RateData {
  const rows = rowsOf(sql, actor);
  const mine: RateData["mine"] = {};
  for (const [key, [row]] of matched(answers, rows))
    if (row) mine[key] = shownRating(row);
  const of = (wanted: Row[]) => ({
    drills: new Set(
      wanted.flatMap(({ subject: s }) => (s.kind === "step" ? [s.drill] : [])),
    ),
    topics: new Set(wanted.flatMap(({ subject }) => topicOf(subject) ?? [])),
  });
  const last = of(
    rows.filter((r) => r.reason === "notUseful" && r.at > actor.now - LAST),
  );
  for (const topic of spent(actor, answers, goneOf(answers, mine)))
    last.topics.add(topic);
  const first = of(rows.filter((r) => r.verdict === "up"));
  return ordered(sql, {
    mine,
    last: { drills: [...last.drills], topics: [...last.topics] },
    first: {
      drills: [...first.drills].filter((d) => !last.drills.has(d)),
      topics: [...first.topics].filter((t) => !last.topics.has(t)),
    },
  });
}

/** With the server's order, less what the viewer's own ratings already place. */
function ordered(sql: Sql, rate: RateData): RateData {
  const order = serverOrder(sql);
  if (!order) return rate;
  const not = (moves: object, own: string[]) =>
    Object.fromEntries(
      Object.entries(moves).filter(([item]) => !own.includes(item)),
    );
  return {
    ...rate,
    order: {
      drills: not(order.drills, [...rate.last.drills, ...rate.first.drills]),
      topics: not(order.topics, [...rate.last.topics, ...rate.first.topics]),
    },
  };
}

/**
 * The film's reads as this viewer's ratings leave them: the same counts, with their own refused plays marked and at the
 * end of their game, and the topics they put last at the end of each list. Opponents' habits keep the order they were
 * read in, because what a Captain may pin goes by it. While a press is answered, the answer it is on moves nothing.
 */
export function ratedReport(
  sql: Sql,
  actor: CoachingActor,
  data: Pick<HoneData, "plus">,
  report: Evidence,
  kept?: Kept,
): { report: Evidence; rate?: RateData; mark(finding: Finding): Finding } {
  const asRead = { report, mark: (f: Finding) => f };
  if (
    !mayRate(sql, actor, data) ||
    (!rowsOf(sql, actor).length && !serverOrder(sql))
  )
    return asRead;
  const answers = new Map<string, Answer>();
  plays(sql, actor, report, answers);
  const rate = ratingsFor(sql, actor, answers);
  const gone = goneOf(answers, rate.mine);
  if (kept) {
    const topic = topicOf(kept.subject);
    rate.last.topics = rate.last.topics.filter((t) => t !== topic);
    gone.delete(kept.key);
  }
  const isGone = (c: ClipMarker) => !!c.rate && gone.has(c.rate);
  const mark = (f: Finding): Finding => ({
    ...f,
    games: f.games.map((g) =>
      g.clips.some(isGone)
        ? {
            ...g,
            clips: [
              ...g.clips.filter((c) => !isGone(c)),
              ...g.clips
                .filter(isGone)
                .map((c) => ({ ...c, out: true as const })),
            ],
          }
        : g,
    ),
  });
  const list = (findings: Finding[]) =>
    moved(findings.map(mark), (f) => f.key, rate.order?.topics).sort(
      lastly(rate.last.topics),
    );
  return {
    rate,
    mark,
    report: {
      ...report,
      ...(rate.last.topics.length && { last: rate.last.topics }),
      personal: list(report.personal),
      team: list(report.team),
      ...(report.group && { group: list(report.group) }),
      players: report.players.map((p) => ({
        ...p,
        findings: p.findings.map(mark),
      })),
      matchups: report.matchups.map((m) => ({
        ...m,
        findings: m.findings.map(mark),
        units: m.units.map((u) => ({ ...u, findings: u.findings.map(mark) })),
      })),
    },
  };
}

/** The ratings for a whole view. Nothing where this viewer rates nothing. */
export function viewRatings(
  sql: Sql,
  actor: CoachingActor,
  data: HoneData,
): RateData | undefined {
  if (!mayRate(sql, actor, data)) return;
  // Most people have rated nothing: they get it without a look at every answer.
  if (!rowsOf(sql, actor).length) return ordered(sql, nothing());
  return ratingsFor(sql, actor, answersOf(sql, actor, data));
}

/** The text of a comment as it is kept. Its length is checked after, and never cut. */
const clean = (comment: string) =>
  comment
    .normalize("NFC")
    .replace(/\r\n?|[\u0085\u2028\u2029]/g, "\n")
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/ *(?!\n)\p{Cc}(?: |(?!\n)\p{Cc})*/gu, " ")
    .trim();

/** Whether a thumb down on this answer may have this reason. */
export function allowed(subject: Subject, reason: Reason) {
  if (reason === "notMe")
    return (
      (subject.kind === "play" && subject.about === "me") ||
      (subject.kind === "review" && subject.who === "me")
    );
  return REASONS[subject.kind].includes(reason);
}

/** What a page may send, and nothing beside it. */
export function ratingWrite(
  body: Record<string, unknown>,
): RatingWrite | undefined {
  const { team, subject, verdict, reason, comment, ...unknown } = body;
  if (
    Object.keys(unknown).length ||
    typeof team !== "string" ||
    typeof subject !== "string" ||
    !subject ||
    subject.length > 200 ||
    (verdict !== "up" && verdict !== "down" && verdict !== null) ||
    (reason !== undefined &&
      reason !== null &&
      !Object.values(REASONS).some((list) =>
        (list as unknown[]).includes(reason),
      )) ||
    (comment !== undefined && typeof comment !== "string")
  )
    return;
  return body as RatingWrite;
}

/**
 * Leaves the rating of one answer as `change` says it, whatever stood there. Call it in a transaction with a view made
 * in it, so that a right lost a second ago counts. A message is for the reader, and never has their comment in it.
 */
export function rate(
  sql: Sql,
  actor: CoachingActor,
  data: HoneData,
  key: string,
  change: RatingChange,
): { rating: Rating | null } | { gone: true } | { bad: string; wait?: number } {
  const wait = pressWait(sql, actor.userId, actor.now);
  if (wait) return { bad: tryIn(wait * 1000), wait };
  const answers = answersOf(sql, actor, data);
  const answer = answers.get(key);
  if (!answer || !actor.personId) return { gone: true };
  const { subject } = answer;
  const { verdict } = change;
  const rows = rowsOf(sql, actor);
  // Two readings of a play may each have left a row. One answer has one rating, so all of them end here.
  const mine = matched(answers, rows).get(key) ?? [];
  const drop = (but?: unknown) => {
    for (const { id } of mine)
      if (id !== but) sql.exec("DELETE FROM hone_ratings WHERE id=?", id);
  };
  if (verdict === null) {
    if (change.reason || change.comment) return { bad: "Choose a thumb." };
    drop();
    return { rating: null };
  }
  const comment =
    change.comment === undefined ? undefined : clean(change.comment);
  if (comment && [...comment].length > COMMENT)
    return { bad: `Keep it to ${counted(COMMENT, "character")}.` };
  if (change.reason && (verdict === "up" || !allowed(subject, change.reason)))
    return { bad: "Choose another reason." };
  const [was] = mine;
  if (!was && rows.length >= MOST)
    return { bad: "Take back an older rating first." };
  const same = was?.verdict === verdict ? was : undefined;
  const next = {
    verdict,
    reason:
      change.reason === undefined ? (same?.reason ?? null) : change.reason,
    comment: comment === undefined ? (same?.comment ?? null) : comment || null,
  };
  if (same && same.reason === next.reason && same.comment === next.comment)
    return { rating: shownRating(same) };
  // With its comment unchanged the row is written over, not removed: what was made of the comment stays.
  drop(next.comment === was?.comment ? was?.id : undefined);
  const facts = lasting(subject);
  const film = subject.kind === "play" ? subject : undefined;
  sql.exec(
    `INSERT OR REPLACE INTO hone_ratings(id,team_id,person_id,kind,game,key,fixture,second,number,subject,verdict,reason,comment,said,role,maker,made,films,first,at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    was?.id ?? crypto.randomUUID(),
    actor.teamId,
    actor.personId,
    subject.kind,
    facts.game,
    facts.key,
    film?.fixture ?? null,
    film?.at ?? null,
    film?.number ?? null,
    JSON.stringify(subject),
    next.verdict,
    next.reason,
    next.comment,
    [...answer.said().trim()].slice(0, SAID).join(""),
    actor.admin ? "coach" : actor.staff ? "captain" : "player",
    answer.maker,
    JSON.stringify(answer.made()),
    // What stays was said about the films before, today's or not: with any of them it goes.
    JSON.stringify([
      ...new Set([...(same?.films ?? []), ...(answer.films?.() ?? [])]),
    ]),
    was?.first ?? actor.now,
    actor.now,
  );
  return { rating: shownRating(next) };
}
