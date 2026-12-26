/**
 * Two private messages about a person's own review: the morning after, and one reminder on the
 * second evening. `review_told` holds one row per person and game; a row means told.
 */
import { counted } from "../copy";
import { enqueueNotice } from "../core/delivery";
import { clock, gameDateTime, weekdayOf } from "../core/game-clock";
import type { Core } from "../core/module";
import { playerPaths } from "../core/player-paths";
import { isReviewGuild } from "../core/review-scope";
import { fact, name, press, row, text, view } from "../discord/parts";
import { answerTo, under } from "../discord/views/private";
import { webUrl } from "../discord-layout";
import { rankRoles } from "./card";
import { reviewEvidence } from "./coaching/evidence";
import { challenge } from "./coaching/service";
import {
  drillPicture,
  firstSentence,
  happened,
  playPicture,
} from "./coaching/told";
import { type Finding, topics } from "./coaching/topics";
import type { TeamContext, TeamHandler } from "./discord-controls";
import { onGameMerged } from "./league/game-merged";
import { teamMembership } from "./league/matching";
import { messagesOn, STILL_HERE } from "./message";
import { personOf } from "./positions";
import { lineupSettings } from "./smartmatch/method";
import { dmId } from "./sub-messages";

type Sql = Pick<SqlStorage, "exec">;

const LOOK = "review-look";
/** A review ready this long after its game sends nothing. */
const FRESH = 3 * 86_400;
type Look = { since: number; done: Record<string, number> };

export function initReviewMessages(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS review_told (
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    told_at INTEGER NOT NULL,
    again_at INTEGER,
    PRIMARY KEY (person_id, game_id)
  )`);
  if (
    !sql
      .exec(
        "SELECT 1 FROM pragma_table_info('player_prefs') WHERE name='review_messages'",
      )
      .toArray().length
  )
    sql.exec(
      "ALTER TABLE player_prefs ADD COLUMN review_messages INTEGER NOT NULL DEFAULT 1 CHECK (review_messages IN (0,1))",
    );
}

const installed = (sql: Sql) =>
  sql.exec("SELECT 1 FROM sqlite_master WHERE name='review_told'").toArray()
    .length > 0;

/** "Reviews" among the message choices; on until its owner turns it off. */
export const reviewsOn = (sql: Sql, personId: string) =>
  sql
    .exec<{ review_messages: number }>(
      "SELECT review_messages FROM player_prefs WHERE person_id=?",
      personId,
    )
    .toArray()[0]?.review_messages !== 0;

export const setReviews = (sql: Sql, personId: string, on: boolean) => {
  sql.exec(
    `INSERT INTO player_prefs (person_id, review_messages) VALUES (?, ?)
     ON CONFLICT(person_id) DO UPDATE SET review_messages = excluded.review_messages`,
    personId,
    on ? 1 : 0,
  );
};

const plusMember = (sql: Sql, teamId: string, personId: string) =>
  sql
    .exec("SELECT 1 FROM teams WHERE id=? AND archived_at IS NULL", teamId)
    .toArray().length > 0 &&
  lineupSettings(sql, teamId).honePlusEnabled &&
  teamMembership(sql, teamId).some((m) => m.personId === personId);

/** Whether this person is shown the choice at all. */
export const hasReviews = (sql: Sql, personId: string) =>
  sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray()
    .some((team) => plusMember(sql, team.id, personId));

const account = (sql: Sql, personId: string) =>
  sql
    .exec<{ discord_id: string }>(
      `SELECT discord_id FROM profiles WHERE person_id=? AND ${STILL_HERE} ORDER BY discord_id`,
      personId,
    )
    .toArray()
    .find((p) => /^\d{17,20}$/.test(p.discord_id))?.discord_id;

/** This game's clips in the person's own review, in the review's order. */
function mine(findings: readonly Finding[], gameId: string) {
  return findings.flatMap((finding) =>
    (finding.games.find((g) => g.id === gameId)?.clips ?? []).map((clip) => ({
      finding,
      clip,
    })),
  );
}
const clipsOf = (sql: Sql, teamId: string, personId: string, gameId: string) =>
  mine(
    reviewEvidence(sql, teamId, Math.floor(Date.now() / 1000), personId, false)
      .report.personal,
    gameId,
  );

/** Games whose review is stored and ready, played since the first look. */
function ready(sql: Sql, since: number, now: number) {
  return sql
    .exec<{ id: string; team_id: string; starts_at: number; ready: number }>(
      `SELECT g.id, g.team_id, g.starts_at, MAX(j.updated) AS ready
       FROM hone_jobs j JOIN games g ON g.id=j.game_id
       WHERE j.state='complete' AND j.active=1 AND g.archived_at IS NULL
         AND g.starts_at >= ? AND g.starts_at >= ?
       GROUP BY g.id`,
      since,
      now - FRESH - 86_400,
    )
    .toArray()
    .filter((game) => game.ready - game.starts_at <= FRESH);
}

/** 5:30 PM on the second day after the game, in its own zone. */
function secondEvening(startsAt: number, zone: string) {
  return Math.floor(
    gameDateTime(startsAt, zone)
      .add({ days: 2 })
      .with({ hour: 17, minute: 30, second: 0 }).epochMilliseconds / 1000,
  );
}

const zoneOf = (sql: Sql, gameId: string) =>
  sql
    .exec<{ time_zone: string }>(
      "SELECT time_zone FROM games WHERE id=?",
      gameId,
    )
    .one().time_zone;

export function reviewWakes(core: Core, now: number): number[] {
  const { sql, kv } = core.storage;
  const look = kv.get<Look>(LOOK);
  if (!look || !installed(sql)) return [];
  const times: number[] = [];
  if (ready(sql, look.since, now).some((g) => look.done[g.id] !== g.ready))
    times.push(now * 1000);
  const again = sql
    .exec<{ at: number | null }>("SELECT MIN(again_at) AS at FROM review_told")
    .one().at;
  if (again !== null) times.push(Math.max(again, now) * 1000);
  return times;
}

function queue(
  core: Core,
  kind: "review" | "review-again",
  gameId: string,
  userId: string,
) {
  enqueueNotice(core.storage, {
    id: `${kind}:${gameId}:${userId}`,
    userId,
    // Drawn as it leaves, so that it says what is true then.
    message: {} as never,
    ring: "dm.hone",
    startsAt: null,
    module: "team",
  });
}

export function tellReviews(core: Core, now: number) {
  const { sql, kv } = core.storage;
  if (!installed(sql)) return;
  // The first look: every game before it counts as told.
  const look = kv.get<Look>(LOOK) ?? { since: now, done: {} };
  const games = ready(sql, look.since, now);
  const found = new Map<string, typeof games>();
  for (const game of games) {
    if (look.done[game.id] === game.ready) continue;
    if (!lineupSettings(sql, game.team_id).honePlusEnabled) continue;
    for (const personId of new Set(
      teamMembership(sql, game.team_id).map((m) => m.personId),
    )) {
      if (
        !reviewsOn(sql, personId) ||
        !messagesOn(sql, personId) ||
        !account(sql, personId) ||
        sql
          .exec(
            "SELECT 1 FROM review_told WHERE person_id=? AND game_id=?",
            personId,
            game.id,
          )
          .toArray().length ||
        !clipsOf(sql, game.team_id, personId, game.id).length
      )
        continue;
      found.set(personId, [...(found.get(personId) ?? []), game]);
    }
  }
  core.storage.transactionSync(() => {
    for (const [personId, theirs] of found) {
      const userId = account(sql, personId);
      if (!userId) continue;
      const newest = theirs.toSorted((a, b) => b.starts_at - a.starts_at);
      // A person told for the first time hears of the newest game only.
      const first = !sql
        .exec("SELECT 1 FROM review_told WHERE person_id=?", personId)
        .toArray().length;
      for (const [index, game] of newest.entries()) {
        const sends = !first || index === 0;
        const again = secondEvening(game.starts_at, zoneOf(sql, game.id));
        sql.exec(
          "INSERT INTO review_told (person_id,game_id,team_id,told_at,again_at) VALUES (?,?,?,?,?)",
          personId,
          game.id,
          game.team_id,
          now,
          // No reminder in the same hours as the message it repeats.
          sends && again > now + 6 * 3600 ? again : null,
        );
        if (sends) queue(core, "review", game.id, userId);
      }
    }
    for (const due of sql
      .exec<{ person_id: string; game_id: string; again_at: number }>(
        "SELECT person_id,game_id,again_at FROM review_told WHERE again_at<=?",
        now,
      )
      .toArray()) {
      sql.exec(
        "UPDATE review_told SET again_at=NULL WHERE person_id=? AND game_id=?",
        due.person_id,
        due.game_id,
      );
      const userId = account(sql, due.person_id);
      if (userId && now - due.again_at < 86_400)
        queue(core, "review-again", due.game_id, userId);
    }
    kv.put(LOOK, {
      since: look.since,
      done: Object.fromEntries(games.map((g) => [g.id, g.ready])),
    } satisfies Look);
  });
}

type Told = { person_id: string; game_id: string; team_id: string };
const told = (sql: Sql, personId: string, gameId: string) =>
  sql
    .exec<Told & { told_at: number }>(
      "SELECT person_id,game_id,team_id,told_at FROM review_told WHERE person_id=? AND game_id=?",
      personId,
      gameId,
    )
    .toArray()[0];

/** The message as it stands now, or undefined when this person gets none. */
function draw(
  core: Core,
  userId: string,
  gameId: string,
  again: boolean,
): ReturnType<typeof view> | undefined {
  const { sql, kv } = core.storage;
  const personId = personOf(sql, userId);
  const guildId = kv.get<string>("guild-id");
  const row0 = personId ? told(sql, personId, gameId) : undefined;
  if (
    !guildId ||
    !personId ||
    !row0 ||
    account(sql, personId) !== userId ||
    !reviewsOn(sql, personId) ||
    !messagesOn(sql, personId) ||
    !plusMember(sql, row0.team_id, personId)
  )
    return;
  // Choosing what to work on since then: the review was opened.
  if (
    again &&
    sql
      .exec(
        "SELECT 1 FROM hone_focus WHERE team_id=? AND owner=? AND at>?",
        row0.team_id,
        userId,
        row0.told_at,
      )
      .toArray().length
  )
    return;
  const clips = clipsOf(sql, row0.team_id, personId, gameId);
  const game = sql
    .exec<{ starts_at: number; time_zone: string; team: string }>(
      `SELECT g.starts_at, g.time_zone, t.name AS team FROM games g
       JOIN teams t ON t.id=g.team_id WHERE g.id=? AND g.archived_at IS NULL`,
      gameId,
    )
    .toArray()[0];
  if (!clips.length || !game) return;
  // The first of the review's order stands for the game.
  const [best] = clips;
  if (!best) return;
  const { finding, clip } = best;
  const page = (wanted: "review" | "replays") => {
    const section = clip.reel && clip.replay ? wanted : "review";
    const url = new URL(webUrl(playerPaths.hone, guildId));
    url.searchParams.set("team", row0.team_id);
    url.searchParams.set("section", section);
    url.searchParams.set(
      "game",
      section === "replays" ? (clip.reel as string) : gameId,
    );
    if (section === "replays" && clip.replay)
      url.searchParams.set("replay", String(Math.floor(clip.replay.start)));
    return url.href;
  };
  const day = gameDateTime(game.starts_at, game.time_zone);
  if (again) {
    const count = clips.length;
    const said = [
      ...new Set(clips.map((c) => happened(c.finding.key, c.clip.matched))),
    ].slice(0, 2);
    return view({
      body: [
        text(
          `### ${name(game.team)}: ${counted(count, "clip")} from ${weekdayOf(day, true)}\n${said.join(", and ").replace(/^./, (c) => c.toUpperCase())}.`,
        ),
      ],
      ways: [
        press("watch", page("replays"), {
          label:
            count === 1
              ? "Watch it"
              : count === 2
                ? "Watch both"
                : "Watch them",
        }),
        press("myreview", page("review")),
      ],
    });
  }
  const topic = topics[finding.key];
  const picture = playPicture(
    core,
    row0.team_id,
    finding.key,
    clip.print?.number?.toString(),
  );
  return view({
    ...(picture && { picture }),
    body: [
      text(
        `### ${name(game.team)}: ${happened(finding.key, clip.matched)}\n${firstSentence(topic.action)}`,
      ),
      text(
        fact(
          "calendar",
          "Game",
          `${weekdayOf(day)} ${clock(game.starts_at, game.time_zone, "context")}`,
        ),
      ),
      row([
        press("practiceit", dmId(guildId, gameId, "review-drill")),
        press("watch", page("replays")),
      ]),
    ],
    ways: [
      press("myreview", page("review")),
      press("notme", dmId(guildId, gameId, "review-notme")),
    ],
  });
}

/** Asked as the message leaves: draws it anew each time, and drops what is no longer true. */
export function reviewNoticeReady(
  core: Core,
  noticeId: string,
): "send" | "drop" {
  const parts = noticeId.split(":");
  const userId = parts.pop() as string;
  const kind = parts.shift();
  const message = draw(core, userId, parts.join(":"), kind === "review-again");
  if (!message) return "drop";
  core.storage.sql.exec(
    "UPDATE notices SET message=? WHERE id=?",
    JSON.stringify(message),
    noticeId,
  );
  return "send";
}

const gameOf = (context: TeamContext) => context.target.subject;
const gone = (context: TeamContext) =>
  answerTo(
    context,
    view({
      body: [text("### That clip is not on your page")],
      ways: under(context, "next"),
    }),
  );

/** "Not me", its confirmation and the way back: the message itself changes. */
function notMe(step: "ask" | "report" | "back"): TeamHandler {
  return (context) => {
    const { core, actor } = context;
    const { sql, kv } = core.storage;
    const personId = personOf(sql, actor.id);
    const guildId = kv.get<string>("guild-id");
    const found = personId ? told(sql, personId, gameOf(context)) : undefined;
    if (!personId || !guildId || !found) return gone(context);
    const back = () => {
      const message = draw(core, actor.id, found.game_id, false);
      return message ? answerTo(context, message) : gone(context);
    };
    if (step === "back") return back();
    if (
      !plusMember(sql, found.team_id, personId) ||
      !clipsOf(sql, found.team_id, personId, found.game_id).length
    )
      return gone(context);
    if (step === "ask")
      return answerTo(
        context,
        view({
          body: [
            text(
              "### Remove this review from you?\nYour goals and assists stay.",
            ),
          ],
          ways: [
            press("mismatch", dmId(guildId, found.game_id, "review-mismatch")),
            press("keepit", dmId(guildId, found.game_id, "review-keep")),
          ],
        }),
      );
    core.storage.transactionSync(() => {
      challenge(
        sql,
        {
          teamId: found.team_id,
          personId,
          guildId,
          userId: actor.id,
          rankRoles: rankRoles(core),
          roles: actor.roles,
          admin: false,
          staff: false,
          review: isReviewGuild(guildId),
          now: Math.floor(Date.now() / 1000),
        },
        found.game_id,
      );
      sql.exec(
        "UPDATE review_told SET again_at=NULL WHERE person_id=? AND game_id=?",
        personId,
        found.game_id,
      );
    });
    const reviews = new URL(webUrl(playerPaths.hone, guildId));
    reviews.searchParams.set("team", found.team_id);
    reviews.searchParams.set("section", "review");
    return answerTo(
      context,
      view({
        body: [text("### Removed from your reviews")],
        ways: [press("myreview", reviews.href)],
      }),
    );
  };
}

/** "Practice it": the drill that teaches it, in the message's place, and the way back. */
const drill: TeamHandler = (context) => {
  const { core, actor } = context;
  const { sql, kv } = core.storage;
  const personId = personOf(sql, actor.id);
  const guildId = kv.get<string>("guild-id");
  const found = personId ? told(sql, personId, gameOf(context)) : undefined;
  if (!personId || !guildId || !found) return gone(context);
  const [best] = plusMember(sql, found.team_id, personId)
    ? clipsOf(sql, found.team_id, personId, found.game_id)
    : [];
  if (!best) return gone(context);
  const shown = drillPicture(
    core,
    found.team_id,
    best.finding.key,
    best.clip.print?.number?.toString(),
  );
  if (!shown) return gone(context);
  return answerTo(
    context,
    view({
      picture: shown.picture,
      body: [text(shown.words)],
      ways: [press("back", dmId(guildId, found.game_id, "review-keep"))],
    }),
  );
};

export const REVIEW_HANDLERS: Partial<Record<string, TeamHandler>> = {
  "review-notme": notMe("ask"),
  "review-mismatch": notMe("report"),
  "review-keep": notMe("back"),
  "review-drill": drill,
};

// A merged game's rows follow it; one already told of the game that stays keeps its own.
onGameMerged(
  "review_told",
  (sql, from, to) => {
    if (!installed(sql)) return;
    sql.exec(
      "UPDATE OR IGNORE review_told SET game_id=? WHERE game_id=?",
      to,
      from,
    );
    sql.exec("DELETE FROM review_told WHERE game_id=?", from);
  },
  { tables: ["review_told"] },
);
