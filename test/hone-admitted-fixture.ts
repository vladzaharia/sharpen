import { env, runInDurableObject } from "cloudflare:test";
import type { Env } from "../src/env";
import { admitGame } from "../src/team/coaching/admission";
import { seedTeam } from "./smartmatch-golden";

export type Admitted = { request: string; starts_at: number; kind: string };
/** The playoff game is played away. */
type Kind = "game" | "scrimmage" | "playoff";
const servers = {
  game: "100000000000000077",
  scrimmage: "100000000000000078",
  playoff: "100000000000000079",
};
const starts = Date.UTC(2030, 0, 13, 20) / 1000;
const kit = (primary: string) => ({ primary, secondary: "#112233" });
const made = new Map<Kind, Admitted>();

/** What the real admission keeps of a game that films are read for, ordered in a server of its own. */
export async function admitted(kind: Kind): Promise<Admitted> {
  const before = made.get(kind);
  if (before) return before;
  const server = servers[kind];
  const there = (env as Env).WORKSHOPS.getByName(server);
  await there.bootstrap(server);
  const row = await runInDurableObject(there, (_, { storage }) => {
    const { sql } = storage;
    for (const team of ["t", "u"]) seedTeam(sql, team);
    sql.exec(
      "UPDATE teams SET jerseys=?",
      JSON.stringify({
        jerseyColors: { home: kit("#ffffff"), away: kit("#ffe000") },
        loginJersey: "next",
      }),
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted,film_from) VALUES('t',1,1,1,1)",
    );
    sql.exec(
      `INSERT INTO games(id,team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,opponent_team_id,home,rink,source,status,created_at,updated_at)
        VALUES ('game','t',?1,?2,?2+4500,'America/Los_Angeles','2030-01-13','12:00',?3,?4,?5,'Sno-King Renton Large Ice','manual','scheduled',0,0)`,
      ...[kind, starts],
      ...(kind === "scrimmage" ? ["Scrimmage", null] : ["Team u", "u"]),
      kind === "playoff" ? 0 : 1,
    );
    const ordered = admitGame(
      storage,
      {
        HONE_PROCESSING: "on",
        HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
        HONE_LIVEBARN_PASSWORD: "test-only-password",
        HONE_OPENAI_API_KEY: "test-only",
      },
      { guildId: server, teamId: "t", gameId: "game" },
      starts + 24 * 3600,
    );
    if (!ordered?.dispatch)
      throw new Error(`Not ordered: ${JSON.stringify(ordered)}`);
    return sql
      .exec<Admitted>("SELECT request,starts_at,kind FROM hone_jobs")
      .one();
  });
  made.set(kind, row);
  return row;
}
