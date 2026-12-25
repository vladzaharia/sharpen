import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import type { Env } from "../src/env";
import { archivePrefix } from "../src/team/coaching/replays";
import { saveRun } from "../src/team/coaching/run-evidence";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const film = (env as unknown as Env).HONE_FILM;
const receipt = {
  versions: null,
  settings: "",
  commit: null,
  seconds: 1,
  evidence: "stored",
  files: 1,
  bytes: 2,
  digest: "d",
} as const;
const key = (job: string, name = "evidence/reads-0.json") =>
  `${archivePrefix(guildId, "t", job, true)}${name}`;

it("forgets what was kept of a person's reviews, not their film or another person's", async () => {
  const server = workshop();
  await runInDurableObject(server, (_, { storage }) => {
    const { sql } = storage;
    storage.kv.put("guild-id", guildId);
    seedTeam(sql, "t");
    for (const [job, person] of [
      ["mine", "t-a"],
      ["theirs", "t-b"],
    ] as const) {
      seedGame(sql, "t", job, 2, {});
      sql.exec(
        `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
         VALUES(?1,'t',?1,?1,'own','game','a','complete',1,1,1,'t','x','Us','Them','home','{}','{}',1)`,
        job,
      );
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?,85,?,0)",
        job,
        person,
      );
      sql.exec(
        "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES(?1,?1,'c','rink',0,9,4,86,1)",
        job,
      );
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,confidence,jersey,at,role) VALUES(?,'home','press2',1,85,4,'forward')",
        job,
      );
      saveRun(sql, { id: job, kind: "game" }, "film", receipt, 1);
    }
  });
  for (const job of ["mine", "theirs"]) {
    await film.put(key(job), "{}");
    await film.put(key(job, "index.json"), "{}");
  }
  expect(await server.platformForget("t-a", userId)).toEqual({
    forgotten: true,
  });
  expect(await film.head(key("mine"))).toBeNull();
  expect(await film.head(key("mine", "index.json"))).not.toBeNull();
  expect(await film.head(key("theirs"))).not.toBeNull();
  expect(
    await runInDurableObject(server, (_, { storage }) =>
      storage.sql
        .exec(
          `SELECT r.job,r.evidence,r.files,r.digest,x.role FROM hone_runs r
           JOIN hone_clips c ON c.job=r.job JOIN hone_reads x ON x.clip=c.id ORDER BY r.job`,
        )
        .toArray(),
    ),
  ).toEqual([
    { job: "mine", evidence: "none", files: 0, digest: null, role: "unknown" },
    {
      job: "theirs",
      evidence: "stored",
      files: 1,
      digest: "d",
      role: "forward",
    },
  ]);
});
