import type { Core } from "../../core/module";
import { serverDefault } from "../defaults";
import type { FeedResponse, Scope } from "./provider";
import { leagueSource } from "./source";
import { sourceOff } from "./sources";

type Directory = {
  next: number;
  waiting?: string;
  teams?: { name: string; leagueTeamRef: string; seasonRef: string }[];
};
export const directoryData = (core: Pick<Core, "storage">, id: string) =>
  core.storage.kv.get<Directory>(`league-directory:${id}`) ?? { next: 0 };
function current(core: Core) {
  const { choice: id, version } = serverDefault(core.storage.sql, "league");
  const directory = leagueSource(id)?.directory;
  if (!directory || sourceOff(core.env ?? {}, id)) return null;
  return { id, version, directory, data: directoryData(core, id) };
}
export function directoryWake(core: Core, now: number) {
  if (!core.league?.guildId) return [];
  const source = current(core);
  return source ? [source.data.next || now] : [];
}
export async function requestDirectory(core: Core, scope: Scope, now: number) {
  const league = core.league;
  if (!league?.guildId) return;
  const source = current(core);
  if (!source || source.data.next > now) return;
  const { id, version, directory, data } = source;
  const key = `league-directory:${id}`;
  const waiting = `directory:${id}:${version}:${now}`;
  core.storage.kv.put(key, {
    teams: data.teams,
    next: now + 3600000,
    ...(scope === "off" ? {} : { waiting }),
  });
  if (scope === "off") return;
  try {
    await league
      .feed(id)
      .request(
        league.guildId,
        waiting,
        { ...directory.request, cls: 2 },
        scope,
      );
  } catch {
    directoryResponse(
      core,
      waiting,
      {
        key: directory.request.key,
        status: 0,
        body: "",
        fromCache: false,
        fetchedAt: now,
      },
      now,
    );
  }
}
export function directoryResponse(
  core: Core,
  job: string,
  response: FeedResponse,
  now: number,
) {
  const source = current(core);
  if (
    !source ||
    !job.startsWith(`directory:${source.id}:${source.version}:`) ||
    source.data.waiting !== job ||
    response.key !== source.directory.request.key
  )
    return;
  const { id, directory, data } = source;
  const teams = response.status === 200 ? directory.parse(response.body) : [];
  core.storage.kv.put(`league-directory:${id}`, {
    teams: teams.length ? teams : data.teams,
    next: now + (teams.length ? directory.request.ttlMs : 3600000),
  });
  core.storage.sql.exec(
    "INSERT INTO league_sync_log(job_id,kind,outcome,detail,at) VALUES (?,'directory',?,?,?)",
    job,
    teams.length ? "applied" : "failed",
    JSON.stringify(
      teams.length
        ? {}
        : {
            error:
              response.refused ??
              (response.status === 200
                ? "incomplete"
                : response.status
                  ? `status ${response.status}`
                  : "not sent"),
          },
    ),
    Math.floor(now / 1000),
  );
  core.storage.sql.exec(
    "DELETE FROM league_sync_log WHERE kind='directory' AND id NOT IN (SELECT id FROM league_sync_log WHERE kind='directory' ORDER BY id DESC LIMIT 20)",
  );
}
