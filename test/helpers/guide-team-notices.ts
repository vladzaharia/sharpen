import { runInDurableObject } from "cloudflare:test";
import { vi } from "vitest";
import type { Core } from "../../src/core/module";
import { ICE_OWLS, player } from "../../src/review/cast";
import { alertMessage } from "../../src/team/alerts";
import { detectDiscipline } from "../../src/team/discipline-alerts";
import { playerTarget } from "../../src/team/league/matching";
import { LEAGUE_SOURCES } from "../../src/team/league/sources";
import { leagueName } from "../../src/team/players";
import {
  isThisYouMessage,
  queueClaimOutcomes,
} from "../../src/team/players-discord";
import { seedRules } from "../../src/team/rules/store";
import { channelId, namespace, nextId, userId } from "../helpers";
import { guideMessage } from "./guide-message";
import { chooseBook } from "./team-rulebook";

const team = "ice-owls";
const captainRoleId = "100000000000000010";
const role = "100000000000000012";
const local = (date: string) => Date.parse(`${date}:00-08:00`) / 1000;
const at = (date: string) => {
  const seconds = local(date);
  vi.setSystemTime(seconds * 1000);
  return seconds;
};

function seed(core: Core, guildId: string) {
  const { storage } = core;
  const { sql } = storage;
  storage.kv.put("guild-id", guildId);
  storage.kv.put("settings", {
    timeZone: "America/Los_Angeles",
    captainRoleId,
    alternateRoleId: "100000000000000011",
  });
  sql.exec(
    "INSERT INTO teams (id,name,channel_id,channel_confirmed_at) VALUES (?,'Ice Owls',?,1)",
    team,
    channelId,
  );
  sql.exec(
    "INSERT INTO team_roles (team_id,role_id,confirmed_by,confirmed_at) VALUES (?,?,?,1)",
    team,
    role,
    userId,
  );
  const names: Record<string, string> = {};
  for (const name of ["Dunlop", "Hollander", "Mendoza", "Jonesy"]) {
    const person = name.toLowerCase();
    const { number } = player(ICE_OWLS, name);
    const discord = `1000000000000010${number.padStart(2, "0")}`;
    names[discord] = name;
    sql.exec(
      "INSERT INTO people (id,name,number) VALUES (?,?,?)",
      person,
      name,
      number,
    );
    sql.exec(
      "INSERT INTO profiles (discord_id,person_id,roles) VALUES (?,?,?)",
      discord,
      person,
      JSON.stringify(person === "hollander" ? [role, captainRoleId] : [role]),
    );
  }
  const source = Object.values(LEAGUE_SOURCES).find(
    (entry) => entry.playerPage && entry.league?.rulebook,
  );
  if (!source?.league?.rulebook) throw new Error("No league roster with rules");
  const provider = source.id;
  const league = source.league.refs[0];
  seedRules(storage);
  chooseBook(sql, team, source.league.rulebook);
  sql.exec(
    "INSERT INTO team_league_links (team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at) VALUES (?,?,?,'990100','920001',?,1)",
    team,
    provider,
    league,
    userId,
  );
  sql.exec(
    "INSERT INTO league_teams (provider,league_ref,season_ref,league_team_ref,name,seen_at) VALUES (?,?,'990100','920001','Ice Owls',1)",
    provider,
    league,
  );
  sql.exec(
    "INSERT INTO league_players (provider,league_ref,player_ref,name,seen_at) VALUES (?,?,'900007','Dunlop',1)",
    provider,
    league,
  );
  sql.exec(
    "INSERT INTO league_roster (provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen) VALUES (?,?,'990100','920001','900007','7',1,1)",
    provider,
    league,
  );
  for (const [opponent, date, status] of [
    ["Wolves", "2026-12-10", "final"],
    ["Northshore", "2026-12-17", "scheduled"],
  ] as const) {
    const starts = local(`${date}T21:30`);
    sql.exec(
      `INSERT INTO games (id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,rink,locker_room,home,jersey,status,source,created_at,updated_at)
       VALUES (?,?,?,?,'America/Los_Angeles',?,'21:30',?,'Iceplex, Rink 2','3',1,'dark',?,'manual',0,0)`,
      opponent.toLowerCase(),
      team,
      starts,
      starts + 4500,
      date,
      opponent,
      status,
    );
  }
  return { provider, league, names };
}

function examples(core: Core, guildId: string) {
  const { sql } = core.storage;
  const { provider, league, names } = seed(core, guildId);
  const notice = (pattern: string) => {
    const { message, next_attempt } = sql
      .exec<{ message: string; next_attempt: number }>(
        "SELECT message,next_attempt FROM notices WHERE module = 'team' AND id GLOB ?",
        pattern,
      )
      .one();
    return guideMessage(JSON.parse(message), next_attempt / 1000, names);
  };
  const alert = (key: string) => {
    const row = sql
      .exec<Parameters<typeof alertMessage>[1]>(
        "SELECT * FROM ca_alerts WHERE json_extract(detail,'$.key') = ? AND resolved_at IS NULL",
        key,
      )
      .one();
    return guideMessage(
      alertMessage(core, row, false, row.created_at),
      row.created_at,
      names,
    );
  };

  // Three possible decisions about the same suggested player.
  const target = playerTarget(provider, league, "900007");
  const asked = at("2026-12-09T15:00");
  const isThisYou = guideMessage(isThisYouMessage(sql, guildId, target), asked);
  // Keep the sample roster in a fictional league, whichever source supplied the profile.
  isThisYou.lines = isThisYou.lines.map((line) =>
    line.replace(leagueName(provider), "Lakeside Hockey League"),
  );
  at("2026-12-09T16:00");
  queueClaimOutcomes(
    core,
    (["linked", "declined", "passed"] as const).map((outcome) => ({
      personId: "dunlop",
      target,
      outcome,
    })),
  );

  // A one-game suspension ends with the final. Mendoza's possible suspension on
  // the same game sheet is still only a warning for the Captains.
  const reviewed = at("2026-12-11T10:00");
  sql.exec(
    `INSERT INTO suspensions (id,person_id,team_id,source,state,on_date,games,entered_by,created_at)
     VALUES ('one','jonesy',?,'entered','active','2026-12-04',1,'hollander',0)`,
    team,
  );
  sql.exec(
    `INSERT INTO suspension_games (person_id,game_id,suspension_id,state,source,marked_by,marked_at)
     VALUES ('jonesy','wolves','one','served','system','system',?)`,
    reviewed,
  );
  sql.exec(
    `INSERT INTO discipline_events (id,kind,person_id,team_id,game_id,local_date,ordinal,minimum,basis,warning,opened_at)
     VALUES ('major','major','mendoza',?,'wolves','2026-12-10',1,1,'major','open',?)`,
    team,
    reviewed,
  );
  sql.exec(
    `INSERT INTO penalties (id,game_id,team_id,person_id,sheet_name,period,clock,infraction,class,source,entered_by,created_at)
     VALUES ('check','wolves',?,'mendoza','Mendoza','2','10:35','Checking','unknown','league','system',?),
            ('unlinked','wolves',?,NULL,'R. Hall','3','06:12','Hooking','minor','league','system',?)`,
    team,
    reviewed,
    team,
    reviewed,
  );
  detectDiscipline(core, reviewed);
  const suspensionServed = notice("served:one:*");
  const likelySuspension = alert("warn:major");
  const penaltyCheck = alert("pen:check");
  const unlinkedPenalty = alert("pen:unlinked");

  const posted = at("2026-12-11T14:00");
  sql.exec(
    `INSERT INTO suspensions (id,person_id,team_id,source,state,on_date,games,entered_by,created_at,provider,league_ref,league_key)
     VALUES ('three','mendoza',?,'league','active','2026-12-11',3,'system',?,?,?,'major')`,
    team,
    posted,
    provider,
    league,
  );
  sql.exec(
    "UPDATE discipline_events SET warning='published',suspension_id='three' WHERE id='major'",
  );
  detectDiscipline(core, posted);
  const suspension = notice("disc:three:*");
  const captainSuspension = alert("susp:three");
  detectDiscipline(core, at("2026-12-16T12:00"));
  const appealReminder = notice("appeal:three:*");
  const appealDue = alert("appeal:three");
  const lifted = at("2026-12-16T17:00");
  sql.exec(
    "UPDATE suspensions SET appeal_sent_on='2026-12-16',state='lifted',lifted_at=?,lift_reason='appeal' WHERE id='three'",
    lifted,
  );
  detectDiscipline(core, lifted);

  return {
    isThisYou,
    claimLinked: notice("claim-outcome:*:linked:*"),
    claimDeclined: notice("claim-outcome:*:declined:*"),
    claimPassed: notice("claim-outcome:*:passed:*"),
    suspension,
    appealReminder,
    suspensionServed,
    suspensionLifted: notice("lift:three:*"),
    captainSuspension,
    likelySuspension,
    penaltyCheck,
    unlinkedPenalty,
    appealDue,
  };
}

export async function teamNotices() {
  const guildId = nextId();
  const clock = Date.now();
  try {
    return await runInDurableObject(
      namespace().getByName(guildId),
      (_, { storage }) => examples({ storage }, guildId),
    );
  } finally {
    vi.setSystemTime(clock);
  }
}
