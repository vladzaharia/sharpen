import { evenings } from "../../../src/team/coaching/evening";
import { keyOf } from "../../../src/team/coaching/report-key";
import { scrimmageKey } from "../../../src/team/coaching/scrimmage-types";
import { isMetric } from "../../../src/team/coaching/topics";
import type { HoneData } from "../../../src/team/coaching/view";
import type { Search } from "../../router";
import { drillBookmark } from "./bookmark";
import { clubZone } from "./club-zone";
import { opened, openedViews, type Visit } from "./data";
import type { FilmExample, Page, Subject } from "./review/model";

// This choice scopes a visit to already authorized film. It must not run
// the position change that replaces a player's practice plan.
export function viewPosition(
  visit: Visit,
  data?: Pick<HoneData, "evidence" | "replays" | "scrimmages">,
): Visit["role"] {
  const { page, detail, game } = visit;
  if (page === "goalies") return "goalie";
  if (page === "ice" || page === "scrimmages") return "skater";
  // An evening of the archive is a skater's, by either of its addresses.
  if (
    page === "date" &&
    game &&
    (game.startsWith("scrimmage-") ||
      (data && evenings(data, clubZone()).session(game)))
  )
    return visit.role ?? "skater";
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
    page === "date" ||
    page === "reviews" ||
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

const ownSubject = /^(personal$|team$|player-)/;

/** A scrimmage without a second to watch is its date. The number was its
 * jersey, and an empty one the whole team. */
function scrimmageDate({ game, detail, ...visit }: Visit): Visit {
  const [number] = detail?.match(/^\d{1,3}/) ?? [];
  return {
    page: "date",
    game: scrimmageKey(game ?? ""),
    ...(number && { player: number }),
    ...(detail === "" && { filters: { subject: "team" } }),
    ...(visit.lesson && { lesson: visit.lesson }),
    ...(visit.resource && { resource: visit.resource }),
  };
}

/** A visit that names a date opens the page of that date, whatever page it was
 * made for. Another club and a visit without a date keep their own. */
export function dated(visit: Visit): Visit {
  const { page, example, film, filters, detail, player, move } = visit;
  // An example is asked for by its clip, which is no game's name.
  if (page === "example") return visit;
  const game = example?.game ?? visit.game ?? filters?.game;
  const watch = example?.watch ?? visit.watch;
  if (!game) return visit;
  if (page === "scrimmages" && visit.at === undefined)
    return scrimmageDate(visit);
  const { spacing, teamNote } = filters ?? {};
  const open = (subject?: string, habit?: string, half?: "do"): Visit =>
    subject && !ownSubject.test(subject)
      ? visit
      : {
          page: "date",
          game,
          ...(isMetric(habit) && { detail: habit }),
          ...((subject || spacing || teamNote) && {
            filters: {
              ...(subject && { subject }),
              ...(spacing && { spacing }),
              ...(teamNote && { teamNote }),
            },
          }),
          ...(move && { move }),
          ...(half && { half }),
          ...(visit.role && { role: visit.role }),
          ...(watch && { watch }),
        };
  switch (page) {
    case "findings":
    case "watch":
      return open(filters?.subject, filters?.topic ?? detail);
    case "coaching":
      return open(filters?.subject, filters?.topic ?? detail, "do");
    case "goalies":
      return detail === "findings"
        ? { ...open(filters?.subject, filters?.topic), role: "goalie" }
        : visit;
    case "team":
      return open("team", detail);
    case "players":
      return player ? open(playerKey(player)) : visit;
    case "review":
      if (example) return open(filmSubject(example.subject), example.key);
      if (film !== undefined) return open(film || undefined, detail);
      return open(player && playerKey(player));
    default:
      return visit;
  }
}

/** A player stands in an address by a key, never by the id. */
const opaque = (player: string) =>
  /^[a-f0-9]{16}$/.test(player) ? player : keyOf(player);
const playerKey = (player: string) => `player-${opaque(player)}`;

/** A date asks for a jersey, which is a number, or for all of them. */
const JERSEY = /^(\d{1,3}|all)$/;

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

const position = ({ role }: Search) =>
  role === "goalie" || role === "skater" ? ({ role } as const) : {};

const skating = ({ move }: Search) =>
  move === "wide" || move === "through" || move === "inside"
    ? ({ move } as const)
    : {};

// A saved selector is only an opaque key in this viewer's current set.
const chosen = ({ spacing, teamNote }: Search) => ({
  ...(spacing && /^[a-f0-9]{16}$/.test(spacing) && { spacing }),
  ...(teamNote && /^[a-f0-9]{16}$/.test(teamNote) && { teamNote }),
});

type Address = (search: Search, hash: string) => Visit;

const filmList =
  (page: "scrimmages" | "replays"): Address =>
  (search) => {
    const { game, detail, lesson, perspective, replay } = search;
    return {
      page,
      ...position(search),
      game,
      detail,
      ...(page === "scrimmages" && lesson && { lesson }),
      ...(perspective === "player" && { playerView: true }),
      ...(game &&
      replay &&
      /^\d{1,5}(?:\.\d{1,9})?$/.test(replay) &&
      Number(replay) <= 14400
        ? { at: Number(replay) }
        : {}),
    };
  };

const reviewed =
  (page: "review" | "players"): Address =>
  (search) => {
    const filters = chosen(search);
    return {
      page,
      ...(page === "review" && position(search)),
      game: search.game,
      player: search.player,
      ...skating(search),
      ...((filters.spacing || filters.teamNote) && { filters }),
    };
  };

const rivals =
  (page: "scouting" | "matchups"): Address =>
  ({ game, detail }) => {
    // A message names the opponent itself, and is about how they play.
    if (page === "scouting" && detail?.startsWith("["))
      return { page, detail: `${keyOf(detail)}.habits` };
    // A saved report has its own club selector. Drop unrelated drill setups.
    return detail && /^[a-f0-9]{16}(?:\.|$)/.test(detail)
      ? { page, game, detail }
      : { page, game };
  };

const listed =
  (page: "goalies" | "findings" | "coaching" | "watch"): Address =>
  (search) => {
    const { detail, subject, game, topic } = search;
    const choices = chosen(search);
    return {
      page,
      ...((page === "findings" || page === "coaching") && position(search)),
      detail,
      ...skating(search),
      ...((subject || game || topic || choices.spacing || choices.teamNote) && {
        filters: { subject, game, topic, ...choices },
      }),
    };
  };

const training =
  (page: "onice" | "path" | "away" | "sessions"): Address =>
  (search) => ({ page, detail: search.detail, ...position(search) });

const plain =
  (page: "basics" | "log" | "shared" | "privacy" | "development"): Address =>
  () => ({ page });

/** Every address that was ever sent, by its section, and the page it opens.
 * A message, a notice or a phone keeps its address: change the row, never
 * the name. A drill's number is the one address without a row. */
const addresses: Record<string, Address> = {
  // One date of one subject, or all of them. The clip on top stays on the page that chose it.
  reviews: (search) => {
    const filters = {
      ...(search.subject && { subject: search.subject }),
      ...chosen(search),
    };
    return {
      ...(search.game
        ? {
            page: "date",
            game: search.game,
            ...skating(search),
            ...(search.player &&
              JERSEY.test(search.player) && {
                player: search.player,
              }),
            ...(search.lesson && { lesson: search.lesson }),
          }
        : { page: "reviews" }),
      ...(isMetric(search.detail) && { detail: search.detail }),
      ...(Object.keys(filters).length > 0 && { filters }),
      ...(search.half === "do" && { half: "do" }),
      ...position(search),
    };
  },
  findings: listed("findings"),
  goalies: listed("goalies"),
  coaching: listed("coaching"),
  watch: listed("watch"),
  review: reviewed("review"),
  players: reviewed("players"),
  team: (search) => {
    const { game, detail } = search;
    const { teamNote } = chosen(search);
    return {
      page: "team",
      ...position(search),
      game,
      ...(isMetric(detail) && { detail }),
      ...(teamNote && { filters: { teamNote } }),
    };
  },
  film: (search) => ({
    page: "review",
    game: search.game,
    detail: search.detail,
    film: search.subject ?? "",
    ...position(search),
  }),
  example: ({ game, detail }) => ({ page: "example", game, detail }),
  scrimmages: filmList("scrimmages"),
  replays: filmList("replays"),
  prep: ({ phase, detail }) => {
    const index = ["before", "bench", "after", "cues"].indexOf(phase ?? "");
    return {
      page: "prep",
      ...(index >= 0 && { phase: index }),
      ...(isMetric(detail) && { detail }),
    };
  },
  scouting: rivals("scouting"),
  matchups: rivals("matchups"),
  library: ({ detail }, hash) =>
    drillBookmark(hash) ??
    (detail === "goalie" ? { page: "library", detail } : { page: "library" }),
  basics: plain("basics"),
  path: training("path"),
  development: plain("development"),
  log: plain("log"),
  plan: ({ role }) => ({ page: "plan", ...(role === "goalie" && { role }) }),
  shared: plain("shared"),
  focus: (search) => {
    const { detail, game, player, replay } = search;
    // Only a plain, dated example carries a recording. A team cue, recap,
    // player page or playback cursor has its own independent game context.
    const dated =
      detail && detail !== "team" && detail !== "recap" && !player && !replay;
    return {
      page: "focus",
      detail,
      ...position(search),
      ...(dated && game && { game }),
    };
  },
  ice: ({ detail }) => ({ page: "ice", detail }),
  camera: ({ game, detail }) => {
    if (game && detail === undefined) return { page: "camera", game };
    if (game === undefined && detail && /^[a-f0-9]{32}$/.test(detail))
      return { page: "camera", detail };
    return { page: "hub" };
  },
  video: ({ game, detail }) =>
    detail === "scouting" ? { page: "video", detail } : { page: "video", game },
  privacy: plain("privacy"),
  sessions: training("sessions"),
  onice: training("onice"),
  away: training("away"),
};

export function honeEntry(search: Search, hash = ""): Visit {
  const { section, detail } = search;
  if (section && Object.hasOwn(addresses, section)) {
    const visit = dated((addresses[section] as Address)(search, hash));
    const inside = openedViews.find((view) => view === search.view);
    return inside ? opened(inside, visit) : visit;
  }
  return section && /^\d{1,9}$/.test(section)
    ? { page: Number(section), detail }
    : { page: "hub" };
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
  const { player } = visit;
  const subject = filters?.subject;
  return {
    section:
      page === "hub" ? undefined : page === "date" ? "reviews" : String(page),
    half: visit.half,
    detail,
    game: visit.game ?? filters?.game,
    player: player && (JERSEY.test(player) ? player : opaque(player)),
    move: visit.move,
    replay: at === undefined ? undefined : String(Number(at.toFixed(6))),
    perspective: visit.playerView ? "player" : undefined,
    subject: subject?.startsWith("scout-")
      ? `club-${keyOf(subject.slice(6))}`
      : subject?.startsWith("player-")
        ? playerKey(subject.slice(7))
        : subject,
    topic: filters?.topic,
    spacing: filters?.spacing,
    teamNote: filters?.teamNote,
    phase:
      phase === undefined
        ? undefined
        : ["before", "bench", "after", "cues"][phase],
    role: visit.role,
    lesson: visit.resource ? keyOf(visit.resource) : visit.lesson,
    view: visit.inside,
  };
}
