import { OPPONENT_MAX, RINK_MAX } from "../limits.ts";
import {
  emptyBatch,
  type LeagueGameRecord,
  type LeagueProvider,
  type LeagueRosterRecord,
  type LeagueSheetRecord,
  type ParseContext,
  type SyncBatch,
} from "./provider.ts";
import { leagueSources } from "./source.ts";
import {
  normalizeName,
  parseCsv,
  parseLocalClock,
  parseLocalDate,
  playerRefOf,
} from "./util.ts";

const cells = (row: string[] | undefined) =>
  (row ?? []).map((cell) => cell.trim().toLowerCase());
const SHEET_ROWS = new Set(["player", "goal", "penalty"]);

/** The league source export a file is, by its header. */
const sourceTemplate = (text: string) =>
  leagueSources()
    .flatMap((source) => source.uploads ?? [])
    .find((template) => template.detect(text));

/** Which template a file is, by its first row: a league source's export by its header, the schedule and roster templates by theirs, a game sheet by its typed rows. */
export function detectUpload(text: string): string | null {
  return sourceTemplate(text)?.id ?? plainUpload(text);
}

/** The schedule, roster or sheet template a file is, by its first row. */
function plainUpload(text: string): string | null {
  const first = cells(parseCsv(text)[0]);
  if (first.join(",") === "date,time,rink,opponent,home") return "schedule";
  if (first[0] === "number" && first[1] === "name" && first[2] === "position") {
    return "roster";
  }
  if (SHEET_ROWS.has(first[0] ?? "")) return "sheet";
  return null;
}

const HOME = /^(home|h|yes|y|true|1)$/i;
const AWAY = /^(away|a|no|n|false|0)$/i;

function parseScheduleTemplate(text: string, ctx: ParseContext): SyncBatch {
  const season = ctx.seasonRef ?? "";
  const batch = emptyBatch(season, ctx.leagueTeamRef);
  const games: LeagueGameRecord[] = [];
  const seen = new Set<string>();
  let complete = true;
  for (const [index, row] of parseCsv(text).slice(1).entries()) {
    const [date = "", time = "", place = "", other = "", home = ""] = row.map(
      (cell) => cell.trim(),
    );
    const rink = place.slice(0, RINK_MAX).trim();
    const opponent = other.slice(0, OPPONENT_MAX).trim();
    const localDate = parseLocalDate(date);
    const localTime = parseLocalClock(time);
    const isHome = HOME.test(home) ? true : AWAY.test(home) ? false : null;
    const problem = !localDate
      ? "unreadable date"
      : !localTime
        ? "unreadable time"
        : !opponent
          ? "missing opponent"
          : isHome === null
            ? "home must be yes or no"
            : null;
    const gameRef = `upload:${localDate}T${localTime}:${normalizeName(opponent).replace(/ /g, "-")}`;
    if (problem || !localDate || !localTime || isHome === null) {
      batch.warnings.push(`schedule row ${index + 2}: ${problem}`);
      complete = false;
      continue;
    }
    if (seen.has(gameRef)) {
      batch.warnings.push(`schedule row ${index + 2}: duplicate game`);
      complete = false;
      continue;
    }
    seen.add(gameRef);
    const us = {
      name: ctx.teamName ?? "",
      ...(ctx.leagueTeamRef ? { ref: ctx.leagueTeamRef } : {}),
    };
    games.push({
      gameRef,
      seasonRef: season,
      localDate,
      localTime,
      rink,
      home: isHome ? us : { name: opponent },
      away: isHome ? { name: opponent } : us,
      status: "scheduled",
    });
  }
  batch.coverage.complete = complete;
  batch.games = games;
  return batch;
}

function parseRosterTemplate(text: string, ctx: ParseContext): SyncBatch {
  const season = ctx.seasonRef ?? "";
  const batch = emptyBatch(season, ctx.leagueTeamRef);
  const roster: LeagueRosterRecord[] = [];
  const seen = new Set<string>();
  let complete = true;
  for (const [index, row] of parseCsv(text).slice(1).entries()) {
    const [number = "", name = "", position = "", id = ""] = row.map((cell) =>
      cell.trim(),
    );
    const goalie = /^(goalie|g|goaltender)$/i.test(position);
    const skater = /^(skater|s)$/i.test(position);
    const playerRef = playerRefOf(id || name);
    const problem = !name
      ? "missing name"
      : !goalie && !skater
        ? "position must be Goalie or Skater"
        : id && !/^\d+$/.test(id)
          ? "player id must be digits"
          : seen.has(playerRef)
            ? "duplicate player"
            : null;
    if (problem) {
      batch.warnings.push(`roster row ${index + 2}: ${problem}`);
      complete = false;
      continue;
    }
    seen.add(playerRef);
    roster.push({
      leagueTeamRef: ctx.leagueTeamRef ?? "",
      seasonRef: season,
      playerRef,
      name,
      number,
      position: goalie ? "Goalie" : "Skater",
    });
  }
  batch.coverage.complete = complete;
  batch.roster = roster;
  return batch;
}

/** Most digits of a number on a sheet: no count of one game reaches 1000. */
const SHEET_DIGITS = 3;
const SHEET_COUNT = new RegExp(`^\\d{1,${SHEET_DIGITS}}$`);
const SHEET_MINUTES = new RegExp(`^\\d{1,${SHEET_DIGITS}}(?::\\d{2})?$`);

const count = (value: string | undefined): number | null =>
  !value ? 0 : SHEET_COUNT.test(value) ? Number(value) : null;

function period(value: string | undefined) {
  const v = (value ?? "").toUpperCase();
  return v === "1" || v === "2" || v === "3" || v === "OT" ? v : null;
}

function clock(value: string | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value ?? "");
  return m && Number(m[2]) < 60 ? `${Number(m[1])}:${m[2]}` : null;
}

function penaltySeconds(value: string | undefined): number | null | undefined {
  if (!value) return null;
  const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2] ?? 0) : undefined;
}

function parseSheetTemplate(text: string, ctx: ParseContext): SyncBatch {
  const batch = emptyBatch(ctx.seasonRef ?? "", ctx.leagueTeamRef);
  if (!ctx.gameRef) {
    batch.warnings.push("sheet: no game to attach the rows to");
    return batch;
  }
  const side = ctx.side ?? "home";
  /** The file rows that name each player, so a refusal can point at them. */
  const rows: Record<string, number[]> = {};
  const named = (row: number, ...refs: string[]) => {
    for (const ref of refs) rows[ref] = [...(rows[ref] ?? []), row];
  };
  const sheet: LeagueSheetRecord & { rows: typeof rows } = {
    rows,
    gameRef: ctx.gameRef,
    ...(ctx.seasonRef ? { seasonRef: ctx.seasonRef } : {}),
    sections: { goals: false, dressed: false, stats: false, penalties: false },
    complete: true,
    teams: [],
    dressed: [],
    players: [],
    goalies: [],
    goals: [],
    penalties: [],
  };
  let complete = true;
  const seenPlayers = new Set<string>();
  for (const [index, raw] of parseCsv(text).entries()) {
    const row = raw.map((cell) => cell.trim());
    const label = `sheet row ${index + 1}`;
    const type = (row[0] ?? "").toLowerCase();
    let problem: string | null = null;
    if (type === "player") {
      const [, who = "", number = "", g, a, pim, saves, against, minutes = ""] =
        row;
      const goals = count(g);
      const assists = count(a);
      const pims = count(pim);
      const saved = count(saves);
      const conceded = count(against);
      const playerRef = playerRefOf(who);
      if (!who) problem = "missing player";
      else if (
        goals === null ||
        assists === null ||
        pims === null ||
        saved === null ||
        conceded === null
      )
        problem = "counts must be whole numbers up to 999";
      else if (seenPlayers.has(playerRef)) problem = "duplicate player";
      else if (/^\d+$/.test(number) && !SHEET_COUNT.test(number))
        problem = "number must be up to 999";
      else if (minutes && !SHEET_MINUTES.test(minutes))
        problem = "minutes must be m or m:ss";
      else {
        seenPlayers.add(playerRef);
        named(index + 1, playerRef);
        const name = who;
        if (saves || against || minutes) {
          sheet.goalies.push({
            side,
            playerRef,
            name,
            number,
            shotsAgainst: saved + conceded,
            goalsAgainst: conceded,
            saves: saved,
            minutes,
          });
        }
        if (!(saves || against || minutes) || goals || assists || pims) {
          sheet.players.push({
            side,
            playerRef,
            name,
            number,
            goals,
            assists,
            pim: pims,
          });
        }
      }
    } else if (type === "goal") {
      const [, p, time, scorer = "", ...assists] = row;
      const per = period(p);
      const clk = clock(time);
      if (!scorer) problem = "missing scorer";
      else if (!per || !clk) problem = "period 1, 2, 3 or OT and time m:ss";
      else {
        named(
          index + 1,
          ...[scorer, ...assists.filter(Boolean).slice(0, 2)].map(playerRefOf),
        );
        sheet.goals.push({
          seq: sheet.goals.length + 1,
          side,
          period: per,
          clock: clk,
          scorerRef: playerRefOf(scorer),
          assistRefs: assists.filter(Boolean).slice(0, 2).map(playerRefOf),
        });
      }
    } else if (type === "penalty") {
      const [, who = "", p, time, infraction = "", minutes] = row;
      const per = period(p);
      const clk = clock(time);
      const seconds = penaltySeconds(minutes);
      if (!per || !clk) problem = "period 1, 2, 3 or OT and time m:ss";
      else if (!infraction) problem = "missing infraction";
      else if (seconds === undefined) problem = "minutes must be m or m:ss";
      else {
        if (who) named(index + 1, playerRefOf(who));
        sheet.penalties.push({
          seq: sheet.penalties.length + 1,
          side,
          playerRef: who ? playerRefOf(who) : null,
          period: per,
          clock: clk,
          infraction,
          seconds,
        });
      }
    } else {
      problem = `unknown row type "${row[0] ?? ""}"`;
    }
    if (problem) {
      batch.warnings.push(`${label}: ${problem}`);
      complete = false;
    }
  }
  batch.coverage.complete = complete;
  // The game-sheet template is a whole sheet: a complete file replaces goals, lines and penalties, and a corrected file clears what it lacks.
  sheet.sections = {
    goals: true,
    dressed: false,
    stats: true,
    penalties: true,
  };
  sheet.complete = complete;
  batch.sheet = sheet;
  return batch;
}

export const uploadProvider: LeagueProvider = {
  id: "upload",
  capabilities: () => new Set(["schedule", "roster", "sheet"]),
  plan: () => [],
  parse(_job, inputs, ctx) {
    const input = inputs[0];
    if (!input || input.refused || input.status !== 200) {
      return emptyBatch(ctx.seasonRef, ctx.leagueTeamRef, "upload: no file");
    }
    const exported = sourceTemplate(input.body);
    if (exported) return exported.parse(input.body, ctx);
    switch (plainUpload(input.body)) {
      case "schedule":
        return parseScheduleTemplate(input.body, ctx);
      case "roster":
        return parseRosterTemplate(input.body, ctx);
      case "sheet":
        return parseSheetTemplate(input.body, ctx);
      default:
        return emptyBatch(
          ctx.seasonRef,
          ctx.leagueTeamRef,
          "upload: template not recognized",
        );
    }
  },
  parseUrl: () => null,
};
