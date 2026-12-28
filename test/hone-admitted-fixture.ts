import { env, runInDurableObject } from "cloudflare:test";
import type { Env } from "../src/env";
import type { IceEvent } from "../src/stick-puck/film-calendar";
import { admit, admitGame } from "../src/team/coaching/admission";
import { iceRequest } from "../src/team/coaching/ice-source";
import { envelope } from "../src/team/coaching/runner";
import { seedTeam } from "./smartmatch-golden";

export type Admitted = {
  request: string;
  starts_at: number;
  kind: string;
  /** The order of its first reading, without the account that buys film. */
  first: object;
};
/** The playoff game is played away. */
type Kind = "game" | "scrimmage" | "playoff" | "stick-puck" | "drop-in";
const servers = {
  game: "100000000000000077",
  scrimmage: "100000000000000078",
  playoff: "100000000000000079",
  "stick-puck": "100000000000000080",
  "drop-in": "100000000000000081",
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
    const processing = {
      HONE_PROCESSING: "on",
      HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
      HONE_LIVEBARN_PASSWORD: "test-only-password",
      HONE_OPENAI_API_KEY: "test-only",
    };
    const later = starts + 24 * 3600;
    const game = () => {
      sql.exec(
        `INSERT INTO games(id,team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,opponent_team_id,home,rink,source,status,created_at,updated_at)
        VALUES ('game','t',?1,?2,?2+4500,'America/Los_Angeles','2030-01-13','12:00',?3,?4,?5,'Sno-King Renton Large Ice','manual','scheduled',0,0)`,
        ...[kind, starts],
        ...(kind === "scrimmage" ? ["Scrimmage", null] : ["Team u", "u"]),
        kind === "playoff" ? 0 : 1,
      );
      return admitGame(
        storage,
        processing,
        { guildId: server, teamId: "t", gameId: "game" },
        later,
      );
    };
    const session = (kind: "stick-puck" | "drop-in") => {
      const ice: IceEvent = {
        ...{ id: "a".repeat(32), kind, going: false },
        ...{ startsAt: starts, endsAt: starts + 4500 },
        ...{ venue: "Sno-King Renton", surface: "Large Ice" },
      };
      return admit(
        sql,
        {
          ...{ guildId: server, teamId: "t", userId: "auto", now: later },
          ...{ staff: true, admin: false, review: false },
        },
        processing,
        iceRequest(crypto.randomUUID(), ice),
        [],
        true,
        Number.MAX_SAFE_INTEGER,
        ice,
      );
    };
    const ordered =
      kind === "stick-puck" || kind === "drop-in" ? session(kind) : game();
    if (!ordered?.dispatch)
      throw new Error(`Not ordered: ${JSON.stringify(ordered)}`);
    return {
      ...sql
        .exec<Omit<Admitted, "first">>(
          "SELECT request,starts_at,kind FROM hone_jobs",
        )
        .one(),
      first: JSON.parse(
        JSON.stringify(envelope(ordered.dispatch, processing), (key, value) =>
          key.startsWith("livebarn") ? undefined : value,
        ),
      ),
    };
  });
  made.set(kind, row);
  return row;
}
