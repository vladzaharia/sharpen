import { runModuleStep } from "../core/delivery";
import { onLinkChanged } from "../core/links";
import type { Core, Module } from "../core/module";
import {
  ALERT_POSTS,
  alertNoticeReady,
  alertNoticeSent,
  alertWakes,
  dispatchAlerts,
} from "./alerts";
import { autoPublish, autoPublishWakes } from "./auto-publish";
import { SEAT_POST, seatPost } from "./captain/first-evening";
import {
  handoverEdit,
  handoverPrefix,
  handoverReady,
  handoverSent,
  handoverWake,
  sweepHandovers,
} from "./captain/handover";
import { QUESTION_POST, questionPost } from "./captain/question";
import { closeDueQuestions, questionWake } from "./captain/question-store";
import { WORD_POST, wordPost } from "./captain/words";
import {
  captainDayEdit,
  captainDayPrefix,
  captainDayReady,
  captainDaySent,
  captainDayWakes,
  sweepCaptainDay,
} from "./captain-day";
import { BENCH_POST, benchPost, benchWakes, planBench } from "./captain-ticket";
import { changeTick, changeWake } from "./change-notices";
import { clipNoticeReady } from "./coaching/clip-sends";
import { jobSheetsResponse } from "./coaching/job-sheets";
import { deliverReserved, reservedWake } from "./coaching/jobs";
import { againWake, deliverAgain, type Settled } from "./coaching/record/again";
import { bodiesWake, deliverBodies } from "./coaching/record/bodies";
import { deliverGoals, goalsWake } from "./coaching/record/goals";
import { savedSheetsResponse } from "./coaching/saved-sheets";
import { scoutResponse } from "./coaching/scout";
import { autoScoutResponse } from "./coaching/scout-run";
import {
  detectDiscipline,
  disciplineNoticeReady,
  disciplineWakes,
  isDisciplineNotice,
} from "./discipline-alerts";
import { routeTeam } from "./discord";
import { teamBroken, teamOn, teamOwns } from "./discord-controls";
import {
  gamedayWake,
  pruneGamedayOps,
  pruneInteractionReplies,
} from "./gameday";
import { onGameChanged } from "./games";
import { joinAnswerReady } from "./join-discord";
import { JOIN_POST, joinPost } from "./join-post";
import {
  endDeletedJoins,
  joinAnswerPrefix,
  joinWakes,
  settleJoins,
} from "./join-requests";
import { leagueAlert } from "./league/alerts";
import { leagueJobResponse, leagueWake, runLeagueJobs } from "./league/jobs";
import { leagueLogoWake, syncLeagueLogos } from "./league/logos";
import {
  answeredForDone,
  draftLineups,
  draftWakes,
  gameDayEditTarget,
  messagesInstalled,
  movedManyDone,
  noticeReady,
  noticeWakes,
  planNotices,
  prunePicks,
  recordGameDayDm,
  unreachedIds,
} from "./nudges";
import { editEndedOffers, editEphemeralOffers } from "./offer-discord";
import { offerTick, offerWakes, withdrawGameOffers } from "./offer-store";
import { reviewNoticeReady, reviewWakes, tellReviews } from "./review-told";
import { scheduleWakes, syncScheduleAlerts } from "./schedule-alerts";
import { countEvenings, eveningWake } from "./season-goal-evenings";
import { keepReachedGames } from "./season-goals-store";
import { seasonNewsPrefix, sweepSeasonNews } from "./season-news";
import { captainEdit, captainReady, captainSent } from "./sub-captain";
import { askEdit, askEditReady } from "./sub-messages";
import {
  askCaptains,
  askWakes,
  finalEdit,
  finalReady,
  finalSent,
} from "./ticket/captain";
import {
  sweepWants,
  wantsPrefix,
  wantsReady,
  wantsSent,
  wantsWake,
} from "./wants";
import "./merge-owners";
import { matchTick } from "./players-discord";
import {
  gameCard,
  gameWeek,
  goneReady,
  goneSent,
  nextPlanning,
  planGamePosts,
} from "./posts";
import { teamProfileSection } from "./profile";
import { rinkWake, syncRinks } from "./rink/link";
import { markTimeChanged } from "./roster";
import { seedRules } from "./rules/store";
import { TEAM_SCHEMA_MIGRATIONS } from "./schema";
import { seasonTick } from "./season";
import {
  markDirty,
  markPersonDirty,
  modelWake,
  refreshModels,
} from "./smartmatch/store";
import {
  askEditPrefix,
  captainPrefix,
  keepSubAskMessage,
  recordSubAskSent,
} from "./sub-asks";
import { subNoticeReady } from "./subs-discord";
import { shareWhoComes, whoComesWake } from "./who-comes/store";

/** What the other parts of the module do when a game is called off, restored or moved: games.onChanged tells each one. */
onGameChanged(({ sql, gameId, now, kind }) => {
  if (kind === "restored") return;
  withdrawGameOffers(sql, gameId, now);
  if (kind === "moved") markTimeChanged(sql, gameId);
});

/** A league link changed: the lineup model reads it on its next tick. */
onLinkChanged(({ sql, kind, subjectId, now }) => {
  if (kind === "player-league") markPersonDirty(sql, subjectId, now);
  else markDirty(sql, subjectId, now);
});

/** Teams. On by default; a manager turns it off in Settings (settings design 2.2). */
/** A request for a sub went out: it counts against the day, and where it landed is kept. */
function subAskSent(
  core: Core,
  noticeId: string,
  userId: string,
  sent?: { channelId: string; messageId: string },
) {
  const { sql } = core.storage;
  recordSubAskSent(sql, noticeId, userId, Math.floor(Date.now() / 1000));
  if (sent) keepSubAskMessage(sql, noticeId, userId, sent);
}

type NoticeReady = NonNullable<Module["noticeReady"]>;
/** Who answers whether a notice still goes, by how its id begins. The first match counts. */
const NOTICE_READY: [string, NoticeReady][] = [
  [seasonNewsPrefix, () => "send"],
  [wantsPrefix, wantsReady],
  [handoverPrefix, handoverReady],
  [joinAnswerPrefix, joinAnswerReady],
  [captainDayPrefix, captainDayReady],
  ["final:", finalReady],
  ["clip:", (core, id) => clipNoticeReady(core.storage.sql, id)],
  ["review:", reviewNoticeReady],
  ["review-again:", reviewNoticeReady],
  ["ca:", alertNoticeReady],
  ["ca-kept:", alertNoticeReady],
  ["sub:", subNoticeReady],
  [askEditPrefix, askEditReady],
  [captainPrefix, captainReady],
];

export const teamModule: Module = {
  id: "team",
  migrations: TEAM_SCHEMA_MIGRATIONS,
  enabled: (core) => teamOn(core) && !teamBroken(core),
  owns: teamOwns,
  route: routeTeam,
  posts: {
    "game-card": gameCard,
    "game-week": gameWeek,
    "league-alert": leagueAlert,
    ...ALERT_POSTS,
    [BENCH_POST]: benchPost,
    [JOIN_POST]: joinPost,
    [SEAT_POST]: seatPost,
    [WORD_POST]: wordPost,
    [QUESTION_POST]: questionPost,
  },
  wake: (core) => {
    // One failing source must not hide the other's wake; retry the failed one in a minute.
    const retry = Date.now() + 60_000;
    const times: number[] = [];
    for (const source of [
      () => nextPlanning(core, Math.floor(Date.now() / 1000)),
      () => leagueWake(core),
      () => noticeWakes(core, Math.floor(Date.now() / 1000)),
      () => reviewWakes(core, Math.floor(Date.now() / 1000)),
      () => draftWakes(core, Math.floor(Date.now() / 1000)),
      () => leagueLogoWake(core),
      () => offerWakes(core.storage),
      () => alertWakes(core, Math.floor(Date.now() / 1000)),
      () => joinWakes(core.storage.sql, Math.floor(Date.now() / 1000)),
      () => disciplineWakes(core, Math.floor(Date.now() / 1000)),
      () => scheduleWakes(core, Math.floor(Date.now() / 1000)),
      () => autoPublishWakes(core, Math.floor(Date.now() / 1000)),
      () => askWakes(core, Math.floor(Date.now() / 1000)),
      () => captainDayWakes(core, Math.floor(Date.now() / 1000)),
      () => benchWakes(core, Math.floor(Date.now() / 1000)),
      () => gamedayWake(core.storage.sql),
      () => eveningWake(core, Math.floor(Date.now() / 1000)),
      () => reservedWake(core.storage.sql),
      () => bodiesWake(core.storage.sql),
      () =>
        againWake(
          core.storage.sql,
          Date.now(),
          core.storage.kv.get<Settled>("again-nets"),
          !!core.env?.HONE_LEARNING,
        ),
      () => goalsWake(core.storage.sql),
      () => rinkWake(core),
      () => modelWake(core, Date.now()),
      () => whoComesWake(core, Date.now()),
      () => {
        const at = changeWake(core.storage.sql);
        return at === null ? [] : [at];
      },
      () => questionWake(core.storage.sql),
      () => handoverWake(core),
      () => wantsWake(core, Math.floor(Date.now() / 1000)),
    ]) {
      try {
        times.push(...source());
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "module_wake_failed",
            module: "team",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        times.push(retry);
      }
    }
    return times;
  },
  tick: async (core) => {
    // Before planning: an archived season plans nothing, a started one plans its cards.
    await runModuleStep(core.storage, "team", "tick:season", async () => {
      seasonTick(core, Math.floor(Date.now() / 1000));
      sweepSeasonNews(core, Math.floor(Date.now() / 1000));
    });
    await runModuleStep(core.storage, "team", "tick:rules", async () => {
      seedRules(core.storage);
    });
    await runModuleStep(core.storage, "team", "tick:evenings", async () => {
      countEvenings(core, Math.floor(Date.now() / 1000));
      keepReachedGames(core.storage.sql);
    });
    await runModuleStep(core.storage, "team", "tick:handovers", async () =>
      sweepHandovers(core, Math.floor(Date.now() / 1000)),
    );
    await runModuleStep(core.storage, "team", "tick:questions", async () => {
      closeDueQuestions(core.storage.sql, Math.floor(Date.now() / 1000));
    });
    await runModuleStep(core.storage, "team", "tick:plan", async () => {
      planGamePosts(core, Math.floor(Date.now() / 1000));
    });
    await runModuleStep(core.storage, "team", "tick:final-asks", async () => {
      await askCaptains(
        core,
        Math.floor(Date.now() / 1000),
        core.env?.DISCORD_BOT_TOKEN,
      );
    });
    await runModuleStep(core.storage, "team", "tick:lineups", async () => {
      const now = Math.floor(Date.now() / 1000);
      draftLineups(core, now);
      autoPublish(core, now);
    });
    await runModuleStep(core.storage, "team", "tick:notices", async () => {
      planNotices(core, Math.floor(Date.now() / 1000));
      prunePicks(core, Math.floor(Date.now() / 1000));
    });
    await runModuleStep(core.storage, "team", "tick:league", () =>
      runLeagueJobs(core),
    );
    await runModuleStep(core.storage, "team", "tick:rinks", () =>
      syncRinks(core),
    );
    await runModuleStep(core.storage, "team", "tick:coaching", () =>
      deliverReserved(core),
    );
    await runModuleStep(core.storage, "team", "tick:bodies", () =>
      deliverBodies(core),
    );
    // After everything a person waits for.
    await runModuleStep(core.storage, "team", "tick:again", () =>
      deliverAgain(core),
    );
    await runModuleStep(core.storage, "team", "tick:goals", () =>
      deliverGoals(core),
    );
    await runModuleStep(core.storage, "team", "tick:lineup-model", async () => {
      refreshModels(core, Date.now());
    });
    await runModuleStep(core.storage, "team", "tick:who-comes", async () => {
      await shareWhoComes(core, Date.now());
    });
    await runModuleStep(core.storage, "team", "tick:match", async () => {
      matchTick(core);
    });
    await runModuleStep(core.storage, "team", "tick:logos", () =>
      syncLeagueLogos(core),
    );
    await runModuleStep(core.storage, "team", "tick:offers", async () => {
      offerTick(core.storage);
    });
    await runModuleStep(
      core.storage,
      "team",
      "tick:join-requests",
      async () => {
        const now = Math.floor(Date.now() / 1000);
        await endDeletedJoins(core, now);
        settleJoins(core.storage.sql, now);
      },
    );
    await runModuleStep(core.storage, "team", "tick:alerts", () => {
      detectDiscipline(core, Math.floor(Date.now() / 1000));
      syncScheduleAlerts(core, Math.floor(Date.now() / 1000));
      return dispatchAlerts(core, Math.floor(Date.now() / 1000));
    });
    await runModuleStep(core.storage, "team", "tick:changes", () =>
      changeTick(core, unreachedIds),
    );
    await runModuleStep(core.storage, "team", "tick:captain-day", async () => {
      sweepCaptainDay(core, Math.floor(Date.now() / 1000));
      sweepWants(core, Math.floor(Date.now() / 1000));
      planBench(core, Math.floor(Date.now() / 1000));
    });
    await runModuleStep(core.storage, "team", "tick:offer-edits", () =>
      (async () => {
        await editEndedOffers(core);
        await editEphemeralOffers(core);
      })(),
    );
    await runModuleStep(core.storage, "team", "tick:reviews", async () => {
      tellReviews(core, Math.floor(Date.now() / 1000));
    });
    await runModuleStep(core.storage, "team", "tick:gameday", async () => {
      pruneGamedayOps(core.storage.sql, Date.now());
      pruneInteractionReplies(core.storage.sql, Date.now());
      if (messagesInstalled(core.storage.sql))
        core.storage.sql.exec(
          "DELETE FROM person_messages WHERE starts_at < ?",
          Math.floor(Date.now() / 1000) - 86400,
        );
    });
  },
  noticeReady: (core, noticeId) =>
    NOTICE_READY.find(([start]) => noticeId.startsWith(start))?.[1](
      core,
      noticeId,
    ) ??
    (noticeId.includes(":gone:") ? goneReady(core, noticeId) : undefined) ??
    (isDisciplineNotice(noticeId)
      ? disciplineNoticeReady(core, noticeId)
      : noticeReady(core, noticeId)),
  noticeDone: (core, noticeId) => {
    movedManyDone(core, noticeId);
    answeredForDone(core, noticeId);
  },
  noticeSent: (core, noticeId, userId, sent) => {
    if (sent && noticeId.includes(":gone:")) goneSent(core, noticeId);
    if (sent && noticeId.startsWith(wantsPrefix)) wantsSent(core, noticeId);
    return noticeId.startsWith(handoverPrefix)
      ? handoverSent(core, noticeId, sent)
      : noticeId.startsWith(captainDayPrefix)
        ? captainDaySent(core, noticeId, sent)
        : noticeId.startsWith("final:")
          ? finalSent(core, noticeId, sent)
          : noticeId.startsWith("ca:") || noticeId.startsWith("ca-kept:")
            ? alertNoticeSent(core, noticeId)
            : noticeId.startsWith("sub:")
              ? subAskSent(core, noticeId, userId, sent)
              : noticeId.startsWith(captainPrefix)
                ? captainSent(core, noticeId, sent)
                : recordGameDayDm(core, noticeId, userId, sent);
  },
  noticeEdit: (core, noticeId) =>
    finalEdit(core, noticeId) ??
    askEdit(core, noticeId) ??
    captainEdit(core, noticeId) ??
    captainDayEdit(core, noticeId) ??
    handoverEdit(core, noticeId) ??
    gameDayEditTarget(core, noticeId),
  league: (core, jobId, response) => {
    scoutResponse(core, jobId, response);
    autoScoutResponse(core, response);
    jobSheetsResponse(core, response);
    leagueJobResponse(core, jobId, response);
    // Last: it looks at the results the page has brought.
    savedSheetsResponse(core, response);
  },
  // The profile card is the member's own, shown to them alone.
  profileSection: (core, personId) =>
    teamProfileSection(core, personId, personId),
};
