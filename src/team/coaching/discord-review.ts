import { ALL_DATES, counted, REVIEWS, watchClip } from "../../copy";
import { dayLabel } from "../../core/game-clock";
import { row as buttonRow, pick, press, text, view } from "../../discord/parts";
import { answerTo, idOf } from "../../discord/views/private";
import { escapeMarkdown, escapeText } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import type { MessageRows } from "../../protocol";
import { filmClock, filmFacts } from "../film-facts";
import type { Film } from "../film-types";
import { leagueOnly } from "../night-goals";
import { resultLineOf } from "../result";
import { gameStats } from "../stats";
import { check, keyOf, row, type Training } from "./discord-controls";
import { focusOptions, gameCues, reviewPractice } from "./discord-focus";
import { drillLinks, observation, prep, scouting } from "./discord-game";
import { observationButtons } from "./discord-observations";
import { rateRow } from "./discord-rate";
import { evenings, reportHalf } from "./evening";
import { printed } from "./ice-prints";
import { spacingCues, spacingReview } from "./position-review";
import { profiles } from "./practice-reads";
import { reviewKey } from "./rating-types";
import {
  comparisonGames,
  forGame,
  gameDates,
  groupFindings,
  sampleLabel,
  teachingSetup,
  unitOf,
} from "./reads";
import { printKey, printLabel, validColor } from "./replay-print";
import { overallReview } from "./review-coach";
import { personalSession, reviewHistory } from "./review-summary";
import { teamExamples } from "./scrimmage-review";
import { scrimmageKey } from "./scrimmage-types";
import { skatingReview } from "./skating-review";
import { sampleTime } from "./time";
import { firstSentence, happened, happenedAlone, playPicture } from "./told";
import { type Finding, topics } from "./topics";
import type { Recap } from "./view";

const SUPPRESS_EMBEDS = 1 << 2;

export function discordFilmFacts(
  review: Film,
  chart?: ReturnType<Training["open"]>,
  myNumber?: number,
  // The player's own shifts in seconds, where the film's record tells them: they stand for the report's.
  own?: number[],
) {
  const film = filmFacts(review, myNumber);
  const { zones, overlaps } = film;
  const total = own?.reduce((sum, seconds) => sum + seconds, 0) ?? 0;
  const { ice, average, longest } = own
    ? {
        ice: filmClock(total),
        average: own.length > 1 ? filmClock(total / own.length) : undefined,
        longest: filmClock(Math.max(...own)),
      }
    : film;
  const shiftSeconds = own ?? review.shiftSeconds;
  const estimated = own ? 0 : review.estimatedEdges;
  const clock = [
    review.role === "goalie"
      ? `${ice} in net`
      : `${ice} ${own ? "on the ice" : "on ice"}`,
  ];
  if (review.role === "skater")
    clock.push(counted(own?.length ?? review.shifts, "shift"));
  if (average) clock.push(`${average} average`);
  if (longest) clock.push(`${longest} longest`);
  const lines = [clock.join(", ")];
  if (
    review.role === "skater" &&
    shiftSeconds?.length &&
    shiftSeconds.length <= 6 &&
    shiftSeconds.length > 1
  )
    lines.push(`**Shift lengths**: ${shiftSeconds.map(filmClock).join(", ")}`);
  if (review.role === "skater" && estimated)
    lines.push(
      estimated === 1
        ? "1 estimated start or end"
        : `${estimated} estimated starts or ends`,
    );
  if (zones.length)
    lines.push(
      `**Zone time**: ${zones.map((z) => `${z.label} ${z.percent}%`).join(", ")}`,
    );
  if (overlaps.length)
    lines.push(
      `**Shared ice**: ${overlaps
        .slice(0, 2)
        .map((p) => `#${p.number} for ${p.time}`)
        .join(", ")}`,
    );
  return { lines, chart, flags: chart ? SUPPRESS_EMBEDS : 0 };
}

function recapLines(
  review: Recap,
  facts: string[],
  skating?: ReturnType<typeof skatingReview>,
) {
  const { plan, official, role, number, goalsFor, goalsAgainst } = review;
  return [
    official
      ? `${textEmoji("stats")} Official: ${
          official.goalie
            ? `${counted(official.saves, "save")}, ${counted(official.goalsAgainst, "goal")} against`
            : `${counted(official.goals, "goal")}, ${counted(official.assists, "assist")}`
        }`
      : "",
    `**On ice**: ${role === "goalie" ? "Goalie" : "Skater"} #${number}, ${goalsFor} for, ${goalsAgainst} against`,
    ...facts,
    ...(skating
      ? [
          `**${skating.cue.title}**, ${skating.summary}`,
          `**What to watch**: ${skating.cue.question}`,
          `**Next shift**: ${skating.cue.next}`,
        ]
      : [
          plan.strength,
          `**Before** ${escapeMarkdown(plan.before)}`,
          `**During** ${plan.during}`,
          `**After** ${plan.after}`,
          `**Track** ${plan.measure}`,
        ]),
  ];
}

function history(c: Training) {
  const { evidence, last, learning } = c.data;
  const recaps = c.staff
    ? []
    : (reviewHistory(c.data, false)?.filter(
        (r) => r.personId === c.actor.personId,
      ) ?? []);
  // A scrimmage the archive also holds is one date, the game's own.
  const evening = evenings(c.data, c.zone());
  // Keep dated team replay access even if all the decisions were personal.
  const dates = [
    ...new Map(
      gameDates(
        (c.staff ? evidence?.team : evidence?.personal) ?? [],
        recaps,
      ).map((d) => [evening.id(d.id), { ...d, id: evening.id(d.id) }]),
    ).values(),
  ];
  if (c.staff)
    for (const s of c.data.scrimmages?.sessions ?? []) {
      const id = evening.id(scrimmageKey(s.date));
      if (!dates.some((d) => d.id === id))
        dates.push({ id, at: s.startsAt, title: "Scrimmage" });
    }
  const overall = !c.staff && dates.length > 1;
  // A player may have chosen a team decision privately. The comparison
  // belongs to that fixture, without creating an individual observation.
  const latest = !c.staff && learning?.personal?.latest;
  if (latest && !dates.some((d) => d.id === latest.game))
    dates.push({ id: latest.game, title: latest.title, at: latest.startsAt });
  if (last && learning?.recap && !dates.some((d) => d.id === last.id)) {
    dates.push({ id: last.id, title: last.title, at: last.startsAt });
  }
  dates.sort((a, b) => b.at - a.at);
  return { recaps, dates, overall, evening };
}

export function reviewButton(c: Training) {
  if (!c.data.hone || !c.data.plus || !c.data.evidence) return;
  if (c.staff) return c.button("review", "Reviews");
  const { dates, overall } = history(c);
  if (dates.length)
    return c.button("review", "Reviews", overall ? "overall" : "");
}

function games(
  c: Training,
  dates: ReturnType<typeof history>["dates"],
  start: number,
  current?: string,
) {
  return c.select(
    "review",
    "Pick a game",
    dates.slice(start, start + 25).map((d) => ({
      label: d.title || "Game",
      value: keyOf(d.id),
      description: dayLabel(d.at, Date.now() / 1000),
      default: d.id === current,
    })),
    c.staff ? "" : c.practice.position,
  );
}

function reviewLinks(c: Training) {
  const role = c.practice.position;
  if (c.staff || !role) return [];
  const rows: MessageRows = [];
  const buttons = c.switchReviews();
  if (role === "skater") {
    if (c.data.scrimmages?.sessions.length)
      buttons.push(c.button("scrimmages", "Scrimmages"));
    const replays = c.data.replays ?? [];
    const ice = replays.filter((r) => r.sessionId);
    if (!c.actor.review && ice.length) {
      // A matched jersey can open film even without a graded decision.
      // Keep it out of both the game counts and the review date picker.
      const sessions = ice.flatMap((r) =>
        r.sessionId && printed(r.myNumber) && validColor(r.myColor)
          ? [
              {
                value: r.sessionId,
                label: r.opponent,
                description: `${dayLabel(r.startsAt, Date.now() / 1000)}, ${printLabel(printKey(r.myNumber, r.myColor))}`,
              },
            ]
          : [],
      );
      if (sessions.length)
        rows.push(
          c.select("ice-session", "My open ice", sessions.slice(0, 25)),
        );
      if (sessions.length !== ice.length || sessions.length > 25)
        buttons.push(c.button("ice", "Open ice"));
    }
    if (replays.some((r) => r.kind === "scrimmage" || r.sessionId))
      buttons.push(c.allFilm());
  }
  buttons.push(
    c.open(role === "skater" ? "Skater reviews" : "Goalie reviews", {
      findings: role,
    }),
  );
  return [...rows, row(...buttons)];
}

/** The clips of one game behind these findings, each once, in the order played. */
function gameClips(findings: Finding[], game: string) {
  const taken = new Set<string>();
  return findings
    .flatMap((finding) =>
      (finding.games.find((g) => g.id === game)?.clips ?? []).flatMap(
        (clip) => {
          if (taken.has(clip.id)) return [];
          taken.add(clip.id);
          return [{ finding, clip }];
        },
      ),
    )
    .sort((a, b) => a.clip.at - b.clip.at);
}

/** How many clips of their own the player's newest reviewed game holds, and its day. */
export function latestClips(c: Training) {
  if (c.staff || !c.data.evidence || !reviewButton(c)) return;
  const [date] = history(c).dates;
  if (!date) return;
  const clips = gameClips(c.data.evidence.personal, date.id);
  const [first] = clips;
  if (!first) return;
  const recent = c.data.now - date.at < 7 * 86_400;
  return {
    count: clips.length,
    day: recent ? c.weekday(date.at) : c.day(date.at),
    picture: clipFace(c, first.finding, date.id, first.clip.id),
  };
}

type ClipScreen = {
  dates: ReturnType<typeof history>["dates"];
  date: ReturnType<typeof history>["dates"][number];
  index: number;
  focus: Finding;
  scoped: Finding[];
  /** The side the game select and the clip select come back to, "goalie.". */
  prefix: string;
  version?: string;
  overall: boolean;
  drills: MessageRows;
  focusButton?: string;
};

/** One clip of one game: what happened, the film, and the ways to the rest. */
function clipScreen(c: Training, given: ClipScreen) {
  const { dates, date, scoped, prefix, version, index } = given;
  const game = keyOf(date.id);
  const clips = gameClips(scoped, date.id);
  // The chosen clip; at first, the first one of the finding to work on.
  const chosen = !!c.value && !!c.context.target.action?.endsWith("-clip");
  const at = chosen
    ? clips.findIndex((x) => keyOf(x.clip.id) === c.value)
    : Math.max(
        0,
        clips.findIndex((x) => x.finding.key === given.focus.key),
      );
  check(!chosen || at >= 0, "Review unavailable.");
  const one = clips[at];
  const finding = one?.finding ?? given.focus;
  const topic = topics[finding.key];
  const clip = one?.clip;
  // A clip with no film to replay opens the game's review.
  const link = (
    clip?.reel && clip.replay
      ? c.open(watchClip(filmClock(Math.floor(clip.replay.start))), {
          reel: clip.reel,
          replay: Math.floor(clip.replay.start),
        })
      : c.open(REVIEWS, "review", date.id)
  ) as { url: string };
  const sheet = gameStats(leagueOnly(c.sql), date.id);
  const buttons = [
    press("watch", link.url),
    ...(sheet.skaters.length + sheet.goalies.length
      ? [press("stats", `tm:game:${date.id}:game-stats`)]
      : []),
    ...(version
      ? [c.button("mismatch", "Not my number", `${game}.${keyOf(version)}`)]
      : []),
  ];
  const from = Math.floor(index / 25) * 25;
  const [newer, older] = [dates[from - 25], dates[from + 25]];
  const focused = given.focusButton?.split(":").at(-1);
  const more = [
    { label: "Game notes", value: `report:${prefix}${game}` },
    ...(focused
      ? [{ label: "My focus", value: `focus:${focused}` }]
      : !c.actor.review && focusOptions(c).cards.length
        ? [{ label: "My focus", value: "focus" }]
        : []),
    { label: "My plan", value: "plan" },
    ...given.drills.flatMap((menu) =>
      menu.components.flatMap((select) =>
        "options" in select
          ? (select.options ?? []).map((option) => ({
              label: "Practice a drill",
              value: `practice:${option.value}`,
              note: option.label,
            }))
          : [],
      ),
    ),
    ...(given.overall
      ? [{ label: ALL_DATES, value: `reviews:${prefix}overall` }]
      : []),
    ...(newer
      ? [{ label: "Newer games", value: `reviews:${prefix}${keyOf(newer.id)}` }]
      : []),
    ...(older
      ? [{ label: "Older games", value: `reviews:${prefix}${keyOf(older.id)}` }]
      : []),
    ...c.switchReviews().map((button) => {
      const { label, custom_id } = button as {
        label: string;
        custom_id: string;
      };
      return { label, value: `reviews:${custom_id.split(":").at(-1)}` };
    }),
  ];
  const picture = clipFace(c, finding, date.id, clip?.id);
  return answerTo(
    c.context,
    view({
      ...(picture && { picture }),
      body: [
        text(
          `### ${clip ? happenedAlone(finding.key, clip.matched) : topic.name}\n${firstSentence(topic.action)}`,
        ),
        ...rateRow(c, clip?.rate, prefix.charAt(0)),
        buttonRow(buttons as never),
        ...(clips.length > 1
          ? [
              pick(
                c.id("clip", `${prefix}${game}`),
                "Pick a clip",
                clips.slice(0, 25).map((x, n) => ({
                  label: `${n + 1} of ${clips.length}: ${happened(x.finding.key, x.clip.matched)}`,
                  value: keyOf(x.clip.id),
                })),
                clip && keyOf(clip.id),
              ),
            ]
          : []),
        ...(dates.length > 1
          ? [
              c.select(
                "review",
                "Pick a game",
                dates.slice(from, from + 25).map((d) => {
                  const count = gameClips(
                    c.data.evidence?.personal ?? [],
                    d.id,
                  ).length;
                  return {
                    // As drawn: "Thu, Dec 17 vs Northshore".
                    label: `${c.day(d.at)}${
                      d.title && d.title !== "Scrimmage"
                        ? ` vs ${d.title}`
                        : `, ${d.title === "Scrimmage" ? "scrimmage" : "game"}`
                    }`,
                    value: keyOf(d.id),
                    ...(count && { description: counted(count, "clip") }),
                    default: d.id === date.id,
                  };
                }),
                prefix,
              ),
            ]
          : []),
        pick(c.id("more"), "More", more),
      ],
      ways: [press("back", c.id()), press("next", idOf(c.context, "next"))],
    }),
  );
}

function review(c: Training, action: string) {
  const correcting = action === "mismatch" || action === "dispute";
  const [first, second, extra] = c.arg.split(".");
  const requested =
    first === "skater" || first === "goalie" ? first : undefined;
  const selected = requested ? second : first;
  const asked = action === "review" ? (c.value ?? selected) : selected;
  // "Reviews" on a scrimmage, and older messages, ask for the archive's key.
  const canonical = () => {
    const evening = evenings(c.data, c.zone());
    const archived = c.data.scrimmages?.sessions.find(
      (s) => keyOf(scrimmageKey(s.date)) === asked,
    );
    return archived ? keyOf(evening.id(scrimmageKey(archived.date))) : asked;
  };
  if (requested) {
    const values = c.context.i.data?.values;
    check(
      !correcting &&
        extra === undefined &&
        (!values || (values.length === 1 && c.value)) &&
        (action === "finding" || action === "clip"
          ? second && c.value
          : second === undefined || (second && !values)),
      "Review unavailable.",
    );
    c.reviewAs(requested);
  } else if (!c.staff && c.practice.position) {
    // Stats, scrimmage links and both correction steps identify a game or
    // chart. Resolve the date before checking ownership and the exact version.
    const key = canonical();
    if (
      key &&
      key !== "overall" &&
      !(
        correcting && c.data.scrimmages?.sessions.some((s) => s.date === key)
      ) &&
      !history(c).dates.some((d) => keyOf(d.id) === key)
    ) {
      const other = c.practice.position === "skater" ? "goalie" : "skater";
      if (c.hasReview(other)) c.reviewAs(other);
    }
  }
  const { evidence } = c.data;
  check(c.data.hone && c.data.plus && evidence, "Review unavailable.");
  const source = c.staff ? groupFindings(evidence) : evidence.personal;
  const { recaps, dates, overall, evening } = history(c);
  const key = canonical();
  const role = c.staff ? undefined : c.practice.position;
  const title =
    role && c.switchReviews().length
      ? `${role === "goalie" ? "Goalie" : "Skater"} reviews`
      : "Reviews";
  const prefix = role ? `${role}.` : "";
  // Only the player's private menu offers the multi-game view. Bookmarks,
  // saved cues and corrections keep their original game.
  if (
    action === "review" &&
    (key === "overall" || (requested && !key && overall))
  ) {
    const result = overall ? overallReview(source, recaps, c) : undefined;
    if (!result?.advice)
      return c.page(title, ["Review unavailable"], [row(c.home, c.plan)]);
    const advice = c.kept?.advice ?? result.advice;
    const { notes, next, goalie, topic, drill } = advice;
    const example = result.skating?.first;
    const spacing = spacingReview(c, recaps)?.lead;
    return c.page(
      title,
      [
        ...notes.map((n) => `**${n.heading}**\n${n.text}`),
        spacing
          ? `**${spacingCues[spacing.kind].title}**\n${spacing.summary}`
          : "",
        `**${goalie ? "Next shot" : "Next shift"}**\n${next}`,
      ],
      [
        ...rateRow(c, reviewKey("all", "me", advice), role?.charAt(0)),
        games(c, dates, 0),
        ...drillLinks(
          c,
          topic ? [teachingSetup(topic)] : [],
          topic ? undefined : drill,
        ),
        row(
          ...(example
            ? [
                c.open(`Watch ${filmClock(Math.floor(example.route.at))}`, {
                  scrimmage: example.session.date,
                  number: example.route.number,
                  replay: example.route.at,
                }),
              ]
            : []),
          ...observationButtons(c, spacing?.matches[0]?.session),
          ...(!role ? [c.open("Full review", "review")] : []),
          c.home,
          c.plan,
        ),
        ...reviewLinks(c),
      ],
    );
  }
  const index = key ? dates.findIndex((d) => keyOf(d.id) === key) : 0;
  // A dated chart can outlive the recent recaps in Reviews.
  const chart = correcting
    ? c.data.scrimmages?.sessions.find((s) => s.date === key)
    : undefined;
  const date = chart
    ? { id: scrimmageKey(chart.date), title: "Scrimmage", at: chart.startsAt }
    : dates[index];
  if (!date && requested && action === "review" && !key) {
    // A team report or an archived recording is not a personal observation.
    const team = profiles(c.data, false, requested === "goalie").find(
      (p) => p.subject.kind === "team",
    );
    return c.page(
      title,
      [],
      [
        ...reviewLinks(c),
        row(
          ...(team
            ? [
                c.button(
                  "coaching",
                  "Reviews",
                  `${requested === "goalie" ? "g" : "s"}.${keyOf(team.subject)}`,
                ),
              ]
            : []),
          c.home,
        ),
      ],
    );
  }
  if (!date)
    return c.page(
      title,
      [key ? "Review unavailable" : "No reviews yet"],
      [row(c.home, c.plan)],
    );
  const game = keyOf(date.id);
  // The shifts of a pair stand under the archive's address.
  const recap =
    recaps.find((r) => r.gameId === date.id) ??
    recaps.find((r) => evening.id(r.gameId) === date.id);
  const scoped = forGame(source, date.id);
  const label = `${escapeMarkdown(date.title)}, ${c.when(date.at)}`;
  const half = reportHalf(date.id, evening.session(date.id), scoped.length > 0);
  const version = c.data.reviewVersions?.[half];
  if (correcting) {
    check(
      !c.staff &&
        !c.context.i.data?.values &&
        (chart ? chart.myNumber !== undefined : recap || scoped.length),
      "Review unavailable.",
    );
    // The server version binds the viewer, team, game and current evidence.
    // The hashed game key leaves only 23 characters for a regular review.
    check(
      version &&
        c.arg ===
          (chart ? `${chart.date}.${version}` : `${game}.${keyOf(version)}`),
      "Review changed. Open it again.",
    );
    const subject =
      chart?.myNumber !== undefined
        ? `${dayLabel(chart.startsAt, null)}, ${chart.date.slice(0, 4)}, ${printLabel(printKey(chart.myNumber, chart.myColor))}`
        : label;
    if (action === "dispute") {
      c.dispute(half);
      const remaining = reviewButton(c);
      return c.page(
        "Removed from your reviews",
        [subject],
        [
          row(
            ...(chart
              ? [c.button("scrim-date", "Back to scrimmage", chart.date)]
              : []),
            ...(remaining ? [remaining] : []),
            c.home,
          ),
        ],
      );
    }
    const back = chart
      ? c.button("scrim-jersey", "Keep it", `${chart.date}.${chart.myNumber}`)
      : c.button("review", "Keep it", prefix + game);
    return c.page(
      "Remove this review from you?",
      [
        subject,
        chart
          ? "This removes these shifts from your review. The team report stays."
          : "This removes your film findings for this game. Official results stay.",
      ],
      [row(c.button("dispute", "Remove it", c.arg, 4), back)],
    );
  }

  const saved = gameCues(c, date.id);
  const lines = [label, ...saved.lines];
  if (
    c.sql
      .exec(
        "SELECT 1 FROM games WHERE id=? AND team_id=? AND archived_at IS NULL",
        date.id,
        c.actor.teamId,
      )
      .toArray().length
  )
    lines.push(resultLineOf(c.sql, date.id) ?? "");
  // Only the same dated, confirmed jersey can link a recap to its shifts.
  const session = c.staff
    ? evening.session(date.id)
    : recap && personalSession(c, recap);
  const skating =
    session && recap && !scoped.length ? skatingReview(c, [recap]) : undefined;
  const jersey =
    session && !c.staff
      ? {
          scrimmage: session.date,
          number: session.myNumber,
        }
      : undefined;
  const facts =
    recap && discordFilmFacts(recap, jersey && c.open("Shift chart", jersey));
  if (recap && facts) lines.push(...recapLines(recap, facts.lines, skating));
  const film =
    session &&
    teamExamples(
      session,
      c.data.learning,
      c.staff ? undefined : session.myNumber,
    );
  if (film) {
    const { story, lead } = film;
    lines.push(`**Team film, ${story.score}**: ${escapeText(story.text)}`);
    if (lead?.card.scene) {
      const { card, jump, shift } = lead;
      lines.push(
        `**${filmClock(Math.floor(jump.at))}, ${escapeMarkdown(card.title)}**${shift !== undefined ? `, during your reported shift ${shift}` : ""}`,
        escapeMarkdown(lead.card.scene.read),
        `**Team cue**: ${escapeMarkdown(card.lesson.cue)}`,
      );
    }
  }
  const times = c.data.evidence?.times?.find((t) => t.id === date.id);
  const player = times?.players.find((p) => p.id === c.actor.personId);
  if (c.staff && times?.side && !times.practice)
    lines.push(
      "**Reviewed clips**: " +
        sampleTime(times.clock[times.side]) +
        " team control, " +
        sampleTime(times.clock[times.side === "home" ? "away" : "home"]) +
        " opponent control",
    );
  if (!c.staff && player)
    lines.push(
      "**Reviewed clips**: " +
        sampleTime(player.clock.elapsed) +
        (player.control ? `, ${sampleTime(player.control)} on puck` : ""),
    );
  const focus =
    action === "finding"
      ? scoped.find((f) => f.key === c.value)
      : (scoped.find((f) => f.key === saved.preferred) ?? scoped[0]);
  if (action === "finding") check(focus, "Finding unavailable.");
  if (focus) {
    const t = topics[focus.key];
    lines.push(
      observation(focus),
      t.observed,
      saved.shown.has(t.action) ? "" : t.action,
      t.more ?? "",
    );
    const overall = source.find((f) => f.key === focus.key);
    if (
      overall &&
      comparisonGames(overall).length > 1 &&
      comparisonGames(overall).some((g) => g.id === date.id)
    )
      lines.push(
        `Across ${sampleLabel(overall)}, ${overall.hits} of ${overall.seen} ${unitOf(overall.key, overall.seen)}`,
      );
  }
  if (!recap && !focus && !saved.lines.length && !film)
    lines.push("No clips from this game");
  const rows: MessageRows = [];
  const from = Math.floor(index / 25) * 25;
  if (dates.length > 1) rows.push(games(c, dates, from, date.id));
  if (scoped.length > 1)
    rows.push(
      c.select(
        "finding",
        "Pick a finding",
        scoped.map((f) => ({
          label: topics[f.key].name,
          value: f.key,
          description: `${f.hits} of ${f.seen} ${unitOf(f.key, f.seen)}`,
          default: f === focus,
        })),
        prefix + game,
      ),
    );
  const practice = reviewPractice(c, date.id, focus?.key);
  if (practice) saved.buttons.unshift(practice.button);
  const drills = drillLinks(
    c,
    [
      practice?.setup ?? (focus && teachingSetup(focus.key)),
      film?.lead?.card.lesson.ice,
      ...saved.setups,
    ],
    skating?.cue.drill ??
      (recap?.drill === practice?.setup.i ? undefined : recap?.drill),
  );
  // A player sees one clip at a time; the rest of the game is under "Game notes".
  if (!c.staff && focus && (action === "review" || action === "clip"))
    return clipScreen(c, {
      dates,
      date,
      index,
      focus,
      scoped,
      prefix,
      version,
      overall,
      drills,
      focusButton: (practice?.button as { custom_id?: string } | undefined)
        ?.custom_id,
    });
  check(action !== "clip", "Review unavailable.");
  rows.push(...drills);
  if (saved.buttons.length) rows.push(row(...saved.buttons));
  const nav = [];
  const previous = dates[from - 25],
    next = dates[from + 25];
  if (previous)
    nav.push(c.button("review", "Newer games", prefix + keyOf(previous.id)));
  if (next)
    nav.push(c.button("review", "Older games", prefix + keyOf(next.id)));
  if (!c.staff && version && (recap || scoped.length))
    nav.push(
      c.button("mismatch", "Not my number", `${game}.${keyOf(version)}`),
    );
  rows.push(row(...nav, c.home, c.plan));
  const links = [];
  if (overall) links.push(c.button("review", ALL_DATES, `${prefix}overall`));
  if (jersey)
    links.push(
      c.button("scrim-compare", "My shifts", `mine.${jersey.scrimmage}`),
    );
  if (film && c.staff) links.push(c.open("Full review", "team", date.id));
  else if (scoped.some((f) => f.games.some((g) => g.clips.length)) || recap)
    links.push(c.open("Full review", "review", date.id));
  links.push(...observationButtons(c, session));
  if (links.length) rows.push(row(...links));
  rows.push(...reviewLinks(c));
  const replay = c.data.replays?.find((r) => r.game === date.id);
  if (session) {
    const start = skating?.first.route.at;
    const at = film?.lead?.jump.at;
    rows.push(
      row(
        c.open("Watch replay", {
          scrimmage: session.date,
          ...(jersey && { number: jersey.number }),
          replay: 0,
        }),
        ...(jersey && start !== undefined
          ? [
              c.open(`Skating, ${filmClock(Math.floor(start))}`, {
                ...jersey,
                replay: start,
              }),
            ]
          : []),
        ...(at !== undefined
          ? [
              c.open(`Team, ${filmClock(Math.floor(at))}`, {
                scrimmage: session.date,
                replay: at,
              }),
            ]
          : []),
      ),
    );
  } else if (replay)
    rows.push(
      row(
        c.open("Watch replay", "replays", replay.id),
        ...(!c.staff && !c.actor.review && replay.sessionId
          ? [c.open("Open session", { ice: replay.sessionId })]
          : []),
      ),
    );
  if (facts?.chart) rows.push(row(facts.chart));
  const reply = c.page(title, lines, rows);
  reply.data.flags |= replay || session ? SUPPRESS_EMBEDS : (facts?.flags ?? 0);
  return c.pictured(reply, focus && clipFace(c, focus, date.id));
}

/** The topic's own play, the player's number on the sweater it teaches. */
function clipFace(c: Training, finding: Finding, game: string, only?: string) {
  const clips = finding.games.find((g) => g.id === game)?.clips ?? [];
  const clip = clips.find((x) => x.id === only) ?? clips[0];
  return playPicture(
    c.context.core,
    c.actor.teamId,
    finding.key,
    clip?.print?.number?.toString(),
  );
}

export function reviewAction(c: Training, action: string) {
  switch (action) {
    case "prep":
      return prep(c);
    case "scout":
      return scouting(c);
    case "review":
    case "finding":
    case "clip":
    case "report":
    case "mismatch":
    case "dispute":
      return review(c, action);
    default:
      return undefined;
  }
}
