import { parsePreview } from "./khl-pages.ts";
import {
  emptyBatch,
  type FeedRequest,
  type FeedResponse,
  type LeagueGameRecord,
  type LeagueProvider,
  type LeagueRosterRecord,
  type LeagueTeamRecord,
  type ParseContext,
  type SyncBatch,
  type SyncJob,
} from "./provider.ts";
import {
  decodeEntities,
  htmlText,
  imageProblem,
  parseCsv,
  parseLocalClock,
  parseLocalDate,
  sha256Hex,
} from "./util.ts";

const HOST = "krakenhockeyleague.com";
const ORIGIN = `https://${HOST}`;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const isRef = (value: string | undefined): value is string =>
  value !== undefined && /^\d+$/.test(value);

/** Paths that are never requested at any scope (5.1 rule 3, 5.5): every /hlm/ path but the CSV export and the ticker, the print pages, the blank scoresheet and suspension details. */
export function neverFetched(url: string): boolean {
  let path: string;
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    return true;
  }
  if (path.startsWith("/hlm/")) {
    return (
      path !== "/hlm/schedule_export.asp" && path !== "/hlm/ticker_api.php"
    );
  }
  return (
    path.startsWith("/sites/print/") ||
    /^\/scoresheet\/\d+\/?$/.test(path) ||
    path.startsWith("/suspension-details/")
  );
}

function sameHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === HOST || host === `www.${HOST}`;
  } catch {
    return false;
  }
}

function request(
  job: SyncJob,
  key: string,
  path: string,
  page: FeedRequest["page"],
  accept: FeedRequest["accept"],
  ttlMs: number,
  maxBytes: number,
  conditional = false,
): FeedRequest {
  return {
    key: `khl:${key}`,
    url: path.startsWith("https://") ? path : `${ORIGIN}${path}`,
    page,
    accept,
    ttlMs,
    maxBytes,
    ...(conditional && job.conditional ? { conditional: job.conditional } : {}),
  };
}

function scheduleRequest(
  job: SyncJob,
  seasonRef: string,
  teamRef: string,
): FeedRequest {
  return request(
    job,
    `schedule:${seasonRef}:${teamRef}`,
    `/hlm/schedule_export.asp?season=${seasonRef}&team=${teamRef}`,
    "schedule",
    "csv",
    HOUR,
    1_000_000,
  );
}

const tickerRequest = (job: SyncJob) =>
  request(
    job,
    "ticker",
    "/hlm/ticker_api.php",
    "ticker",
    "json",
    5 * MINUTE,
    500_000,
  );

function build(job: SyncJob, full: boolean): FeedRequest[] {
  const { seasonRef, leagueTeamRef, gameRef, playerRef } = job;
  switch (job.kind) {
    case "robots":
      return [
        request(
          job,
          "robots",
          "/robots.txt",
          "robots",
          "text",
          24 * HOUR,
          100_000,
        ),
      ];
    case "season-import":
    case "schedule-check":
      return isRef(seasonRef) && isRef(leagueTeamRef)
        ? [scheduleRequest(job, seasonRef, leagueTeamRef)]
        : [];
    case "results":
      return isRef(seasonRef) && isRef(leagueTeamRef)
        ? [tickerRequest(job), scheduleRequest(job, seasonRef, leagueTeamRef)]
        : [];
    case "season-probe": {
      if (!isRef(seasonRef) || !isRef(leagueTeamRef)) return [];
      return [1, 2, 3].map((step) => {
        const probe = String(Number(seasonRef) + step);
        return {
          ...scheduleRequest(job, probe, leagueTeamRef),
          ttlMs: 24 * HOUR,
        };
      });
    }
    case "logo": {
      const file = job.file;
      if (!file || /[\\/]/.test(file) || file.includes("..")) return [];
      return [
        request(
          job,
          `logo:${file}`,
          `/hockey/images/teamlogos100/${encodeURIComponent(file)}`,
          "logo",
          "image",
          7 * 24 * HOUR,
          500_000,
          true,
        ),
      ];
    }
    case "rules-file":
      return job.url &&
        sameHost(job.url) &&
        /\.pdf$/i.test(new URL(job.url).pathname)
        ? [
            request(
              job,
              `rules-file:${job.url}`,
              job.url,
              "rules-file",
              "pdf",
              7 * 24 * HOUR,
              5_000_000,
              true,
            ),
          ]
        : [];
    case "roster":
      return full && isRef(seasonRef) && isRef(leagueTeamRef)
        ? [
            request(
              job,
              `roster:${leagueTeamRef}:${seasonRef}`,
              `/team/${leagueTeamRef}/roster/?season=${seasonRef}`,
              "roster",
              "html",
              24 * HOUR,
              1_000_000,
            ),
          ]
        : [];
    case "preview":
      return full && isRef(gameRef)
        ? [
            request(
              job,
              `preview:${gameRef}`,
              `/game/${gameRef}/preview`,
              "preview",
              "html",
              7 * 24 * HOUR,
              1_000_000,
            ),
          ]
        : [];
    case "game-sheet":
      return full && isRef(gameRef)
        ? (
            [
              ["summary", `/game/${gameRef}/summary`, "summary"],
              ["scoresheet", `/scoresheet-complete/${gameRef}`, "scoresheet"],
              ["team-stats", `/game/${gameRef}/team-stats`, "team-stats"],
            ] as const
          ).map(([name, path, page]) =>
            request(
              job,
              `${name}:${gameRef}`,
              path,
              page,
              "html",
              HOUR,
              1_000_000,
            ),
          )
        : [];
    case "suspensions":
      return full
        ? [
            request(
              job,
              `suspensions:${job.pageNumber ?? 1}`,
              `/suspensions/?page=${job.pageNumber ?? 1}`,
              "suspensions",
              "html",
              HOUR,
              1_000_000,
            ),
          ]
        : [];
    case "player-home":
      return full &&
        isRef(playerRef) &&
        isRef(leagueTeamRef) &&
        isRef(seasonRef)
        ? [
            request(
              job,
              `player-home:${playerRef}:${leagueTeamRef}:${seasonRef}`,
              `/player/${playerRef}/home/?team=${leagueTeamRef}&season=${seasonRef}`,
              "player-home",
              "html",
              7 * 24 * HOUR,
              1_000_000,
            ),
          ]
        : [];
    case "restricted-list":
      return full
        ? [
            request(
              job,
              "restricted-list",
              "/player-restricted-list",
              "restricted",
              "html",
              7 * 24 * HOUR,
              1_000_000,
            ),
          ]
        : [];
    default:
      return [];
  }
}

const REQUIRED = ["date", "time", "arena", "away team", "home team"];
const FORFEIT = /^forfeit loss$/i;
const GAME_REF = /\/scoresheet(?:-complete)?\/(\d+)|\/game\/(\d+)(?:\/|$)/;

const isCount = (value: string | undefined) =>
  value !== undefined && /^\d+$/.test(value.trim());

/** The KHL schedule CSV export. Columns are found by header name; a row that cannot be read is dropped with a warning and the batch is incomplete. */
export function parseScheduleCsv(text: string, ctx: ParseContext): SyncBatch {
  const season = ctx.seasonRef ?? "";
  const batch = emptyBatch(season, ctx.leagueTeamRef);
  const rows = parseCsv(text);
  const header = rows[0]?.map((cell) => cell.trim().toLowerCase());
  if (!header || REQUIRED.some((name) => !header.includes(name))) {
    batch.warnings.push("schedule: header not recognized");
    return batch;
  }
  const at = (row: string[], name: string) =>
    (row[header.indexOf(name)] ?? "").trim();
  let complete = true;
  const games: LeagueGameRecord[] = [];
  const seen = new Set<string>();
  for (const [index, row] of rows.slice(1).entries()) {
    const label = `schedule row ${index + 2}`;
    const urls = ["scoresheet", "summary", "preview", "recap"].map((name) =>
      at(row, name),
    );
    const match = urls.map((url) => GAME_REF.exec(url)).find(Boolean);
    const gameRef = match?.[1] ?? match?.[2];
    const localDate = parseLocalDate(at(row, "date"));
    const localTime = parseLocalClock(at(row, "time"));
    const away = at(row, "away team");
    const home = at(row, "home team");
    const problem = !gameRef
      ? "no game id"
      : !localDate
        ? "unreadable date"
        : !localTime
          ? "unreadable time"
          : !away || !home
            ? "missing team"
            : seen.has(gameRef)
              ? "duplicate game id"
              : null;
    if (problem || !gameRef || !localDate || !localTime) {
      batch.warnings.push(`${label}: ${problem}`);
      complete = false;
      continue;
    }
    seen.add(gameRef);
    const awayScore = at(row, "away score");
    const homeScore = at(row, "home score");
    const scored = isCount(awayScore) && isCount(homeScore);
    const type = at(row, "game type").toUpperCase();
    const final =
      /\/scoresheet-complete\//.test(at(row, "scoresheet")) ||
      (scored && at(row, "summary") !== "");
    games.push({
      gameRef,
      seasonRef: season,
      localDate,
      localTime,
      rink: at(row, "arena"),
      home: { name: home },
      away: { name: away },
      status:
        FORFEIT.test(away) || FORFEIT.test(home)
          ? "forfeit"
          : final
            ? "final"
            : "scheduled",
      // A scheduled game carries a placeholder 0-0: only a finished or forfeited row has a result.
      ...(scored && (final || FORFEIT.test(away) || FORFEIT.test(home))
        ? { score: { home: Number(homeScore), away: Number(awayScore) } }
        : {}),
      ...(type === "REG" || type === "OT" || type === "SO"
        ? { decidedIn: type }
        : {}),
    });
  }
  batch.coverage.complete = complete;
  batch.games = games;
  assignOwnSide(batch, games, ctx);
  return batch;
}

/** Our side is the one team name present in every row of a team-filtered export. */
function assignOwnSide(
  batch: SyncBatch,
  games: LeagueGameRecord[],
  ctx: ParseContext,
) {
  const ref = ctx.leagueTeamRef;
  if (!ref || games.length === 0) return;
  let common: Set<string> | null = null;
  for (const game of games) {
    const names = [game.home.name, game.away.name].filter(
      (name) => !FORFEIT.test(name),
    );
    common = new Set(
      common ? names.filter((name) => common?.has(name)) : names,
    );
  }
  if (common?.size !== 1) {
    batch.warnings.push("schedule: own team not determined from the rows");
    batch.coverage.complete = false;
    return;
  }
  const [name] = [...common] as [string];
  for (const game of games) {
    if (game.home.name === name) game.home.ref = ref;
    else game.away.ref = ref;
  }
  batch.teams = [{ leagueTeamRef: ref, name }];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The ticker: a rolling window of live, today's and yesterday's games. A game with a game type and not live is taken as final; a live game carries no score. */
export function parseTicker(text: string, ctx: ParseContext): SyncBatch {
  const batch = emptyBatch(ctx.seasonRef ?? "");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    batch.warnings.push("ticker: not JSON");
    return batch;
  }
  if (!isObject(data)) {
    batch.warnings.push("ticker: unexpected shape");
    return batch;
  }
  const groups = (["live", "upcoming", "recent"] as const).map(
    (name) => [name, data[name]] as const,
  );
  if (!groups.some(([, list]) => Array.isArray(list))) {
    batch.warnings.push("ticker: no game lists");
    return batch;
  }
  let complete = true;
  const games: LeagueGameRecord[] = [];
  const teams = new Map<string, LeagueTeamRecord>();
  for (const [name, list] of groups) {
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      batch.warnings.push(`ticker: ${name} is not a list`);
      complete = false;
      continue;
    }
    for (const item of list as unknown[]) {
      const g = isObject(item) ? item : {};
      const id = String(g.id ?? "");
      const localDate = parseLocalDate(String(g.date ?? ""));
      const localTime = parseLocalClock(String(g.time ?? ""));
      if (
        !isRef(id) ||
        !localDate ||
        !localTime ||
        typeof g.home !== "string" ||
        typeof g.away !== "string"
      ) {
        batch.warnings.push(`ticker: unreadable game in ${name}`);
        complete = false;
        continue;
      }
      const ref = (value: unknown) =>
        typeof value === "number" && value > 0 ? String(value) : undefined;
      const homeRef = ref(g.homeTeam);
      const awayRef = ref(g.awayTeam);
      const type = typeof g.gameType === "string" ? g.gameType : "";
      const final = name !== "live" && type !== "";
      const scored =
        final && Number.isInteger(g.homeScore) && Number.isInteger(g.awayScore);
      games.push({
        gameRef: id,
        seasonRef: ctx.seasonRef ?? "",
        localDate,
        localTime,
        rink: "",
        home: { ...(homeRef ? { ref: homeRef } : {}), name: g.home },
        away: { ...(awayRef ? { ref: awayRef } : {}), name: g.away },
        status: final ? "final" : "scheduled",
        ...(scored
          ? {
              score: {
                home: g.homeScore as number,
                away: g.awayScore as number,
              },
            }
          : {}),
        ...(type === "REG" || type === "OT" || type === "SO"
          ? { decidedIn: type }
          : {}),
        ...(g.practice === true ? { practice: true } : {}),
      });
      for (const [teamRef, teamName, logo] of [
        [homeRef, g.home, g.homeLogo],
        [awayRef, g.away, g.awayLogo],
      ] as const) {
        if (!teamRef) continue;
        teams.set(teamRef, {
          leagueTeamRef: teamRef,
          name: teamName,
          ...(typeof logo === "string" && logo ? { logoFile: logo } : {}),
        });
      }
    }
  }
  batch.coverage.complete = complete;
  batch.games = games;
  batch.teams = [...teams.values()];
  return batch;
}

/** The roster page: number, name with player id, Goalie or Skater. The number never identifies a player and may repeat. */
export function parseRoster(html: string, ctx: ParseContext): SyncBatch {
  const batch = emptyBatch(ctx.seasonRef ?? "", ctx.leagueTeamRef);
  if (!/<table\b/i.test(html)) {
    batch.warnings.push("roster: no table");
    return batch;
  }
  let complete = true;
  let teamRef = ctx.leagueTeamRef;
  const roster: LeagueRosterRecord[] = [];
  const seen = new Set<string>();
  for (const row of html.matchAll(
    /<tr\b[^>]*>([\s\S]*?)(?=<\/tr>|<tr\b|$)/gi,
  )) {
    const cells = [
      ...(row[1] as string).matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),
    ].map((cell) => cell[1] as string);
    if (cells.length < 3) continue;
    const link = /<a\b[^>]*href="[^"]*\/player\/(\d+)\/home[^"]*"[^>]*>/i.exec(
      cells[1] as string,
    );
    const number = htmlText(cells[0] as string);
    if (!link) {
      if (/^\d+$/.test(number)) {
        batch.warnings.push(`roster: row for #${number} has no player id`);
        complete = false;
      }
      continue;
    }
    const playerRef = link[1] as string;
    const name = htmlText(cells[1] as string);
    const position = htmlText(cells[2] as string).toLowerCase();
    if (seen.has(playerRef)) {
      batch.warnings.push(`roster: player ${playerRef} listed twice`);
      complete = false;
      continue;
    }
    if (!name) {
      batch.warnings.push(`roster: player ${playerRef} has no name`);
      complete = false;
      continue;
    }
    if (!position.startsWith("goal") && !position.startsWith("skat")) {
      batch.warnings.push(`roster: player ${playerRef} position unknown`);
      complete = false;
    }
    seen.add(playerRef);
    const linkTeam = /[?&](?:amp;)?team=(\d+)/.exec(link[0])?.[1];
    teamRef ??= linkTeam;
    if (linkTeam && linkTeam !== teamRef) {
      batch.warnings.push(
        `roster: player ${playerRef} is on team ${linkTeam}, not ${teamRef}`,
      );
      complete = false;
      continue;
    }
    roster.push({
      leagueTeamRef: "",
      seasonRef: ctx.seasonRef ?? "",
      playerRef,
      name,
      number,
      position: position.startsWith("goal") ? "Goalie" : "Skater",
    });
  }
  for (const record of roster) record.leagueTeamRef = teamRef ?? "";
  if (teamRef) batch.coverage.team = teamRef;
  batch.coverage.complete = complete;
  batch.roster = roster;
  return batch;
}

const byteAt = (bytes: Uint8Array, index: number) => bytes[index] ?? -1;

/** A team logo, by magic bytes: the file extension and the content type lie. PNG, JPEG and GIF are usable; BMP, TIFF and anything else are not. */
export function parseLogo(
  file: string,
  leagueTeamRef: string,
  response: FeedResponse,
): SyncBatch {
  const batch = emptyBatch("");
  batch.coverage.complete = true;
  if (response.status === 304) {
    batch.logo = { leagueTeamRef, unchanged: true };
    return batch;
  }
  const unusable = (reason: string): SyncBatch => {
    batch.logo = { leagueTeamRef, unusable: reason };
    return batch;
  };
  if (response.status !== 200) return unusable(`status ${response.status}`);
  const bytes = Uint8Array.from(response.body, (c) => c.charCodeAt(0) & 0xff);
  if (bytes.length === 0) return unusable("empty");
  const b = (i: number) => byteAt(bytes, i);
  let mime: "image/png" | "image/jpeg" | "image/gif" | null = null;
  if (
    b(0) === 0x89 &&
    b(1) === 0x50 &&
    b(2) === 0x4e &&
    b(3) === 0x47 &&
    b(4) === 0x0d &&
    b(5) === 0x0a &&
    b(6) === 0x1a &&
    b(7) === 0x0a
  ) {
    mime = "image/png";
  } else if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) {
    mime = "image/jpeg";
  } else if (
    b(0) === 0x47 &&
    b(1) === 0x49 &&
    b(2) === 0x46 &&
    b(3) === 0x38 &&
    (b(4) === 0x37 || b(4) === 0x39) &&
    b(5) === 0x61
  ) {
    mime = "image/gif";
  }
  if (!mime) {
    if (b(0) === 0x42 && b(1) === 0x4d) return unusable("bmp");
    if (
      (b(0) === 0x49 && b(1) === 0x49 && b(2) === 0x2a && b(3) === 0) ||
      (b(0) === 0x4d && b(1) === 0x4d && b(2) === 0 && b(3) === 0x2a)
    ) {
      return unusable("tiff");
    }
    return unusable("not an image");
  }
  batch.logo = { leagueTeamRef, file, hash: sha256Hex(bytes), mime };
  return batch;
}

/** True when the text is a KHL schedule export; the upload provider hands such files to this parser. */
export function looksLikeKhlCsv(text: string): boolean {
  const header = parseCsv(text.slice(0, 4000))[0]?.map((c) =>
    c.trim().toLowerCase(),
  );
  return !!header && REQUIRED.every((name) => header.includes(name));
}

/** Merges the ticker into a schedule batch: a game the CSV has without a result takes the ticker's; team ids are taken from the ticker. */
function overlayTicker(csv: SyncBatch, ticker: SyncBatch): SyncBatch {
  const tickerGames = new Map((ticker.games ?? []).map((g) => [g.gameRef, g]));
  for (const game of csv.games ?? []) {
    const other = tickerGames.get(game.gameRef);
    if (!other) continue;
    game.home.ref ??= other.home.ref;
    game.away.ref ??= other.away.ref;
    if (!game.home.ref) delete game.home.ref;
    if (!game.away.ref) delete game.away.ref;
    if (!game.score && other.score && game.status === "scheduled") {
      game.score = other.score;
      game.status = "final";
      if (other.decidedIn) game.decidedIn ??= other.decidedIn;
    }
  }
  const teams = new Map(
    [...(csv.teams ?? []), ...(ticker.teams ?? [])].map((t) => [
      t.leagueTeamRef,
      t,
    ]),
  );
  return {
    ...csv,
    teams: [...teams.values()],
    warnings: [...csv.warnings, ...ticker.warnings],
  };
}

function find(inputs: FeedResponse[], prefix: string) {
  return inputs.filter((input) => input.key.startsWith(`khl:${prefix}`));
}

function usable(input: FeedResponse): string | null {
  if (input.refused || input.status === 0)
    return `refused: ${input.refused ?? "not sent"}`;
  if (input.status !== 200) return `status ${input.status}`;
  return null;
}

function parseKhl(
  job: SyncJob,
  inputs: FeedResponse[],
  base: ParseContext,
): SyncBatch {
  const ctx: ParseContext = {
    ...base,
    seasonRef: base.seasonRef ?? job.seasonRef,
    leagueTeamRef: base.leagueTeamRef ?? job.leagueTeamRef,
  };
  const gate = (
    prefix: string,
    run: (body: string) => SyncBatch,
  ): SyncBatch => {
    const input = find(inputs, prefix)[0];
    if (!input)
      return emptyBatch(
        ctx.seasonRef,
        ctx.leagueTeamRef,
        `${prefix}: no response`,
      );
    const problem = usable(input);
    return problem
      ? emptyBatch(ctx.seasonRef, ctx.leagueTeamRef, `${prefix}: ${problem}`)
      : run(input.body);
  };
  switch (job.kind) {
    case "season-import":
    case "schedule-check":
      return gate("schedule:", (body) => parseScheduleCsv(body, ctx));
    case "results": {
      const csv = gate("schedule:", (body) => parseScheduleCsv(body, ctx));
      const ticker = gate("ticker", (body) =>
        parseTicker(body, { ...ctx, seasonRef: "" }),
      );
      if (!csv.games)
        return { ...ticker, warnings: [...csv.warnings, ...ticker.warnings] };
      return overlayTicker(csv, ticker);
    }
    case "season-probe": {
      // Season "": the batch never counts misses for the last known season.
      const batch = emptyBatch("", ctx.leagueTeamRef);
      batch.coverage.complete = true;
      batch.seasons = [];
      batch.games = [];
      for (const input of find(inputs, "schedule:")) {
        const seasonRef = input.key.split(":")[2] ?? "";
        const problem = usable(input);
        if (problem) {
          batch.warnings.push(`schedule:${seasonRef}: ${problem}`);
          batch.coverage.complete = false;
          continue;
        }
        const one = parseScheduleCsv(input.body, { ...ctx, seasonRef });
        batch.warnings.push(...one.warnings);
        if (!one.coverage.complete) batch.coverage.complete = false;
        if (one.games?.length) {
          batch.seasons.push({ seasonRef });
          batch.games.push(...one.games);
          batch.teams = one.teams ?? batch.teams;
        }
      }
      return batch;
    }
    case "logo": {
      const input = find(inputs, "logo:")[0];
      const ref = ctx.leagueTeamRef ?? "";
      if (!input || !job.file)
        return emptyBatch("", undefined, "logo: no response");
      if (input.refused || input.status === 0)
        return emptyBatch("", undefined, `logo: ${usable(input)}`);
      const batch = parseLogo(job.file, ref, input);
      // Size and dimensions are read from the bytes: an oversized or odd image is never kept as the team's logo.
      const logo = batch.logo;
      if (logo && "hash" in logo) {
        const problem = imageProblem(
          Uint8Array.from(input.body, (c) => c.charCodeAt(0) & 0xff),
        );
        if (problem) batch.logo = { leagueTeamRef: ref, unusable: problem };
      }
      return batch;
    }
    case "preview":
      // Both teams of the game, with their league ids and logo files (5.5).
      return gate("preview:", (body) => {
        const page = parsePreview(body);
        const batch = emptyBatch(ctx.seasonRef ?? "");
        batch.coverage.complete =
          page.coverage.complete && page.teams.length === 2;
        batch.warnings.push(...page.warnings);
        batch.teams = page.teams.map((team) => ({
          leagueTeamRef: team.leagueTeamRef,
          name: team.name,
          ...(team.logoFile ? { logoFile: team.logoFile } : {}),
        }));
        return batch;
      });
    case "roster":
      return gate("roster:", (body) => parseRoster(body, ctx));
    case "robots":
    case "rules-file":
      // Read by the feed itself (robots.txt, the rulebook PDF); nothing to parse here.
      return emptyBatch(
        ctx.seasonRef,
        undefined,
        `${job.kind}: nothing to parse`,
      );
    default:
      // Game pages, suspensions and player pages are read by khl-pages.ts (T26b).
      return emptyBatch(
        ctx.seasonRef,
        undefined,
        `${job.kind}: parser not available`,
      );
  }
}

/** `/team/{id}/…`, `/game/{id}/…`, `/scoresheet[-complete]/{id}` and the `season=` and `team=` parameters of any league URL; no fetch. */
function parseUrl(
  url: string,
): { leagueTeamRef?: string; seasonRef?: string; gameRef?: string } | null {
  let u: URL;
  try {
    u = new URL(decodeEntities(url.trim()));
  } catch {
    return null;
  }
  if (!sameHost(u.href)) return null;
  const path = u.pathname;
  const leagueTeamRef =
    /^\/team\/(\d+)(?:\/|$)/.exec(path)?.[1] ??
    (isRef(u.searchParams.get("team") ?? undefined)
      ? (u.searchParams.get("team") as string)
      : undefined);
  const seasonParam = u.searchParams.get("season") ?? undefined;
  const seasonRef = isRef(seasonParam) ? seasonParam : undefined;
  const game =
    /^\/game\/(\d+)(?:\/|$)/.exec(path) ??
    /^\/scoresheet(?:-complete)?\/(\d+)\/?$/.exec(path);
  const gameRef = game?.[1];
  if (!leagueTeamRef && !seasonRef && !gameRef) return null;
  return {
    ...(leagueTeamRef ? { leagueTeamRef } : {}),
    ...(seasonRef ? { seasonRef } : {}),
    ...(gameRef ? { gameRef } : {}),
  };
}

export const khlProvider: LeagueProvider = {
  id: "khl",
  capabilities(scope) {
    if (scope === "off") return new Set();
    const schedule = [
      "schedule",
      "results",
      "teamIds",
      "logos",
      "rulesFile",
    ] as const;
    if (scope === "schedule") return new Set(schedule);
    return new Set([
      ...schedule,
      "roster",
      "playerIds",
      "sheet",
      "suspensions",
      "playerHome",
      "restricted",
    ]);
  },
  plan(job, ctx) {
    if (ctx.scope === "off") return [];
    return build(job, ctx.scope === "full").filter(
      (req) => sameHost(req.url) && !neverFetched(req.url),
    );
  },
  parse: parseKhl,
  parseUrl,
};
