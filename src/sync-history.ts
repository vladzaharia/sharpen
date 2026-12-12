import { KIND_NAMES } from "./copy";
import type { Env } from "./env";
import { followedRinks, PACKS, packOf, rinkKinds } from "./stick-puck/packs";
import { spSettings } from "./stick-puck/settings";
import { packCompanies } from "./team/rink/company-names";

export type Attempt = {
  id: string;
  at: number;
  reason?: string;
  retryAt?: number;
  outcome: "Updated" | "Failed" | "Retrying" | "Skipped";
};
export type SyncSource = {
  id: string;
  name: string;
  task: string;
  attempts: Attempt[];
  unavailable?: boolean;
};

export function logMembers(storage: DurableObjectStorage, failed: boolean) {
  const history = storage.kv.get<Attempt[]>("member-history") ?? [];
  storage.kv.put("member-history", [
    {
      id: crypto.randomUUID(),
      at: Date.now(),
      outcome: failed ? "Failed" : "Updated",
    },
    ...history.slice(0, 19),
  ]);
}

const tasks: Record<string, string> = {
  directory: "Team directory",
  "season-import": "Season",
  "season-probe": "New seasons",
  "schedule-check": "Game schedule",
  roster: "Roster",
  results: "Results",
  "game-sheet": "Game sheet",
  "sheet-backfill": "Past game sheets",
  logo: "Logo",
  preview: "Game preview",
  "division-stats": "Division stats",
  suspensions: "Suspensions",
  "restricted-list": "Restricted list",
  "rules-file": "League rules",
  upload: "Schedule upload",
};

// Never return arbitrary provider messages, player identifiers or calendar URLs.
function reasonFor(detail: string) {
  const parsed = JSON.parse(detail);
  const reason = parsed?.error ?? parsed?.reason;
  if (typeof reason !== "string") return;
  if (/^status [1-5]\d\d$/.test(reason))
    return `League returned HTTP ${reason.slice(-3)}`;
  if (reason === "roster: no table") return "Roster table missing";
  if (reason.startsWith("roster:")) {
    if (reason.endsWith("position unknown"))
      return "Missing or unrecognized player position";
    if (reason.endsWith("listed twice")) return "Duplicate player";
    if (reason.includes("is on team")) return "Player linked to another team";
    return "Incomplete player details";
  }
  if (reason === "scope") return "Outside sync settings";
  if (reason === "disallowed") return "League disallows this request";
  if (reason === "budget") return "Daily limit reached";
  if (reason === "not sent") return "Request not sent";
  if (reason === "incomplete") return "Incomplete league data";
  return "Could not read league data";
}

export async function syncHistory(
  storage: DurableObjectStorage,
  env: Env,
  teams: boolean,
  ice: boolean,
) {
  const sql = storage.sql;
  const members = storage.kv.get<Attempt[]>("member-history") ?? [];
  const previous = storage.kv.get<{ completedAt?: number }>("member-sync");
  if (!members.length && previous?.completedAt)
    members.push({
      id: "previous",
      at: previous.completedAt,
      outcome: "Updated",
    });
  const sources: SyncSource[] = [
    {
      id: "members",
      name: "Discord",
      task: "Members",
      attempts: members,
    },
  ];
  const companies = new Set<string>();
  if (teams) {
    const groups = new Map<string, SyncSource>();
    const seen = new Set<string>();
    for (const row of sql.exec<{
      id: number;
      team_id: string | null;
      name: string | null;
      kind: string;
      outcome: string;
      detail: string;
      retry: number | null;
      at: number;
    }>(`SELECT g.id,g.team_id,t.name,g.kind,g.outcome,g.at,g.detail,
     CASE WHEN j.state='due' AND j.updated_at=g.at THEN j.due_at END AS retry
     FROM league_sync_log g LEFT JOIN league_jobs j ON g.job_id=j.id LEFT JOIN teams t ON t.id=g.team_id
     WHERE g.team_id IS NULL OR (t.id IS NOT NULL AND t.archived_at IS NULL) ORDER BY g.id DESC`)) {
      const key = JSON.stringify([row.team_id, row.kind]);
      if (row.team_id) seen.add(row.team_id);
      const group: SyncSource = groups.get(key) ?? {
        id: key,
        name: row.name ?? "League",
        task: tasks[row.kind] ?? "Team information",
        attempts: [],
      };
      if (group.attempts.length < 20)
        group.attempts.push({
          id: String(row.id),
          at: row.at * 1000,
          ...(row.outcome === "applied"
            ? {}
            : { reason: reasonFor(row.detail) }),
          ...(row.outcome === "retry" && !group.attempts.length && row.retry
            ? { retryAt: row.retry * 1000 }
            : {}),
          outcome:
            row.outcome === "applied"
              ? "Updated"
              : row.outcome === "retry"
                ? "Retrying"
                : row.outcome === "skipped"
                  ? "Skipped"
                  : "Failed",
        });
      groups.set(key, group);
    }
    sources.push(...groups.values());
    for (const team of sql.exec<{ id: string; name: string }>(
      "SELECT t.id,t.name FROM teams t JOIN team_league_sources s ON s.team_id=t.id WHERE t.archived_at IS NULL AND s.source <> 'none' ORDER BY t.name",
    ))
      if (!seen.has(team.id))
        sources.push({
          id: team.id,
          name: team.name,
          task: "Team information",
          attempts: [],
        });
    for (const row of sql.exec<{ company: string }>(
      "SELECT DISTINCT company FROM team_rink_teams r JOIN teams t ON t.id=r.team_id WHERE t.archived_at IS NULL",
    ))
      companies.add(row.company);
  }
  const settings = ice ? spSettings(sql) : null;
  const area = packOf(settings?.area);
  for (const pack of Object.values(PACKS)) {
    const wanted: {
      source: string;
      kind: string;
      name: string;
      task: string;
    }[] =
      area === pack && settings
        ? followedRinks(pack, settings).flatMap((rink) =>
            rinkKinds(rink).map((kind) => ({
              source: rink.id,
              kind: String(kind),
              name: rink.name,
              task: KIND_NAMES[kind],
            })),
          )
        : [];
    for (const company of packCompanies(pack))
      if (companies.has(company))
        wanted.push({
          source: company,
          kind: "games",
          name: pack.companies?.[company] ?? pack.name,
          task: "Rink schedule",
        });
    if (!wanted.length) continue;
    const history = await env.RINK_FEEDS.getByName(pack.id)
      .fetchHistory()
      .catch(() => null);
    for (const { source, kind, name, task } of wanted)
      sources.push({
        name,
        task,
        id: JSON.stringify([pack.id, source, kind]),
        unavailable: !history,
        attempts: (history ?? [])
          .filter((row) => row.source === source && row.kind === kind)
          .map((row) => ({
            id: String(row.id),
            at: row.at,
            outcome: row.failed ? "Failed" : "Updated",
          })),
      });
  }
  return sources;
}
