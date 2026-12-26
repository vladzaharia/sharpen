/** The private messages about a player's own review. */
import { env } from "cloudflare:test";
import still from "../../public/rink-cards/kirkland.jpg?inline";
import type { Env } from "../../src/env";
import { stillsPath } from "../../src/team/coaching/resources";
import { guildId } from "../helpers";
import { clock, stored } from "./bench";
import { club, PEOPLE } from "./club";
import type { Scene } from "./scene";

type Bench = Parameters<Parameters<typeof stored>[1]>[0];

/** Thursday's game on film, with two clips of Moreau. */
const filmed = async (bench: Bench) => {
  const picture = Uint8Array.from(atob(still.split(",")[1] ?? ""), (c) =>
    c.charCodeAt(0),
  );
  const number = Number(PEOPLE.Moreau.number);
  const clips = [
    ["one", "support", 724],
    ["two", "finish", 1500],
  ] as const;
  await bench.inServer((_, sql) => {
    const at = clock("2026-12-17T21:00");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('ice-owls',1,1)",
    );
    sql.exec(
      "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at) VALUES ('thursday', 'ice-owls', ?, ?, 'America/Los_Angeles', '2026-12-17', '21:00', 'Northshore', 'manual', 'final', 0, 0)",
      at,
      at + 4500,
    );
    sql.exec(
      "INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active) VALUES ('film','ice-owls','thursday','thursday','own','game','staff','complete',?1,?1,?1,?1+4500,'ice-owls',json_array('name','northshore'),'Ice Owls','Northshore','home','{}','{}',1)",
      at,
    );
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES('film',?,'Moreau',0)",
      number,
    );
    for (const [clip, metric, second] of clips) {
      sql.exec(
        "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires,stills) VALUES(?1,'film',?1,'rink',?2,?2+12,?2+4,95,?3,?4)",
        clip,
        second,
        at + 864000,
        JSON.stringify([[second + 4, "l", 0, picture.length]]),
      );
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at) VALUES(?,'home',?,1,0.95,?,?)",
        clip,
        metric,
        number,
        second + 4,
      );
    }
  });
  for (const [clip] of clips)
    await (env as unknown as Env).HONE_FILM.put(
      stillsPath(guildId, "ice-owls", "film", clip),
      picture,
    );
};

/** The first look is on Thursday; the film is ready by Friday morning. */
const morning = async (bench: Bench) => {
  await bench.alarm();
  await filmed(bench);
  bench.at("2026-12-18T09:05");
  await bench.alarm();
  return bench.out.at(-1);
};
const asked = async (bench: Bench) => {
  await morning(bench);
  return bench.press("Not me", "Moreau");
};
const scene = (title: string, act: Parameters<typeof stored>[1]): Scene => ({
  page: "05",
  title,
  ...stored(club("2026-12-17T10:00"), act),
});

const scenes: Scene[] = [
  scene("With Hone+: from Friday to Thursday: The morning after", morning),
  scene("Not me", asked),
  scene("Put right", async (bench) => {
    await asked(bench);
    return bench.press("Report mismatch", "Moreau");
  }),
  scene("A review is waiting", async (bench) => {
    await morning(bench);
    bench.at("2026-12-19T17:30");
    await bench.alarm();
    return bench.out.at(-1);
  }),
];

export default scenes;
