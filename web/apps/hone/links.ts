import { keyOf } from "../../../src/team/coaching/report-key";
import { isMetric } from "../../../src/team/coaching/topics";
import type { HoneData } from "../../../src/team/coaching/view";
import type { Search } from "../../router";
import { drillBookmark } from "./bookmark";
import type { Visit } from "./data";
import type { FilmExample, Page, Subject } from "./review/model";

// This choice scopes a visit to already authorized film. It must not run
// the position change that replaces a player's practice plan.
export function viewPosition(
  visit: Visit,
  data?: Pick<HoneData, "replays">,
): Visit["role"] {
  const { page, detail, game } = visit;
  if (page === "goalies") return "goalie";
  if (page === "ice" || page === "scrimmages") return "skater";
  if (page === "replays" && game) {
    const film = data?.replays?.find((r) => r.id === game);
    if (film?.kind === "scrimmage" || film?.sessionId) return "skater";
  }
  return (
    visit.role ??
    (detail === "goalie" || detail === "skater" ? detail : undefined)
  );
}

function reviewPage({ page }: Visit) {
  return (
    page === "findings" ||
    page === "coaching" ||
    page === "review" ||
    page === "focus" ||
    page === "team" ||
    page === "replays" ||
    page === "scrimmages" ||
    page === "ice"
  );
}

export function reviewTarget(from: Visit, to: Visit): Visit {
  if (!reviewPage(from) || !reviewPage(to) || viewPosition(to)) return to;
  const role = viewPosition(from);
  return role ? { ...to, role } : to;
}

/** A film link identifies an observation in the reader's own response.
 * Never put names, a roster, a clip URL or a playback request in history. */
function filmSubject(subject: Subject) {
  switch (subject.kind) {
    case "personal":
      return "personal";
    case "team":
      return subject.group ? "group" : "team";
    case "player":
      return `player-${keyOf(subject.id)}`;
    case "scout":
      return [
        "scout",
        keyOf(subject.id),
        subject.group ? "group" : subject.direct ? "direct" : "all",
        subject.goalie ? "goalie" : "skater",
      ].join("-");
    case "matchup":
      return `match-${keyOf([subject.id, subject.unit])}`;
  }
}

function filmSubjects(data: HoneData, staff: boolean): Subject[] {
  const evidence = data.evidence;
  const subjects: Subject[] = [{ kind: "team" }, { kind: "team", group: true }];
  if (!staff) subjects.push({ kind: "personal" });
  if (!evidence) return subjects;
  for (const { id } of evidence.scouts) {
    for (const goalie of [true, undefined] as const) {
      subjects.push({ kind: "scout", id, group: true, goalie });
      if (staff)
        subjects.push(
          { kind: "scout", id, goalie },
          { kind: "scout", id, direct: true, goalie },
        );
    }
  }
  if (staff) {
    for (const { id } of evidence.players)
      subjects.push({ kind: "player", id });
    for (const { id, units } of evidence.matchups) {
      subjects.push({ kind: "matchup", id });
      for (const { players } of units)
        subjects.push({ kind: "matchup", id, unit: players });
    }
  }
  return subjects;
}

export function filmLink(
  data: HoneData,
  staff: boolean,
  visit: Visit,
): FilmExample | undefined {
  if (!data.hone || !data.plus || !visit.film || !isMetric(visit.detail))
    return;
  const matches = filmSubjects(data, staff).filter(
    (s) => filmSubject(s) === visit.film,
  );
  const subject = matches.length === 1 && matches[0];
  if (subject)
    return { name: "film", subject, game: visit.game, key: visit.detail };
}

export function reviewLink(page: Page): Visit {
  switch (page.name) {
    case "film":
      return { page: "review", example: page };
    case "meeting":
      return { page: "scouting", game: page.game };
    case "match":
    case "opponent":
      return {
        page: page.name === "match" ? "matchups" : "scouting",
        detail:
          keyOf(page.id) +
          (page.key
            ? `.${page.key}`
            : page.name === "opponent" && page.habits
              ? ".habits"
              : ""),
        game: page.game,
      };
    case "prep":
      return { page: "prep", phase: page.phase, detail: page.key ?? undefined };
    case "team":
      return { page: "team", game: page.game, detail: page.key ?? undefined };
    case "review":
      return {
        page: "review",
        player: page.player,
        game: page.game,
        move: page.move,
      };
    default:
      return { page: page.name, game: page.game };
  }
}

export function honeEntry(
  {
    section,
    game,
    player,
    detail,
    replay,
    perspective,
    subject,
    topic,
    spacing,
    teamNote,
    phase,
    move,
    role,
    lesson,
  }: Search,
  hash = "",
): Visit {
  // A saved selector is only an opaque key in this viewer's current set.
  const choices = {
    ...(spacing && /^[a-f0-9]{16}$/.test(spacing) && { spacing }),
    ...(teamNote && /^[a-f0-9]{16}$/.test(teamNote) && { teamNote }),
  };
  const observed = choices.spacing || choices.teamNote;
  const view =
    role === "goalie" || role === "skater" ? ({ role } as const) : {};
  const skating =
    move === "wide" || move === "through" || move === "inside"
      ? ({ move } as const)
      : {};
  switch (section) {
    case "camera":
      if (game && detail === undefined) return { page: section, game };
      if (game === undefined && detail && /^[a-f0-9]{32}$/.test(detail))
        return { page: section, detail };
      return { page: "hub" };
    case "example":
      return { page: section, game, detail };
    case "film":
      return { page: "review", game, detail, film: subject ?? "", ...view };
    case "focus": {
      // Only a plain, dated example carries a recording. A team cue, recap,
      // player page or playback cursor has its own independent game context.
      const dated =
        detail && detail !== "team" && detail !== "recap" && !player && !replay;
      return { page: section, detail, ...view, ...(dated && game && { game }) };
    }
    case "ice":
      return { page: section, detail };
    case "scrimmages":
    case "replays":
      return {
        page: section,
        ...view,
        game,
        detail,
        ...(section === "scrimmages" && lesson && { lesson }),
        ...(perspective === "player" && { playerView: true }),
        ...(game &&
        replay &&
        /^\d{1,5}(?:\.\d{1,9})?$/.test(replay) &&
        Number(replay) <= 14400
          ? { at: Number(replay) }
          : {}),
      };
    case "review":
    case "players":
      return {
        page: section,
        ...(section === "review" && view),
        game,
        player,
        ...skating,
        ...(observed && { filters: choices }),
      };
    case "team":
      return {
        page: section,
        ...view,
        game,
        ...(isMetric(detail) && { detail }),
        ...(choices.teamNote && { filters: { teamNote: choices.teamNote } }),
      };
    case "scouting":
    case "matchups":
      // A message names the opponent itself, and is about how they play.
      if (section === "scouting" && detail?.startsWith("["))
        return { page: section, detail: `${keyOf(detail)}.habits` };
      // A saved report has its own club selector. Drop unrelated drill setups.
      return detail && /^[a-f0-9]{16}(?:\.|$)/.test(detail)
        ? { page: section, game, detail }
        : { page: section, game };
    case "goalies":
    case "findings":
    case "coaching":
    case "watch":
      return {
        page: section,
        ...((section === "findings" || section === "coaching") && view),
        detail,
        ...skating,
        ...((subject || game || topic || observed) && {
          filters: { subject, game, topic, ...choices },
        }),
      };
    case "onice":
    case "path":
    case "away":
    case "sessions":
      return {
        page: section,
        detail,
        ...((role === "goalie" || role === "skater") && { role }),
      };
    case "library":
      return (
        drillBookmark(hash) ??
        (detail === "goalie" ? { page: section, detail } : { page: section })
      );
    case "prep": {
      const index = ["before", "bench", "after"].indexOf(phase ?? "");
      return {
        page: section,
        ...(index >= 0 && { phase: index }),
        ...(isMetric(detail) && { detail }),
      };
    }
    case "plan":
      return { page: section, ...(role === "goalie" && { role }) };
    case "basics":
    case "log":
    case "shared":
    case "privacy":
    case "development":
      return { page: section };
    case "video":
      return detail === "scouting"
        ? { page: section, detail }
        : { page: section, game };
    default:
      return section && /^\d{1,9}$/.test(section)
        ? { page: Number(section), detail }
        : { page: "hub" };
  }
}

/** Only page selectors travel between browsers. The router adds the
 * authorized server and team and rewrites the path for the current host. */
export function honeSearch(visit: Visit): Search {
  const { page, example, filters, detail, at, phase } = visit;
  // Sharing a timed skate opens the plan. Only Start can run the timer.
  if (page === "skate") return { section: "plan" };
  if (example || visit.film)
    return {
      section: "film",
      subject: example ? filmSubject(example.subject) : visit.film,
      detail: example?.key ?? detail,
      game: example?.game ?? visit.game,
      ...(visit.role && { role: visit.role }),
    };
  const subject = filters?.subject;
  return {
    section: page === "hub" ? undefined : String(page),
    detail,
    game: visit.game ?? filters?.game,
    player: visit.player,
    move: visit.move,
    replay: at === undefined ? undefined : String(Number(at.toFixed(6))),
    perspective: visit.playerView ? "player" : undefined,
    subject: subject?.startsWith("scout-")
      ? `club-${keyOf(subject.slice(6))}`
      : subject,
    topic: filters?.topic,
    spacing: filters?.spacing,
    teamNote: filters?.teamNote,
    phase:
      phase === undefined ? undefined : ["before", "bench", "after"][phase],
    role: visit.role,
    lesson: visit.resource ? keyOf(visit.resource) : visit.lesson,
  };
}
