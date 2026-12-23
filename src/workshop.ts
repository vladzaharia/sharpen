import { DurableObject } from "cloudflare:workers";
import { Temporal } from "@js-temporal/polyfill";
import { activityMember } from "./accounts/session";
import {
  guildActor,
  guildDetails,
  guildStanding,
  type KeptServers,
  SignIns,
  sessionDirectory,
} from "./auth";
import {
  botChannelPermissions,
  type ChannelOverwrite,
  canViewChannel,
  channelFits,
  channelPermissions,
  hasPanelPermissions,
  hasPostPermissions,
  healthReads,
  knownSlotHealth,
  memberMayPost,
  slotHealth,
  validateSlotChannel,
} from "./channel-permissions";
import {
  ACCESS_ERRORS,
  CA_ONLY,
  CAL_LINK_REFUSED,
  CAL_ZONE_REFUSED,
  CHANNEL_MEMBER_REFUSED,
  confirmPasses,
  counted,
  cycles as cyclesCount,
  EDITOR_REFUSED,
  EQUIPMENT_ON_DASHBOARD,
  GAME_DAY,
  HOLLOW_CHANGE_DETAIL,
  HOLLOW_CHANGE_NEEDS,
  HOLLOW_CHANGE_ORDER,
  HOLLOW_CHANGE_PASSES,
  HOLLOW_CHANGE_RULE,
  KEEP_OURS,
  LEAGUE_CHOOSE,
  LEAGUE_FETCH_NEEDS_LEAGUE,
  MODULE_OFF,
  NO_RESERVATION,
  OPEN_EQUIPMENT,
  OPEN_LEAGUE,
  OPEN_SETTINGS,
  OPEN_TEAMS,
  PASSES,
  POST_DELETED,
  POST_DENIED,
  POST_FAILED,
  POST_NO_CHANNEL,
  POST_REJECTED,
  pairs,
  passesPerBlade,
  REQUEST_HOLLOW_AVAILABLE,
  REQUEST_HOLLOW_INVALID,
  REQUEST_OUT_OF_DATE,
  RESERVATION_CHANGED,
  RINK_UNAVAILABLE,
  SCHEDULE_REFUSED,
  SERVER_PAUSED,
  SERVER_PAUSED_OPEN,
  SESSION_IN_PROGRESS,
  SETTINGS_STALE,
  SETTINGS_UNKNOWN,
  SETUP_PANEL_CHANGED,
  SETUP_RUNNING,
  SETUP_STEPS_OPEN,
  SHARPENING_OFF,
  SLOT_CHANNEL_REFUSED,
  STICK_PUCK_UNAVAILABLE,
  TEAMS_OFF,
  TEAMS_ON_DASHBOARD,
  TEAMS_UNAVAILABLE,
  TEAMS_UNAVAILABLE_NOTICE,
  teamOffRefusal,
  USE_LEAGUE,
} from "./copy";
import {
  type Access,
  canSwitchModules,
  computeAccess,
  linkedTeamRoles,
  staffGrants,
} from "./core/access";
import { type AppGrants, appGrants } from "./core/apps";
import {
  activeBackoff,
  callKind,
  enqueueNotice,
  type KindResult,
  moduleWake,
  postNonce,
  recordKindFailure,
  runModuleStep,
} from "./core/delivery";
import { isMutationId, pruneWebReceipts, runMutation } from "./core/ledger";
import { CORE_MIGRATIONS, runMigrations, seedOnStart } from "./core/migrations";
import {
  type Core,
  MODULES,
  type Module,
  type Post,
  type PostKind,
  type ProfileSection,
  postKinds,
} from "./core/module";
import {
  CHANNEL_SLOTS,
  enabledModules,
  INIT_STEPS,
  type InitStep,
  interactionAction,
  isModuleId,
  MODULE_IDS,
  type ModuleId,
  moduleOn,
  modulesOf,
  ROLE_SLOTS,
  refusingModule,
  type SlotId,
  setModule,
  stepOf,
  switchesModules,
} from "./core/module-registry";
import {
  closeOfferOnReservation,
  endOffers,
  offerCounts,
  offersOn,
  requestOfferSweep,
  withdrawSessionOffers,
  withdrawSurplus,
} from "./core/offers";
import { officeAccess, officeAttention } from "./core/office";
import {
  finishSetup,
  type InitState,
  markStep,
  markTurnedOn,
  moduleChoices,
  moduleOffered,
  readInit,
  readOnboarding,
  type SetupView,
  setupView,
  stepEntries,
  writeInit,
} from "./core/onboarding";
import {
  ABSENCE_GRACE_MS,
  auditRows,
  cleanSummary,
  DIRECTORY_ACTIONS,
  departed,
  findServer,
  finishGeneration,
  HEARTBEAT_MS,
  halted,
  listServers,
  markRemoved,
  openGeneration,
  type PlatformSummary,
  recordOperatorAction,
  recordOperatorAdmin,
  recordPage,
  recordSummary,
  removedServers,
  unchangedServers,
} from "./core/platform";
import { isReviewGuild } from "./core/review-scope";
import { SECTION_STORES } from "./core/section-stores";
import {
  isSectionId,
  mayEdit,
  SECTIONS,
  type SectionId,
  validateSection,
  valueAt,
  viewableFields,
} from "./core/sections";
import {
  SCRUB_READS,
  SCRUB_RETRY_MS,
  scrubSlotChannels,
  scrubWake,
  verifyPostChannel,
} from "./core/slot-scrub";
import {
  channelOf,
  clearRefused,
  heldChannels,
  recordVerified,
  resolveChannel,
  resolveRole,
  snapshotPending,
  teamPostChannel,
  verifiedChannels,
} from "./core/slots";
import {
  freePlace,
  freeTeamEmojis,
  holdPlace,
  releaseLogo,
  reserveLogo,
  restoreTeamEmojis,
  TeamLogos,
} from "./core/team-logos";
import { checkTeamText } from "./core/team-text";
import { readTourProgress, writeTourProgress } from "./core/tour-progress";
import {
  DEMO_TOUR,
  KNOWN_TOURS,
  type TourDescriptor,
  type TourRank,
  tourById,
  toursFor,
} from "./core/tours";
import type { CreditGrant } from "./credits/catalog";
import { checkGrant, type GrantResult, giveCredits } from "./credits/grants";
import { type CreditPage, creditStatement } from "./credits/ledger";
import { platformCredits, type ReportPage } from "./credits/report";
import {
  DiscordError,
  discordRequest,
  discordUpload,
  type RateInfo,
} from "./discord";
import {
  forget,
  heldForm,
  hold,
  offersForm,
  remember,
  reopen,
} from "./discord/held";
import { todaysInteraction } from "./discord/old-ids";
import { outsideServer, refuse, refused, says } from "./discord/refusals";
import { type Clock, type NoticeRing, rung, waitsUntil } from "./discord/rings";
import {
  COMPONENTS_V2,
  escapeMarkdown,
  forServer,
  playerSharpeningLink,
  webUrl,
  withWebOrigin,
} from "./discord-layout";
import {
  historyMessage,
  profileMessage,
  registrationModal,
} from "./discord-profiles";
import { requestsMessage } from "./discord-requests";
import {
  catalogueMessage,
  completionModal,
  equipmentTarget,
  hollowModal,
  managementMessage,
  modalValue,
  onPrivate,
  privateMessage,
  privateReply,
  remainingModal,
  renderPanel,
  richMessage,
  ringMessage,
  ringTarget,
  sessionModal,
  sharpenerNotes,
  statisticsMessage,
  usageModal,
  walkInModal,
} from "./discord-ui";
import {
  componentEmoji,
  type EmojiName,
  hollowSize,
  hollowWords,
  textEmoji,
} from "./emojis";
import type { Env } from "./env";
import {
  type EquipmentOperation,
  type EquipmentSnapshot,
  freshEquipment,
  type RingHistory,
} from "./equipment";
import { SkippedHour, UNREAD } from "./errors";
import {
  bookable,
  commonHollowIds,
  HOLLOW_CATALOG,
  type HollowStock,
  hollowImage,
  hollowLabel,
} from "./hollows";
import {
  type ActivityCommand,
  clearActivities,
  deliverActivities,
  nextActivity,
  setActivity,
} from "./mobile/activities";
import { activityGame, deviceAgenda } from "./mobile/agenda";
import type { DeviceApp } from "./mobile/model";
import {
  cancelButton,
  InputError,
  parseSession,
  phase,
  type Reservation,
  renderSession,
  reservationCard,
  type SessionConfig,
  type WalkIn,
} from "./model";
import { officeCounts, officeSummary } from "./office-home";
import { type Drawn, postPicture, refusesFile } from "./pictures/post";
import { outgoing } from "./pictures/spec";
import type { Painter } from "./pictures/store";
import type { FilmConfirmation, FilmResult } from "./platform-film";
import {
  type PlayerEnv,
  parsePlayerAction,
  runPlayerAction,
  SHARPENING_ACTIONS,
} from "./player/actions";
import { gamesOf, playerTeams } from "./player/games";
import { playerRead } from "./player/home";
import {
  ownPlayerIdentity,
  registrationTeams,
  savedRegistration,
} from "./player/registration";
import type { PlayerReply, PlayerView } from "./player/views";
import {
  type GuildMember,
  newLabelCode,
  Profiles,
  type SkateLabel,
  validCode,
} from "./profiles";
import {
  type AllowedMentions,
  avatarHash,
  type CommandOption,
  canInteract,
  type Interaction,
  isSnowflake,
  type MemberStatus,
  type Message,
  type MessageRows,
  noMentions,
} from "./protocol";
import {
  addCalendarDays,
  leadDays,
  nextDate,
  nextOccurrence,
  parseRepeat,
  type RepeatSchedule,
} from "./recurrence";
import { ringStatus } from "./ring-status";
import { cleanServerName } from "./server-name";
import { sessionListed } from "./session-listing";
import {
  matchesSessionEdit,
  reservationArrival,
  sessionLifecycle,
  sessionStatus,
  WORK_GRACE_SECONDS,
  workEndsAt,
  workOpen,
} from "./session-state";
import {
  type Actor,
  canSchedule,
  DEFAULT_SETTINGS,
  isAdmin,
  isOperator,
  type Settings,
} from "./settings";
import { settingsFacts } from "./settings-facts";
import { sha256Hex } from "./sha256";
import {
  drainEquipment,
  nextEquipmentAttempt,
  queueEquipmentChange,
} from "./sharpening/equipment-outbox";
import { sharpeningModule, sharpeningOn } from "./sharpening/module";
import {
  dropSettledNotices,
  SETTLED_NOTICE_DELAY_MS,
  settledNoticeId,
  settledNoticesDue,
  UNDO_MS,
  withdrawSettledNotices,
} from "./sharpening/settled-notices";
import { ringCycles, waitingOrder } from "./sharpening/work";
import { signInJersey } from "./sign-in-jersey";
import { forgetDepartedGoing, icePick as pickIce } from "./stick-puck/going";
import { withdrawalWake, withdrawInterest } from "./stick-puck/interest";
import type { SessionKind } from "./stick-puck/types";
import { logMembers, syncHistory } from "./sync-history";
import {
  caThreadNote,
  caUnadded,
  checkThreadAgain,
  forgetTeamThreads,
} from "./team/alerts";
import { dismissAnnouncement } from "./team/announcements";
import { blockList, changeBlock } from "./team/blocks";
import { opponentLogoPath } from "./team/card";
import { iceCatalog, iceChange } from "./team/coaching/ice-service";
import { suggestSweater } from "./team/coaching/ice-source";
import {
  commitReceipt,
  type Reply as HoneReply,
  type Ticket as HoneTicket,
  type Update as HoneUpdate,
  runner as iceRunner,
  videoJobs,
} from "./team/coaching/jobs";
import {
  filmCharges,
  filmStatus,
  reconcileFilm,
} from "./team/coaching/reconciliation";
import {
  drainReplayCleanup,
  replayCleanupWake,
} from "./team/coaching/replay-cleanup";
import { filmRates, videoUsage } from "./team/coaching/resources";
import {
  coachingAccess,
  coachingPanel,
  type HoneSurface,
} from "./team/coaching/service";
import { drainStudies } from "./team/coaching/study-index";
import { studyAlarm } from "./team/coaching/study-store";
import {
  eventAction,
  type MediaAction,
  mediaOperation,
  videoOperation,
} from "./team/coaching/video-service";
import type { CoachingActor } from "./team/coaching/view";
import { contactLimits } from "./team/contact";
import {
  applyDisciplineAction,
  disciplineView,
  isDisciplineAction,
  todayIn,
} from "./team/discipline";
import { ownDiscipline, recordOwnAppeal } from "./team/discipline-own";
import { openWarnings } from "./team/discipline-record";
import { applyWarningAction, isWarningAction } from "./team/discipline-warning";
import { teamBroken, teamOn } from "./team/discord-controls";
import { DM_ID, dmGuild, dmRows } from "./team/dm";
import { applyApprovalAction, isApprovalAction } from "./team/eligibility";
import { memberEvent } from "./team/event-answers";
import { ianaZone } from "./team/league/zone";
import "./team/suspension-refresh";
import { saveDefault, serverDefault } from "./team/defaults";
import {
  applyGamedayOp,
  type GamedayLinks,
  GamedayRefusal,
  gamedayGame,
  gamedayOpKey,
  gamedayTeam,
  gamedayTeams,
  gamedayToday,
  type OpResult,
  type RefusalCode,
  refusing,
  touchGame,
} from "./team/gameday";
import * as bench from "./team/gameday-bench";
import {
  applyCaptainOp,
  chooseMethod,
  gamedayDiscipline,
  isCaptainAction,
} from "./team/gameday-captain";
import { applyGameOp, isGameAction } from "./team/gameday-games";
import {
  gamedayCalendar,
  gamedayHome,
  gamedayPlayers,
} from "./team/gameday-home";
import { applyLineupOp, isLineupAction } from "./team/gameday-lineup";
import { applyPenaltyOp, isPenaltyAction } from "./team/gameday-penalties";
import {
  addGame,
  allow,
  cancelGame,
  deleteGame,
  editGame,
  type GameFilter,
  gamesView,
  gameWho,
  listGames,
  type NewGame,
  overview,
  readableTeams,
  readGame,
  restoreGame,
  retryGamePost,
  type Who,
} from "./team/games";
import {
  finishHoneRefresh,
  serverHoneEnabled,
  setServerHone,
  setTeamHone,
} from "./team/hone";
import {
  ACTIVE_FROM,
  activeWhere,
  fetchChoiceOpen,
} from "./team/league/active";
import type { FeedStatus } from "./team/league/feed";
import {
  checkAgain,
  requestReplan,
  syncNow,
  syncNowStatus,
  uploadFile,
} from "./team/league/jobs";
import {
  denyHosts,
  LEGACY_LINK_KEY,
  linkAad,
  linkHash,
  linkKeys,
  linkServers,
  sealLink,
} from "./team/league/link-secret";
import {
  coreLogoPorts,
  leagueLogoStates,
  retryLogo,
} from "./team/league/logos";
import { leagueRoster } from "./team/league/matching";
import {
  dashboardLink,
  leagueFeatures,
  offers,
  teamOffers,
} from "./team/league/offer";
import { leagueView } from "./team/league/page";
import type { FeedResponse, LinkFailure } from "./team/league/provider";
import { leagueSource } from "./team/league/source";
import { leagueSourceView, leagueTeamOptions } from "./team/league/source-view";
import {
  DEFAULT_ZONE,
  LEAGUE_SOURCE_IDS,
  sourceOf,
  sourceOff,
} from "./team/league/sources";
import { SOURCE_RUNTIMES } from "./team/league/sources/runtimes";
import {
  dropLinkBody,
  resetLinkRead,
  setTeamSource,
  settleFeed,
} from "./team/league/stop";
import { readStoredLink } from "./team/league/stored-link";
import { decideReview } from "./team/league/sync";
import { personFacts, teamFacts } from "./team/list-people";
import {
  applyMergeAction,
  isMergeAction,
  joinCandidates,
  joinPreview,
} from "./team/merge";
import { teamMessages } from "./team/messages";
import { meView } from "./team/my-games";
import {
  cancelledInDm,
  hasOffer,
  offerEnded,
  reservedMessage,
  swapOffer,
} from "./team/offer-discord";
import {
  declineOffer,
  gameDayWithOffer,
  offerDelivered,
  offerGeneration,
  offerNoticeReady,
  offerUndelivered,
  recordOfferMessage,
  ridesGameDay,
  withdrawMisfitOffers,
} from "./team/offer-store";
import { overviewGames } from "./team/overview-games";
import { teamPage, writeRank } from "./team/page";
import { forgetPhone, phoneDigest, phoneSource, setPhone } from "./team/phone";
import {
  applyPlayerAction,
  type ClaimOutcome,
  canSeePlayers,
  isPlayerAction,
  type PlayerFilter,
  playersView,
  seasonLink,
} from "./team/players";
import { queueClaimOutcomes } from "./team/players-discord";
import {
  personOf,
  playerKind,
  positionsPerson,
  readPositions,
  savePositions,
} from "./team/positions";
import { importPositions } from "./team/positions-import";
import { followChannels, quietTimes, turnOnCounts } from "./team/posts";
import { effectiveRank, isOnTeam } from "./team/ranks";
import { enterResult } from "./team/result";
import { companyNames } from "./team/rink/company-names";
import {
  confirmRinkTeam,
  forgetTeamRinks,
  linkedCompanies,
  lookupRinkTeam,
  pickRinkGame,
  type RinkStatus,
  rinkFeed,
  rinkView,
  rinkWake,
  settleRinks,
  syncRinks,
  unlinkRinkTeam,
} from "./team/rink/link";
import { memberRoom } from "./team/rink/room";
import { registerRosterStorage } from "./team/roster";
import { applyRuleAction, isRuleAction } from "./team/rules/actions";
import { rulesView } from "./team/rules/api";
import { changeRulebook, rulebookSettings } from "./team/rules/books/settings";
import { gamedayRules } from "./team/rules/gameday";
import { seedRules } from "./team/rules/store";
import {
  findSeason,
  SEASON_ACTIONS,
  seasonAction,
  seasonView,
} from "./team/season";
import { isSeasonChange, seasonRequest } from "./team/season-removal";
import {
  clearGameSettings,
  DEFAULT_TEAM_SETTINGS,
  gameSettings,
  saveGameSettings,
} from "./team/settings";
import { forget as forgetLineupRows } from "./team/smartmatch/store";
import { runTeamSweeps, teamWake } from "./team/sweeps";
import { rebalanceTeam } from "./team/waitlist";
import {
  acceptSuggestions,
  type ChannelState,
  dismissSuggestion,
  recordChannelCheck,
  saveChannel,
  saveRoles,
  teamLinks,
} from "./team-links";
import type { ServerBrand } from "./web-routes";

// Discord rejects these for good, so retrying only burns the invalid-request budget.
const PERMANENT = [400, 403, 404];
/** A settings save that names a seat maximum: seats settle in its transaction. */
const changesSeats = (patch: Record<string, unknown>) =>
  "max_skaters" in patch || "max_goalies" in patch;
// A completed session's final post is published once and never needs another pass.
const LIVE_POSTS =
  "(COALESCE(published_phase, '') <> 'complete' OR revision IS NOT published_revision OR pin = 1)";
/** What the sessions and rings pages read besides the fields a sharpener may view. */
const SHARPENER_OPERATING = [
  "maxSlots",
  "cyclesPerBlade",
  "lowRingPercent",
  "priorityRoleId",
] as const;
/** The settings a rank below manager reads: the viewable fields and the operating ones, and no other key. */
export function sharpenerSettings(
  settings: Settings,
  access: Access,
): Pick<
  Settings,
  | "timeZone"
  | "announcementChannelId"
  | "announcementDaysBefore"
  | (typeof SHARPENER_OPERATING)[number]
> &
  Partial<Pick<Settings, "slotMinutes" | "bookingCloseMinutes">> {
  const out = {} as Settings;
  const target = out as unknown as Record<string, unknown>;
  const paths = [
    ...viewableFields(access).map(({ field }) => field.path ?? field.id),
    ...SHARPENER_OPERATING,
    ...(access.organizer ? ["slotMinutes", "bookingCloseMinutes"] : []),
  ];
  for (const path of paths) {
    const keys = path.split(".");
    const last = keys.pop() as string;
    let node = target;
    for (const key of keys) {
      node[key] ??= {};
      node = node[key] as Record<string, unknown>;
    }
    node[last] = valueAt(settings, path);
  }
  return out;
}
function reportedCut(answer: string | undefined, requested: string) {
  if (answer === "same") return requested;
  if (answer === "change") return null;
  if (answer && HOLLOW_CATALOG.some((ring) => ring.id === answer))
    return answer;
  throw new InputError("Choose the hollow on your skates.");
}
type PendingReply = {
  id: string;
  application_id: string;
  token: string;
  response: string;
  expires_at: number;
  next_attempt: number;
  attempts: number;
};
type RequestRow = {
  user_id: string;
  hollow_id: string;
  note: string;
  created_at: number;
  name: string;
};
/** Team actions whose Captain and Alternate path is Discord or Game Day: the dashboard route is for managers. */
const managerTeamAction = (action: string) =>
  /^(?:game-(?:add|edit|cancel|restore|delete|check-again)|result-enter|settings-team|lineup-method|sync-now|rank-(?:set|clear))$/.test(
    action,
  ) ||
  isPlayerAction(action) ||
  isMergeAction(action);
/** Tries to take down a stray message before giving up on it. */
const STRAY_ATTEMPTS = 20;
// About 15 minutes of backoff before an unpublished post is dead-lettered.
const POST_ATTEMPTS = 20;
/** Posts sent or edited in one alarm pass; a bigger burst spreads over the next passes. */
const POSTS_PER_PASS = 30;
/** Drawing takes CPU time: posts that need more wait for the next pass. */
const DRAWINGS_PER_PASS = 8;
/** Key prefix of a channel hold: Discord said its bucket is empty. A 429 is kept under CHANNEL_REFUSAL. */
const CHANNEL_HOLD = "channelHold:";
const CHANNEL_REFUSAL = "channelRefusal:";
/** No hold from Discord's headers outlasts this. */
const CHANNEL_HOLD_MAX_MS = 60_000;
const deferredPrivate = { type: 5, data: { flags: 64 } };
const SESSION_ACTION =
  /^sharpen:(view|reserve|change|book|cancel):([a-zA-Z0-9-]{1,40})/;
const TOKEN_MS = 14 * 60 * 1000;
/** A Remove that has not ended in this long is taken as dead, and the next one may begin. */
const LEAVE_MS = 60 * 1000;
// How long a live roster poll may trust an earlier operator check.
const LIVE_ROSTER_TRUST_MS = 15 * 1000;
// Every error card offers the way back to what the member was doing.
/** `manager`: only a manager is sent to the league page; anyone else to Game Day. Unknown (no actor): the generic profile control. */
export function errorControls(
  customId = "",
  manager?: boolean,
  /** Where a manager goes from a league alert: League, or the team's page when its source has no League page. */
  leagueLink?: { label: string; url: string },
): MessageRows {
  const button = (label: string, custom_id: string) => ({
    type: 2 as const,
    style: 2 as const,
    label,
    custom_id,
  });
  const session =
    /^sharpen:(?:view|reserve|change|book|cancel|manage|close|confirm-close|complete|finish|walkin|drop|confirm-drop|undo):([a-zA-Z0-9-]{1,40})/.exec(
      customId,
    )?.[1];
  // A refusal from Manage Game's own controls leads back to Manage Game.
  const game =
    /^tm:game:([0-9a-z._-]{1,40}):(?:sync|manage|answers|game|back|for|nudge|nudge-send|(?:in|maybe|out):[0-9a-z._-]+)$/.exec(
      customId,
    )?.[1];
  const components = session
    ? [button("View session", `sharpen:view:${session}`)]
    : /^tm:alert:/.test(customId) && manager !== undefined
      ? [
          {
            type: 2 as const,
            style: 5 as const,
            label: manager ? (leagueLink?.label ?? OPEN_LEAGUE) : GAME_DAY,
            url: manager
              ? (leagueLink?.url ?? webUrl("/league"))
              : webUrl("/apps/gameday"),
          },
        ]
      : game
        ? [button("Manage game", `tm:game:${game}:manage`)]
        : /^(?:profile|teams|tm):/.test(customId)
          ? [button("My profile", "profile:view")]
          : /^hollows:/.test(customId)
            ? [button("Hollows", "hollows:list")]
            : /^sharpen:stats/.test(customId)
              ? [button("Stats", "sharpen:stats:overview")]
              : /^sharpen:create/.test(customId)
                ? [button("New session", "sharpen:new")]
                : [
                    button("View sessions", "sharpen:upcoming"),
                    button("My profile", "profile:view"),
                  ];
  return [{ type: 1, components }];
}
/** The one link from Discord to the dashboard's settings page, for someone who may change settings. */
const settingsLink = () => ({
  type: 2 as const,
  style: 5 as const,
  label: OPEN_SETTINGS,
  url: webUrl("/settings"),
});
/** The private answer to a control that moved to the dashboard; the link only for someone who may make the change. */
const movedToDashboard = (
  title: string,
  mayChange: boolean,
  label: string,
  path: string,
) =>
  refused(title, [
    {
      type: 1,
      components: mayChange
        ? [{ type: 2 as const, style: 5 as const, label, url: webUrl(path) }]
        : [
            {
              type: 2 as const,
              style: 2 as const,
              label: "My profile",
              custom_id: "profile:view",
            },
          ],
    },
  ]);
/** The private answer to an old settings or module control on a posted message. */
const settingsOnDashboard = (admin: boolean) =>
  movedToDashboard(says("settings", {}), admin, OPEN_SETTINGS, "/settings");
// The channel an interaction will post in, when it names one.
function channelTarget(i: Interaction): unknown {
  return (
    i.data?.options?.find((option) => option.name === "channel")?.value ??
    /^sharpen:create:(\d{17,20})$/.exec(i.data?.custom_id ?? "")?.[1]
  );
}
// The channel an interaction names that Discord must confirm, with its slot.
function channelChecks(i: Interaction): [SlotId, unknown][] {
  const destination = channelTarget(i);
  return destination !== undefined && destination !== i.channel_id
    ? [["sharpening.sessions", destination]]
    : [];
}

type SessionSeries = RepeatSchedule & {
  base: SessionConfig;
  days: number;
};
/** A section's own stored values as the settings read carries them: plain values, so they cross the RPC boundary. */
type OwnValues = Record<
  string,
  Record<
    string,
    | string
    | number
    | boolean
    | string[]
    | { value: string; label: string }[]
    | null
  >
>;
type Assignable = Set<string> | "failed" | null;
/** The discipline writes only the dashboard's managers make; Discord and Game Day reach the domain directly. */
const DASHBOARD_DISCIPLINE = new Set([
  "susp-add",
  "susp-edit",
  "susp-lift",
  "susp-restore",
  "susp-game-mark",
]);

/** Calendar links one server may hold (design 5.2). */
const CALENDAR_LINK_CAP = 10;
/** Calendar links a server may set or replace in a day. */
const LINK_SETS_PER_DAY = 20;

class EquipmentPending extends InputError {
  constructor() {
    super("The ring change is still saving. Refresh in a moment.");
  }
}

export class Workshop extends DurableObject<Env> {
  protected get review(): boolean {
    return false;
  }
  protected async afterMigrations(): Promise<void> {}
  private flushing: Promise<void> | undefined;
  private equipmentReplyId: string | null = null;
  private readonly modules: Module[];
  private readonly kinds: Map<string, PostKind>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    registerRosterStorage(ctx.storage);
    this.modules = [
      sharpeningModule({
        config: (id) => this.config(id),
        bookings: (id) => this.bookings(id),
        stock: () => this.stock(),
        expandSeries: () => this.expandDueSeries(),
        fulfilRequests: () =>
          this.ctx.storage.transactionSync(() => this.fulfilRequests()),
      }),
      ...MODULES,
    ];
    this.kinds = postKinds(this.modules);
    ctx.blockConcurrencyWhile(async () => {
      runMigrations(ctx.storage, CORE_MIGRATIONS);
      for (const module of this.modules)
        runMigrations(ctx.storage, module.migrations, module.id);
      if (!teamBroken({ storage: ctx.storage }))
        finishHoneRefresh(ctx.storage, Math.floor(Date.now() / 1000));
      seedOnStart(ctx.storage.sql);
      // Before the first request or alarm after the deploy: channels in use wait for the scrub.
      snapshotPending(ctx.storage);
      if (ctx.storage.kv.get("messageStyle") !== "profile-actions-v1") {
        ctx.storage.sql.exec(
          "UPDATE posts SET revision = revision + 1 WHERE active = 1 AND message_id IS NOT NULL",
        );
        ctx.storage.kv.put("messageStyle", "profile-actions-v1");
        await this.schedule();
      }
      // A server nobody has used since the deploy still runs its scrub, so its posts are not held.
      else if (
        scrubWake(ctx.storage) !== undefined ||
        replayCleanupWake(ctx.storage.sql) !== undefined ||
        studyAlarm(ctx.storage.sql) !== undefined
      )
        await this.schedule();
      await this.afterMigrations();
    });
  }

  private get profiles() {
    return new Profiles(this.ctx.storage.sql);
  }

  async claimLabel(code: string, guildId: string, labelId: string) {
    return this.claim(code, guildId, labelId);
  }
  /** Claims a batch in one call. A code already held is replaced, and the codes stored are returned in order. */
  async claimLabels(
    guildId: string,
    labels: readonly { code: string; labelId: string }[],
  ) {
    return this.ctx.storage.transactionSync(() =>
      labels.map(({ code, labelId }) => {
        let claimed = this.claim(code, guildId, labelId);
        while (!claimed) claimed = this.claim(newLabelCode(), guildId, labelId);
        return claimed;
      }),
    );
  }
  private claim(code: string, guildId: string, labelId: string) {
    if (!validCode(code) || !isSnowflake(guildId))
      throw new InputError("This label is not recognised.");
    const key = `${guildId}:${labelId}`;
    const existing = this.ctx.storage.sql
      .exec<{ code: string }>(
        "SELECT code FROM label_routes WHERE label_id=?",
        key,
      )
      .toArray()[0];
    if (existing) return existing.code;
    const added = this.ctx.storage.sql
      .exec<{ code: string }>(
        "INSERT OR IGNORE INTO label_routes VALUES (?, ?, ?) RETURNING code",
        code,
        guildId,
        key,
      )
      .toArray()[0];
    return added?.code ?? null;
  }
  async resolveLabel(code: string) {
    if (!validCode(code)) throw new InputError("This label is not recognised.");
    return (
      this.ctx.storage.sql
        .exec<{ guild_id: string }>(
          "SELECT guild_id FROM label_routes WHERE code=?",
          code,
        )
        .toArray()[0]?.guild_id ?? null
    );
  }
  private async publishLabels(labels: SkateLabel[], guildId: string) {
    const unclaimed = labels.filter((label) => !label.published_at);
    if (!unclaimed.length) return;
    const codes = await this.env.WORKSHOPS.getByName(
      "label-directory",
    ).claimLabels(
      guildId,
      unclaimed.map((label) => ({ code: label.code, labelId: label.id })),
    );
    this.ctx.storage.transactionSync(() => {
      unclaimed.forEach((label, index) => {
        this.ctx.storage.sql.exec(
          "UPDATE skate_labels SET code=?, published_at=? WHERE id=?",
          codes[index],
          Date.now(),
          label.id,
        );
      });
    });
  }

  async labelInventory(
    actor: Actor,
    query = "",
    state = "",
    batch = "",
    offset = 0,
  ) {
    this.operator(actor);
    this.sharpeningRefusal();
    const guildId = this.serverIdOrNull() ?? "";
    const read = () => this.profiles.labels(query, state, batch, offset);
    await this.publishLabels(
      batch ? this.profiles.batch(batch) : read().labels,
      guildId,
    );
    return { ...read(), batches: this.profiles.batches() };
  }
  async labelDetails(actor: Actor, code: string) {
    this.sharpeningRefusal();
    this.operator(actor);
    const details = this.reviewedLabel(code);
    if (details.label.revoked_at)
      throw new InputError("This QR code was revoked.");
    return details;
  }

  // Bind an editor and its SVG to the same code, assignment and printed identity.
  // An unrelated booking or hollow change must not invalidate a label.
  private reviewedLabel(code: string) {
    const label = this.profiles.label(code);
    const profile = label.profile_id
      ? this.profiles.read(label.profile_id)
      : null;
    const revision = sha256Hex(
      new TextEncoder().encode(
        JSON.stringify([
          label.id,
          label.code,
          label.profile_id,
          label.label,
          label.revoked_at,
          profile?.registered_at,
          profile?.person.name,
          profile?.person.number,
          profile?.team_name,
          profile?.team?.logo_emoji_id,
          profile?.team?.label_color,
        ]),
      ),
    );
    return { label, profile, revision };
  }

  async bootstrap(guildId: string, brand?: { name?: unknown; icon?: unknown }) {
    if (!isSnowflake(guildId)) throw new InputError("Choose a Discord server.");
    this.ctx.storage.kv.put("guild-id", guildId);
    // Only a directory pass carries the listing, so only it says the bot is back.
    const returned = !!brand && this.ctx.storage.kv.delete("absent-since");
    if (returned) this.ctx.storage.kv.delete("logos-retry");
    // The name and icon Discord lists for the server, kept for the sign-in screen. A name that may not be shown clears the old one.
    if (brand) {
      const name = cleanServerName(brand.name);
      if (name)
        this.ctx.storage.kv.put("server-brand", {
          name,
          icon: avatarHash(brand.icon) ?? null,
        });
      else this.ctx.storage.kv.delete("server-brand");
    }
    if (!this.ctx.storage.kv.get("member-sync"))
      this.ctx.storage.kv.put("member-sync", {
        after: "0",
        count: 0,
        next: Date.now(),
        completedAt: null,
        error: null,
      });
    // The rink feed let this server go while it was away.
    if (returned && !this.suspended()) await this.tellRinks();
    await this.schedule();
  }

  /** The server's name and icon as stored, or null when nothing is known or the name may not be shown. Reads storage only. */
  serverBrand(signIn = false): ServerBrand | null {
    const guildId = this.ctx.storage.kv.get<string>("guild-id");
    const brand = this.ctx.storage.kv.get<{
      name: string;
      icon: string | null;
    }>("server-brand");
    const name = cleanServerName(brand?.name);
    const jersey =
      signIn && name && !this.suspended() && this.enabledModules().has("team")
        ? signInJersey(this.ctx.storage.sql, Math.floor(Date.now() / 1000))
        : undefined;
    return guildId && brand && name
      ? {
          name,
          ...(jersey && { jersey }),
          icon: brand.icon ? `/guild-icons/${guildId}/${brand.icon}.png` : null,
        }
      : null;
  }
  /**
   * The bot is no longer in this server: its name and icon are no longer kept, and after a grace period its
   * scheduled work stops. Everything else stays stored.
   */
  async forgetServer() {
    const named = this.ctx.storage.kv.delete("server-brand");
    // Every pass says it again, so a server that already knows has nothing to do.
    if (this.ctx.storage.kv.get("absent-since") !== undefined) {
      if (!named) return;
    } else this.ctx.storage.kv.put("absent-since", Date.now());
    await this.schedule();
  }
  /** Gives a departed server's emojis back to the shared application, or makes them again once it returns. */
  private async moveLogos(away: boolean) {
    const { kv } = this.ctx.storage;
    const state = kv.get<"freeing" | "freed">("logos-away");
    if (away ? state === "freed" : state === undefined) return;
    if ((kv.get<number>("logos-retry") ?? 0) > Date.now()) return;
    const core = this.leagueCore();
    const { env, league } = core;
    if (!env || !league) return;
    const teams = this.ctx.storage.sql
      .exec<{ id: string; name: string }>("SELECT id, name FROM teams")
      .toArray();
    const ports = coreLogoPorts({ ...core, league }, Date.now());
    try {
      if (away) {
        kv.put("logos-away", "freeing");
        // Whatever the team count: a logo can be uploaded without a team row.
        await freeTeamEmojis(
          env,
          league.guildId,
          ports,
          teams.map((team) => team.id),
        );
        kv.put("logos-away", "freed");
      } else {
        await restoreTeamEmojis(env, league.guildId, ports, teams);
        kv.delete("logos-away");
      }
      kv.delete("logos-retry");
    } catch (error) {
      kv.put("logos-retry", Date.now() + 60 * 60_000);
      console.error(
        JSON.stringify({
          event: "team_logos_move_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
  /** When the alarm must next run because the bot left or came back. */
  private absenceWake(now: number): number[] {
    const { kv } = this.ctx.storage;
    const since = kv.get<number>("absent-since");
    const away = departed(kv);
    const logos = kv.get<"freeing" | "freed">("logos-away");
    const due = away ? logos !== "freed" : logos !== undefined;
    return [
      ...(since !== undefined && !away ? [since + ABSENCE_GRACE_MS] : []),
      ...(due && !(away === false && this.suspended())
        ? [Math.max(now + 100, kv.get<number>("logos-retry") ?? 0)]
        : []),
    ];
  }

  async bootstrapGuildDirectory() {
    if (!this.ctx.storage.kv.get("guild-sync"))
      this.ctx.storage.kv.put("guild-sync", {
        after: "",
        next: Date.now(),
        error: null,
      });
    await this.schedule();
  }
  private async syncInstalledGuilds() {
    const job = this.ctx.storage.kv.get<{
      after: string;
      next: number;
      error: string | null;
      gen?: number;
    }>("guild-sync");
    if (!job || job.next > Date.now()) return;
    // A pass is one generation, kept in the job so a retry or a restart continues it.
    const gen = job.gen ?? openGeneration(this.ctx.storage, Date.now());
    // Kept before the first await: a restart continues this pass instead of leaving it unfinished.
    if (job.gen === undefined)
      this.ctx.storage.kv.put("guild-sync", { ...job, gen });
    try {
      const guilds = await discordRequest<
        { id: string; name?: string; icon?: string | null }[]
      >(
        "GET",
        `/users/@me/guilds?limit=200${job.after ? `&after=${job.after}` : ""}`,
        undefined,
        this.env.DISCORD_BOT_TOKEN,
      );
      if (!Array.isArray(guilds)) throw new Error("Invalid server list");
      const listed = guilds
        .filter((guild) => isSnowflake(guild.id))
        .map((guild) => ({
          id: guild.id,
          name: cleanServerName(guild.name) ?? null,
          icon: avatarHash(guild.icon) ?? null,
        }));
      // A server is told its name when it is new, seen again or renamed, not on every pass. A name is recorded only after its server took it, so a failed call is made again.
      const same = unchangedServers(this.ctx.storage, listed);
      for (const guild of guilds)
        if (isSnowflake(guild.id) && !same.has(guild.id))
          await this.env.WORKSHOPS.getByName(guild.id).bootstrap(
            guild.id,
            guild,
          );
      recordPage(this.ctx.storage, gen, listed, Date.now());
      const last = guilds.at(-1)?.id;
      const more = guilds.length === 200 && last && last !== job.after;
      const seen = new Set([
        ...(this.ctx.storage.kv.get<string[]>("guild-seen") ?? []),
        ...guilds.map((guild) => guild.id),
      ]);
      if (more) this.ctx.storage.kv.put("guild-seen", [...seen]);
      else {
        // A whole pass is done: a server it did not list is one the bot has left.
        for (const id of this.ctx.storage.kv.get<string[]>("guild-known") ?? [])
          if (!seen.has(id) && isSnowflake(id)) {
            // First, so that a pass that fails part-way tells this server its name again if it is listed on the retry.
            markRemoved(this.ctx.storage, id, Date.now());
            await this.env.WORKSHOPS.getByName(id).forgetServer();
          }
        this.ctx.storage.kv.put("guild-known", [...seen]);
        this.ctx.storage.kv.delete("guild-seen");
        finishGeneration(this.ctx.storage, gen, Date.now());
      }
      this.ctx.storage.kv.put("guild-sync", {
        ...(more ? { gen } : {}),
        after: more ? last : "",
        next: Date.now() + (guilds.length === 200 ? 1000 : 6 * 60 * 60 * 1000),
        error: null,
      });
      if (!more) await this.remindDepartedServers(seen);
    } catch {
      this.ctx.storage.kv.put("guild-sync", {
        ...job,
        gen,
        next: Date.now() + 30 * 60 * 1000,
        error: "Server discovery failed.",
      });
    }
  }

  /**
   * Tells every server held as removed, and not listed by the pass just finished, that the bot has left. A command
   * can reach a server after it was told, and a removal can be older than what the server keeps. The pass is
   * already stored, so a call that fails waits for the next one.
   */
  private async remindDepartedServers(listed: ReadonlySet<string>) {
    for (const id of removedServers(this.ctx.storage)) {
      if (listed.has(id) || !isSnowflake(id)) continue;
      try {
        await this.env.WORKSHOPS.getByName(id).forgetServer();
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "departed_server_not_told",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }
  }

  private directoryOnly() {
    if (this.ctx.id.name !== "member-directory")
      throw new InputError("Unknown action.");
  }
  /** Directory side: a server's heartbeat. Counts and flags only; anything else is dropped. */
  reportSummary(guildId: string, summary: unknown) {
    this.directoryOnly();
    if (!isSnowflake(guildId)) throw new InputError("Choose a Discord server.");
    recordSummary(this.ctx.storage, guildId, cleanSummary(summary), Date.now());
  }
  /** Directory side: an operator's write, audited. */
  recordPlatformAction(entry: {
    operatorId: string;
    action: string;
    guildId: string;
    detail?: string;
    suspended?: boolean;
    /** A repeat of the same operator's request writes no second row. */
    requestId?: string;
  }) {
    this.directoryOnly();
    if (!DIRECTORY_ACTIONS.includes(entry.action))
      throw new InputError("Unknown action.");
    if (!isSnowflake(entry.guildId) || !isSnowflake(entry.operatorId))
      throw new InputError("Choose a Discord server.");
    const write = () =>
      recordOperatorAction(this.ctx.storage, entry, Date.now());
    return entry.requestId === undefined
      ? write()
      : runMutation(
          this.ctx.storage,
          "mutations",
          `platform-action:${entry.operatorId}:${entry.action}:${entry.requestId}`,
          write,
        );
  }
  /** Directory side: an operator's first use of administrator access on a server. Idempotent. */
  recordOperatorAdmin(operatorId: string, guildId: string) {
    this.directoryOnly();
    if (!isSnowflake(guildId) || !isSnowflake(operatorId))
      throw new InputError("Choose a Discord server.");
    recordOperatorAdmin(this.ctx.storage, { operatorId, guildId }, Date.now());
  }
  /** Directory side: the servers an operator lists. */
  platformServers(after: string | null) {
    this.directoryOnly();
    return listServers(this.ctx.storage, after);
  }
  /** Directory side: one server, or null for an id the directory does not know. */
  platformServer(guildId: string) {
    this.directoryOnly();
    return isSnowflake(guildId) ? findServer(this.ctx.storage, guildId) : null;
  }
  /** Directory side: the latest operator writes. */
  platformAudit() {
    this.directoryOnly();
    return auditRows(this.ctx.storage);
  }
  /** Directory side: the bot has left this server. */
  platformRemoved(guildId: string) {
    this.directoryOnly();
    if (!isSnowflake(guildId)) throw new InputError("Choose a Discord server.");
    markRemoved(this.ctx.storage, guildId, Date.now());
  }
  /** The counts and flags this server reports. No member field. */
  private platformCounts(): PlatformSummary {
    const sql = this.ctx.storage.sql;
    const one = (query: string, ...bindings: unknown[]) => {
      try {
        return sql.exec<{ n: number }>(query, ...bindings).one().n;
      } catch {
        return 0; // a module's table that failed to migrate
      }
    };
    const core = this.slotCore();
    const teamIds = (() => {
      try {
        return sql
          .exec<{ id: string }>("SELECT id FROM teams")
          .toArray()
          .map((row) => row.id);
      } catch {
        return []; // the team module's table failed to migrate
      }
    })();
    const health = CHANNEL_SLOTS.flatMap((slot) =>
      slot.scope === "team"
        ? teamIds.map((id) => knownSlotHealth(core, slot.id, id))
        : [knownSlotHealth(core, slot.id)],
    );
    const modules = modulesOf(this.ctx.storage);
    return {
      modulesOn: MODULE_IDS.filter((id) => moduleOn(modules, id)),
      modulesBroken: MODULE_IDS.filter(
        (id) => this.ctx.storage.kv.get(`module-broken:${id}`) !== undefined,
      ),
      failedPosts: one(
        "SELECT COUNT(*) AS n FROM posts WHERE active = 0 AND last_error IS NOT NULL AND expires_at > ?",
        Date.now(),
      ),
      noticesRetrying: one(
        "SELECT COUNT(*) AS n FROM notices WHERE attempts > 0",
      ),
      cantPost: health.filter((state) => state === "cant-post").length,
      missingSlots: health.filter((state) => state === "missing").length,
      teams: one("SELECT COUNT(*) AS n FROM teams"),
      sessions: one("SELECT COUNT(*) AS n FROM sessions"),
      lastInteractionAt:
        this.ctx.storage.kv.get<number>("last-interaction") ?? null,
    };
  }
  /** Current platform controls come from the server itself, never the last heartbeat. */
  platformSummary() {
    return {
      ...this.platformCounts(),
      suspended: this.suspended(),
      honeEnabled: serverHoneEnabled(this.ctx.storage.sql),
    };
  }
  platformCredits(page: ReportPage) {
    const { storage } = this.ctx;
    if (this.review || teamBroken({ storage })) return null;
    const now = Math.floor(Date.now() / 1000);
    return platformCredits(storage.sql, now, page, (teamId) =>
      filmRates(this.env, this.serverId(), teamId, now),
    );
  }
  async platformGrant(
    grant: CreditGrant,
    operatorId: string,
  ): Promise<GrantResult> {
    const { storage } = this.ctx;
    return this.ctx.blockConcurrencyWhile(async (): Promise<GrantResult> => {
      if (this.review || teamBroken({ storage })) return "unavailable";
      const status = checkGrant(storage.sql, grant, operatorId);
      if (status !== "new") return status;
      const guildId = this.serverId();
      // The directory keeps only a server audit. The receipt identifying a
      // player belongs in that server's Workshop.
      await this.env.WORKSHOPS.getByName(
        "member-directory",
      ).recordPlatformAction({
        operatorId,
        action: "credit-grant",
        guildId,
        requestId: JSON.stringify([guildId, grant.requestId]),
        detail: JSON.stringify([
          grant.teamId,
          grant.userId ? "player" : "team",
          grant.amount,
        ]),
      });
      return storage.transactionSync(() =>
        giveCredits(
          storage.sql,
          grant,
          operatorId,
          Math.floor(Date.now() / 1000),
        ),
      );
    });
  }
  platformFilmCharges(jobId?: string) {
    const { storage } = this.ctx;
    if (this.review || teamBroken({ storage })) return [];
    return filmCharges(storage.sql, jobId);
  }

  async platformReconcileFilm(
    input: FilmConfirmation,
    operatorId: string,
  ): Promise<FilmResult> {
    const { storage } = this.ctx;
    const guildId = this.serverId();
    return this.ctx.blockConcurrencyWhile(async (): Promise<FilmResult> => {
      if (this.review || teamBroken({ storage })) return { status: "stale" };
      const status = filmStatus(storage.sql, input);
      if (status !== "pending") return { status };
      await this.env.WORKSHOPS.getByName(
        "member-directory",
      ).recordPlatformAction({
        operatorId,
        action: "film-reconcile",
        guildId,
        requestId: JSON.stringify([guildId, input.jobId]),
        detail: JSON.stringify([input.jobId, input.maxMicros]),
      });
      return reconcileFilm(storage, input, Math.floor(Date.now() / 1000));
    });
  }
  async platformHone(enabled: boolean, operatorId: string) {
    if (typeof enabled !== "boolean") throw new InputError("Choose on or off.");
    const guildId = this.serverId();
    const storage = this.ctx.storage;
    await this.ctx.blockConcurrencyWhile(async () => {
      if (serverHoneEnabled(storage.sql) === enabled) return;
      const action = enabled ? "hone-on" : "hone-off";
      await this.env.WORKSHOPS.getByName(
        "member-directory",
      ).recordPlatformAction({
        operatorId,
        action,
        guildId,
      });
      storage.transactionSync(() =>
        setServerHone(
          storage,
          enabled,
          Math.floor(Date.now() / 1000),
          teamBroken({ storage }),
        ),
      );
      console.log(
        JSON.stringify({
          event: "platform_action",
          operator: operatorId,
          action,
          guild: guildId,
        }),
      );
    });
    if (enabled && studyAlarm(this.ctx.storage.sql) !== undefined)
      await this.schedule();
    return { honeEnabled: enabled };
  }
  /** Pauses or resumes this server. The audit row is written first, so a pause is never unrecorded. A server already in that state records and changes nothing, and two calls never interleave. */
  async platformSuspend(on: boolean, operatorId: string) {
    if (typeof on !== "boolean") throw new InputError("Unknown action.");
    const guildId = this.serverId();
    // A throw inside would reset the object, so the outcome leaves the block and is acted on after.
    const outcome = await this.ctx.blockConcurrencyWhile(async () => {
      if (this.suspended() === on) return "same";
      const recorded = await this.env.WORKSHOPS.getByName(
        "member-directory",
      ).recordPlatformAction({
        operatorId,
        action: on ? "suspend" : "resume",
        guildId,
        suspended: on,
      });
      if (!recorded) return "unknown";
      if (on) this.ctx.storage.kv.put("suspended", Date.now());
      else this.ctx.storage.kv.delete("suspended");
      return "changed";
    });
    if (outcome === "unknown") throw new InputError("Choose a Discord server.");
    if (outcome === "changed") {
      console.log(
        JSON.stringify({
          event: "platform_action",
          operator: operatorId,
          action: on ? "suspend" : "resume",
          guild: guildId,
        }),
      );
      // A maximum saved while paused moved nobody; the seats settle now.
      if (!on) this.ctx.storage.transactionSync(() => this.settleTeams());
      // A paused server is let go at the rink feed; a resumed one is told again.
      if (on) await withdrawInterest(this.leagueCore());
      await this.tellRinks();
      await this.schedule();
    }
    return { suspended: on };
  }
  /**
   * The first step of Remove: the audit row, then the pause, so this server does no more work
   * once the bot has left. False, with nothing written, while another Remove is under way.
   */
  async platformLeave(operatorId: string) {
    const guildId = this.serverId();
    const outcome = await this.ctx.blockConcurrencyWhile(async () => {
      const began = this.ctx.storage.kv.get<number>("leaving");
      if (began !== undefined && Date.now() - began < LEAVE_MS) return "busy";
      const recorded = await this.env.WORKSHOPS.getByName(
        "member-directory",
      ).recordPlatformAction({
        operatorId,
        action: "remove",
        guildId,
        suspended: true,
      });
      if (!recorded) return "unknown";
      this.ctx.storage.kv.put("leaving", Date.now());
      if (!this.suspended()) this.ctx.storage.kv.put("suspended", Date.now());
      return "started";
    });
    if (outcome === "unknown") throw new InputError("Choose a Discord server.");
    if (outcome === "busy") return false;
    await withdrawInterest(this.leagueCore());
    await this.tellRinks();
    await this.schedule();
    return true;
  }
  /** Remove is over, whether Sharpen left or not. The server stays paused. */
  platformLeaveEnded() {
    this.ctx.storage.kv.delete("leaving");
  }
  /** Queues failed posts or notices again. */
  async platformRetry(kind: "posts" | "notices", operatorId: string) {
    if (kind !== "posts" && kind !== "notices")
      throw new InputError("Unknown action.");
    const guildId = this.serverId();
    await this.env.WORKSHOPS.getByName("member-directory").recordPlatformAction(
      {
        operatorId,
        action: `retry-${kind}`,
        guildId,
      },
    );
    const sql = this.ctx.storage.sql;
    const retried = this.ctx.storage.transactionSync(() =>
      kind === "posts"
        ? sql.exec(
            "UPDATE posts SET active = 1, attempts = 0, next_attempt = 0, last_error = NULL WHERE active = 0 AND last_error IS NOT NULL AND expires_at > ?",
            Date.now(),
          ).rowsWritten
        : sql.exec(
            "UPDATE notices SET next_attempt = ? WHERE attempts > 0",
            Date.now(),
          ).rowsWritten,
    );
    console.log(
      JSON.stringify({
        event: "platform_action",
        operator: operatorId,
        action: `retry-${kind}`,
        guild: guildId,
      }),
    );
    await this.schedule();
    return { retried };
  }
  /** An operator's deletion on request: the person's lineup ratings and pair scores go and they count as having no stats from now on. */
  async platformForget(personId: string, operatorId: string) {
    if (typeof personId !== "string" || !personId)
      throw new InputError("Choose a player.");
    const sql = this.ctx.storage.sql;
    if (
      !sql.exec("SELECT 1 FROM people WHERE id = ?", personId).toArray().length
    )
      throw new InputError("Player not found.");
    const guildId = this.serverId();
    // The deletion runs first; the audit row records only one that happened, naming the person by id.
    const forgotten = this.ctx.storage.transactionSync(() =>
      forgetLineupRows(sql, personId, Math.floor(Date.now() / 1000)),
    );
    if (!forgotten) throw new InputError("Nothing to forget here.");
    await this.env.WORKSHOPS.getByName("member-directory").recordPlatformAction(
      { operatorId, action: "forget", guildId, detail: personId },
    );
    console.log(
      JSON.stringify({
        event: "platform_action",
        operator: operatorId,
        action: "forget",
        guild: guildId,
      }),
    );
    await this.schedule();
    return { forgotten: true };
  }
  /** A write of a paused server is refused before it reads or stores anything. */
  private pauseRefusal() {
    if (this.suspended()) throw new InputError(`${SERVER_PAUSED}.`);
  }
  private suspended(): boolean {
    return this.ctx.storage.kv.get("suspended") !== undefined;
  }
  /** Moves waiters in up to each team's maximum; a paused server or one with Teams off moves nobody until it resumes. */
  private settleTeams() {
    if (this.suspended() || this.teamOff() !== null) return;
    const now = Math.floor(Date.now() / 1000);
    for (const { id } of this.ctx.storage.sql
      .exec<{ id: string }>("SELECT id FROM teams")
      .toArray())
      rebalanceTeam(this.ctx.storage.sql, id, now);
  }
  /** After a tick, at most every 15 minutes: this server's counts go to the directory. Never throws, and a failure is tried again after the next tick. */
  private async heartbeat(): Promise<void> {
    const guildId = this.ctx.storage.kv.get<string>("guild-id");
    const sent = this.ctx.storage.kv.get<number>("summary-sent") ?? 0;
    if (!guildId || !isSnowflake(guildId) || this.suspended()) return;
    if (Date.now() - sent < HEARTBEAT_MS) return;
    try {
      await this.env.WORKSHOPS.getByName("member-directory").reportSummary(
        guildId,
        this.platformCounts(),
      );
      this.ctx.storage.kv.put("summary-sent", Date.now());
    } catch {
      // The directory is only a view; the next tick tries again.
    }
  }
  /** The answer to any interaction while the server is paused. */
  private pausedReply(interaction: Interaction, origin?: string) {
    if (interaction.type === 4) return { type: 8, data: { choices: [] } };
    return privateReply(SERVER_PAUSED, [
      {
        type: 1,
        components: [
          {
            type: 2 as const,
            style: 5 as const,
            label: SERVER_PAUSED_OPEN,
            url: withWebOrigin(origin, interaction.guild_id, () => webUrl("/")),
          },
        ],
      },
    ]);
  }

  async profile(actor: Actor, id = actor.id, code?: string, _guildId?: string) {
    return this.ctx.storage.transactionSync(() => {
      this.profiles.ensure(actor);
      const target = code ? this.profiles.profileIdForCode(code) : id;
      if (
        target === actor.id ||
        isOperator(actor, this.settings(), this.sharpeningOn())
      )
        return this.profiles.read(target);
      if (code || !this.managerReads(actor)) this.operator(actor);
      return this.profiles.read(target, "identity");
    });
  }
  /** The member's own Skater or Goalie and ranking for the web profile; undefined while the team module is off. */
  async profilePositions(actor: Actor) {
    if (!this.enabledModules().has("team")) return undefined;
    const personId = personOf(this.ctx.storage.sql, actor.id);
    const sql = this.ctx.storage.sql;
    return {
      kind: personId ? playerKind(sql, personId, null) : null,
      ranking: personId
        ? (readPositions(sql, personId)?.ranking ?? null)
        : null,
    };
  }
  async profileDirectory(
    actor: Actor,
    query = "",
    offset = 0,
    number?: string,
  ) {
    const operator = isOperator(actor, this.settings(), this.sharpeningOn());
    if (!operator && !this.managerReads(actor)) this.operator(actor);
    return this.directoryPage(query, offset, operator, false, number);
  }
  async registeredDirectory(actor: Actor, query = "", offset = 0) {
    const { allowed } = this.officeScope(actor);
    if (!allowed.people) return null;
    return this.directoryPage(query, offset, allowed.sharpening, true);
  }
  private directoryPage(
    query: string,
    offset: number,
    operator: boolean,
    registered: boolean,
    number?: string,
  ) {
    return {
      ...this.profiles.list(
        query,
        offset,
        operator ? "sharpening" : "identity",
        registered,
        number,
      ),
      sync: operator ? (this.ctx.storage.kv.get("member-sync") ?? null) : null,
    };
  }
  /** A manager of a server with Teams on: the phone number is theirs to fill in, so they open people. */
  private managerReads(actor: Actor): boolean {
    return (
      this.teamOff() === null &&
      computeAccess(actor, this.settings(), this.sharpeningOn()).manager
    );
  }
  async teams(actor: Actor) {
    this.teamReader(actor);
    return this.profiles.teams();
  }
  async profileTeams() {
    return this.profiles.teams();
  }
  /** Logo sources of every team, and whether the Teams module shows the tiles. */
  async teamLogos(actor: Actor) {
    this.teamReader(actor);
    const on = this.enabledModules().has("team");
    return {
      on,
      logos: new TeamLogos(this.ctx.storage.sql).all(),
      leagueOptions:
        on && computeAccess(actor, this.settings(), this.sharpeningOn()).manager
          ? leagueTeamOptions(this.leagueCore())
          : null,
      leagueLogos: on ? leagueLogoStates(this.leagueCore()) : {},
    };
  }
  /** Try again after a failed league logo fetch (managers). */
  async logoRetry(actor: Actor, teamId: string) {
    this.pauseRefusal();
    this.requireManager(actor);
    retryLogo(this.leagueCore(), teamId, Math.floor(Date.now() / 1000));
    await this.schedule();
  }
  /** Whether the team's league source offers its logos. */
  async leagueLogoOffered(actor: Actor, teamId: string) {
    this.teamReader(actor);
    return offers(teamOffers(this.leagueCore(), teamId).get(teamId), "logos");
  }
  async logoState(actor: Actor, teamId: string) {
    this.teamReader(actor);
    return new TeamLogos(this.ctx.storage.sql).state(teamId);
  }
  async logoUsed(actor: Actor) {
    this.teamReader(actor);
    return new TeamLogos(this.ctx.storage.sql).used();
  }
  async logoImage(actor: Actor, hash: string) {
    this.teamReader(actor);
    return new TeamLogos(this.ctx.storage.sql).image(hash);
  }
  async logoReserve(actor: Actor) {
    this.pauseRefusal();
    this.requireManager(actor);
    return reserveLogo(this.ctx.storage.kv);
  }
  async logoRelease(id: string, created: boolean) {
    releaseLogo(this.ctx.storage.kv, id, created);
  }
  /** Logos being made for any server, so together they stay inside the application's emojis. */
  async logoBudgetHold() {
    return holdPlace(this.ctx.storage.kv, "logo-budget");
  }
  async logoBudgetFree(id: string) {
    freePlace(this.ctx.storage.kv, "logo-budget", id);
  }
  async logoStore(
    actor: Actor,
    hash: string,
    bytes: ArrayBuffer,
    mime: string,
  ) {
    this.pauseRefusal();
    this.requireManager(actor);
    new TeamLogos(this.ctx.storage.sql).store(hash, bytes, mime, Date.now());
  }
  /** Writes the logo columns of one team in a single transaction. */
  async logoCommit(
    actor: Actor,
    teamId: string,
    expect: string | null,
    next: Parameters<TeamLogos["commit"]>[2],
  ) {
    this.pauseRefusal();
    this.requireManager(actor);
    this.ctx.storage.transactionSync(() =>
      new TeamLogos(this.ctx.storage.sql).commit(
        teamId,
        expect,
        next,
        Date.now(),
      ),
    );
  }
  /** A sync records the league image of a team without touching the chosen source. */
  async logoLeagueImage(teamId: string, hash: string | null) {
    this.pauseRefusal();
    new TeamLogos(this.ctx.storage.sql).setLeagueImage(teamId, hash);
  }
  async teamFacts(actor: Actor) {
    this.teamReader(actor);
    return teamFacts(
      this.ctx.storage.sql,
      computeAccess(actor, this.settings(), this.sharpeningOn()),
      this.profiles.teams().map((team) => team.id),
    );
  }

  /** Links, suggestions and the setup state behind the Teams page. */
  async teamLinks(actor: Actor) {
    this.teamReader(actor);
    const settings = this.settings();
    const access = computeAccess(actor, settings, this.sharpeningOn());
    const result = teamLinks(
      this.ctx.storage.sql,
      access,
      settings,
      this.modules,
    );
    const on = this.enabledModules().has("team");
    const core = { storage: this.ctx.storage };
    // Why a team has no Captains thread, and who it could not add, for the badges; none while Teams is off.
    return {
      ...result,
      links: result.links.map((link) => ({
        ...link,
        thread: on ? (caThreadNote(core, link.id) ?? null) : null,
        // The same resolver the sender uses, so the page and the posts agree.
        effective: on ? (teamPostChannel(core, link.id) ?? null) : null,
        // Names of Captains and Alternates are for managers only.
        unadded: on && access.manager ? caUnadded(core, link.id) : [],
      })),
    };
  }
  /** The rules reference for any member while Teams is on (design 18.9). */
  async teamRules(
    actor: Actor,
    query: { season?: string; set?: string; q?: string; topic?: string },
  ) {
    const off = this.teamOff();
    if (off) return { error: off };
    seedRules(this.ctx.storage);
    try {
      return rulesView(
        this.ctx.storage.sql,
        computeAccess(actor, this.settings(), this.sharpeningOn()),
        query,
        this.ctx.storage.kv,
      );
    } catch (error) {
      if (error instanceof InputError) return { error: error.message };
      throw error;
    }
  }
  /** The one gate for every `/api/team/*` read: why teams cannot be reached right now, or null while the module is on and healthy. */
  /** The server's message defaults; null while teams are off or unavailable. */
  private messageDefaults() {
    if (!this.enabledModules().has("team")) return null;
    try {
      return gameSettings(this.ctx.storage.sql, "*");
    } catch {
      return null;
    }
  }
  private teamOff(): string | null {
    if (this.enabledModules().has("team")) return null;
    return teamOffRefusal(teamBroken({ storage: this.ctx.storage }));
  }
  /** The route asks before a read, so a refusal returns as a value and does not throw across the RPC boundary. */
  async teamRefusal(): Promise<string | null> {
    return this.teamOff();
  }
  /** A core for the slot resolver and its health check. */
  private slotCore(): Core {
    return { storage: this.ctx.storage, env: this.env };
  }
  /** A module's core with this server's way to `LeagueFeed` (design 5.3). */
  private leagueCore(): Core {
    return {
      storage: this.ctx.storage,
      env: this.env,
      league: {
        guildId: this.serverIdOrNull() ?? "",
        fetch: String(this.env.LEAGUE_FETCH ?? "full"),
        feed: (provider) => this.env.LEAGUE_FEEDS.getByName(provider),
      },
      rinks: {
        serverId: this.serverIdOrNull() ?? "",
        feed: (pack) => this.env.RINK_FEEDS.getByName(pack),
      },
    };
  }
  /** The League page (design 8.3): managers only; the feed's counts are read here, before the synchronous part. */
  async teamLeague(actor: Actor) {
    const off = this.teamOff();
    if (off) throw new InputError(off);
    const settings = this.settings();
    const access = computeAccess(actor, settings, this.sharpeningOn());
    if (!access.manager) return null;
    const core = this.leagueCore();
    if (!leagueFeatures(core).page) return null;
    const provider = this.ctx.storage.sql
      .exec<{ provider: string }>(
        `SELECT l.provider FROM ${ACTIVE_FROM} WHERE ${activeWhere(this.env)} ORDER BY l.confirmed_at DESC LIMIT 1`,
      )
      .toArray()[0]?.provider;
    let status: FeedStatus | null = null;
    if (provider && core.league)
      try {
        status = await core.league.feed(provider).status(core.league.guildId);
      } catch {
        status = null;
      }
    return leagueView(
      core,
      status,
      access.administrator,
      Math.floor(Date.now() / 1000),
    );
  }
  /** The Season page (design 11.8): managers only. */
  async teamSeason(actor: Actor, id: string) {
    const off = this.teamOff();
    if (off) throw new InputError(off);
    const settings = this.settings();
    const access = computeAccess(actor, settings, this.sharpeningOn());
    if (!access.manager) return "forbidden" as const;
    return seasonView(
      this.ctx.storage.sql,
      id,
      Math.floor(Date.now() / 1000),
      settings.team.autoRollover,
      (teamId) =>
        teamPostChannel({ storage: this.ctx.storage }, teamId)?.channelId,
      settings.timeZone,
      access.administrator
        ? { actor: actor.id, guild: this.serverIdOrNull() ?? "", env: this.env }
        : undefined,
    );
  }
  /** `/api/team/upload`: a schedule or roster file for a linked team, applied like a fetched page (5.8). */
  async teamUpload(
    actor: Actor,
    payload: Record<string, unknown>,
  ): Promise<{ error: string; field?: string } | { result: object }> {
    try {
      this.pauseRefusal();
      const off = this.teamOff();
      if (off) throw new InputError(off);
      if (!isMutationId(payload.requestId))
        throw new InputError(REQUEST_OUT_OF_DATE);
      const result = runMutation(
        this.ctx.storage,
        "mutations",
        `team-upload:${actor.id}:${payload.requestId}`,
        () => {
          this.profiles.ensure(actor);
          return uploadFile(
            this.leagueCore(),
            this.teamGamesWho(actor),
            payload,
          );
        },
      );
      await this.schedule();
      return { result };
    } catch (error) {
      if (error instanceof InputError)
        return { error: error.message, field: error.field };
      throw error;
    }
  }
  /** Chooses a team's league source, or `none` to stop syncing it (design 3.3); managers only. Safe to send twice. */
  async teamLeagueSourceSet(
    actor: Actor,
    payload: Record<string, unknown>,
  ): Promise<{ error: string } | { result: object }> {
    try {
      this.pauseRefusal();
      const off = this.teamOff();
      if (off) throw new InputError(off);
      if (!isMutationId(payload.requestId))
        throw new InputError(REQUEST_OUT_OF_DATE);
      const result = runMutation(
        this.ctx.storage,
        "mutations",
        `team-league-source:${actor.id}:${payload.requestId}`,
        () => {
          const access = computeAccess(
            actor,
            this.settings(),
            this.sharpeningOn(),
          );
          // O5: a source that fetches from a host the link names is for server admins; managers keep the others and None.
          const wanted = sourceOf(String(payload.source ?? ""));
          if (wanted && "perLink" in wanted.hosts && !access.administrator)
            throw new InputError(
              "Only a server administrator can change this.",
            );
          // A link source is chosen by giving its link (`teamLeagueLinkSet`), never on its own.
          if (wanted && leagueSource(wanted.id)?.guard)
            throw new InputError(LEAGUE_CHOOSE);
          if (!access.manager)
            throw new InputError("Only a manager can change this.");
          const teamId = String(payload.teamId ?? "");
          const url = typeof payload.url === "string" ? payload.url.trim() : "";
          const now = Math.floor(Date.now() / 1000);
          const core = this.leagueCore();
          const sql = core.storage.sql;
          const inherit = payload.source === "default";
          const source = inherit
            ? serverDefault(sql, "league").choice
            : String(payload.source ?? "");
          if (payload.scope === "server") {
            if (
              inherit ||
              teamId ||
              url ||
              (source !== "none" &&
                (!wanted ||
                  !("fixed" in wanted.hosts) ||
                  sourceOff(core.env ?? {}, source)))
            )
              throw new InputError(LEAGUE_CHOOSE);
            const changed = saveDefault(
              sql,
              "league",
              source,
              payload.expectedVersion,
              actor.id,
              now,
              todayIn(now, this.settings().timeZone).toString(),
            );
            if (changed) {
              for (const team of sql
                .exec<{
                  id: string;
                }>(
                  `SELECT t.id FROM teams t LEFT JOIN team_league_sources s ON t.id=s.team_id
                WHERE t.archived_at IS NULL AND (s.team_id IS NULL OR s.inherited=1)`,
                )
                .toArray()) {
                setTeamSource(core, team.id, source, actor.id, now, true);
              }
              requestReplan(core, now);
            }
            return { changed };
          }
          if (url && source === "none") throw new InputError(LEAGUE_CHOOSE);
          const changed = setTeamSource(
            core,
            teamId,
            source,
            actor.id,
            now,
            inherit,
          );
          // A pasted team link is read by the source just chosen, in the same step; a link already held is left alone.
          let relinked = false;
          if (url) {
            const linked = seasonLink(
              this.ctx.storage.sql,
              actor.id,
              { teamId, url },
              { skipSame: true },
            );
            relinked = !linked.unchanged;
          }
          if (changed || relinked) requestReplan(this.leagueCore(), now);
          return { changed };
        },
      );
      await settleFeed(this.leagueCore());
      await this.schedule();
      return { result };
    } catch (error) {
      if (error instanceof InputError) return { error: error.message };
      throw error;
    }
  }
  /**
   * Sets, replaces or clears a team's link to a source that reads a link a person supplies (design 5.2): `{ requestId,
   * teamId, url }` sets or replaces it, `{ requestId, teamId, clear: true }` clears it. Server administrators only
   * (Administrator or Manage Server), and only on a server a platform operator has allowed. The link is stored sealed;
   * nothing returns it. Answers `{ result: { host } }` (the host only; `host` is null once cleared) or `{ error }`.
   */
  async teamLeagueLinkSet(
    actor: Actor,
    payload: Record<string, unknown>,
  ): Promise<{ error: string } | { result: { host: string | null } }> {
    try {
      this.pauseRefusal();
      const off = this.teamOff();
      if (off) throw new InputError(off);
      if (!isMutationId(payload.requestId))
        throw new InputError(REQUEST_OUT_OF_DATE);
      const source = Object.values(SOURCE_RUNTIMES).find((s) => s.guard);
      const guard = source?.guard;
      if (!source || !guard) throw new InputError(LEAGUE_CHOOSE);
      const teamId = String(payload.teamId ?? "");
      const clear = payload.clear === true;
      // Refused before any work: not an administrator, or (to set a link) a server that is not allowed. Clearing never
      // needs the allow list, so a server taken off it can still let its link go.
      const permitted = () => {
        const access = computeAccess(
          actor,
          this.settings(),
          this.sharpeningOn(),
        );
        if (!access.administrator) throw new InputError(CAL_LINK_REFUSED.admin);
        const guildId = this.serverIdOrNull();
        if (!clear && (!guildId || !linkServers(this.env).includes(guildId)))
          throw new InputError(CAL_LINK_REFUSED.unavailable);
      };
      permitted();
      let checked: { url: string; host: string } | null = null;
      let sealed: Awaited<ReturnType<typeof sealLink>> = null;
      const keys = linkKeys(this.env);
      let savedHash: string | null = null;
      let urlHash: string | null = null;
      if (!clear) {
        const link = guard.check(payload.url, denyHosts(this.env));
        if (!link.ok)
          throw new InputError(
            link.code === "scheme"
              ? CAL_LINK_REFUSED.scheme
              : link.code === "host" || link.code === "own"
                ? CAL_LINK_REFUSED.host
                : CAL_LINK_REFUSED.link,
          );
        if (!keys) throw new InputError(CAL_LINK_REFUSED.unavailable);
        const existing = await readStoredLink(
          this.ctx.storage.sql,
          this.env,
          teamId,
          source.id,
        );
        if (existing?.url === link.url) savedHash = existing.hash;
        urlHash = await linkHash(
          keys.active,
          this.serverIdOrNull() ?? "",
          link.url,
        );
        sealed = await sealLink(
          keys.active,
          link.url,
          linkAad(teamId, source.id),
        );
        if (!sealed || !urlHash)
          throw new InputError(CAL_LINK_REFUSED.unavailable);
        checked = link;
      }
      const result = runMutation(
        this.ctx.storage,
        "mutations",
        `team-league-link:${actor.id}:${payload.requestId}`,
        () => {
          // Judged again inside the write: the settings may have changed while the link was sealed.
          permitted();
          const sql = this.ctx.storage.sql;
          const now = Math.floor(Date.now() / 1000);
          const core = this.leagueCore();
          if (
            !sql.exec("SELECT 1 FROM teams WHERE id = ?", teamId).toArray()
              .length
          )
            throw new InputError(CAL_LINK_REFUSED.team);
          if (clear || !checked || !sealed || !urlHash) {
            // A team on another league source keeps it: only a team that reads this calendar stops.
            const current = sql
              .exec<{ source: string }>(
                "SELECT source FROM team_league_sources WHERE team_id = ?",
                teamId,
              )
              .toArray()[0]?.source;
            dropLinkBody(core, teamId, source.id);
            sql.exec(
              "UPDATE team_league_sources SET link_json = NULL, secret = NULL, secret_iv = NULL WHERE team_id = ?",
              teamId,
            );
            if (current === source.id)
              setTeamSource(core, teamId, "none", actor.id, now);
            sql.exec(
              "DELETE FROM team_league_links WHERE team_id = ? AND provider = ?",
              teamId,
              source.id,
            );
            resetLinkRead(core, teamId, source.id);
            requestReplan(core, now);
            return { host: null };
          }
          const held =
            sql
              .exec<{ n: number }>(
                "SELECT COUNT(*) AS n FROM team_league_sources WHERE source = ? AND secret IS NOT NULL AND team_id <> ?",
                source.id,
                teamId,
              )
              .toArray()[0]?.n ?? 0;
          if (held >= CALENDAR_LINK_CAP)
            throw new InputError(CAL_LINK_REFUSED.full);
          const before = sql
            .exec<{ link_json: string | null }>(
              "SELECT link_json FROM team_league_sources WHERE team_id = ? AND source = ?",
              teamId,
              source.id,
            )
            .toArray()[0]?.link_json;
          const previous = before
            ? (JSON.parse(before) as { leagueRef?: string; urlHash?: string })
            : null;
          const same =
            previous?.urlHash &&
            (previous.urlHash === urlHash || previous.urlHash === savedHash) &&
            previous.leagueRef;
          const leagueRef =
            same ||
            `cal-${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
          // A small number of sets and replacements a day for a server, so one administrator cannot spend the shared budget.
          // One day for the whole server (the default zone's), whichever team's link it is, so teams in far-apart zones cannot add days.
          const day = Temporal.Instant.fromEpochMilliseconds(Date.now())
            .toZonedDateTimeISO(DEFAULT_ZONE)
            .toPlainDate()
            .toString();
          const kv = this.ctx.storage.kv;
          const used = kv.get<number>(`link-sets:${day}`) ?? 0;
          if (used >= LINK_SETS_PER_DAY)
            throw new InputError(CAL_LINK_REFUSED.limit);
          for (const [key] of kv.list({ prefix: "link-sets:" }))
            if (key !== `link-sets:${day}`) kv.delete(key);
          kv.put(`link-sets:${day}`, used + 1);
          setTeamSource(core, teamId, source.id, actor.id, now);
          if (!same) dropLinkBody(core, teamId, source.id);
          sql.exec(
            "UPDATE team_league_sources SET link_json = ?, secret = ?, secret_iv = ? WHERE team_id = ?",
            JSON.stringify({
              leagueRef,
              urlHash: same ? previous?.urlHash : urlHash,
              host: checked.host,
              ...(keys && keys.id !== LEGACY_LINK_KEY
                ? { keyId: keys.id }
                : {}),
            }),
            sealed.secret,
            sealed.iv,
            teamId,
          );
          if (!same) {
            // What was read through the old link, and its queued request, go; the new link adopts its calendar's zone.
            resetLinkRead(core, teamId, source.id);
            sql.exec(
              "DELETE FROM team_league_links WHERE team_id = ? AND provider = ?",
              teamId,
              source.id,
            );
            sql.exec(
              "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, ?, ?, 'cal', 'team', ?, ?)",
              teamId,
              source.id,
              leagueRef,
              actor.id,
              now,
            );
          }
          requestReplan(core, now);
          return { host: checked.host };
        },
      );
      await settleFeed(this.leagueCore());
      await this.schedule();
      return { result };
    } catch (error) {
      if (error instanceof InputError) return { error: error.message };
      throw error;
    }
  }
  /**
   * Sets the time zone a team's calendar is read in: `{ requestId, teamId, zone }`. Server administrators only. The
   * next read of the calendar re-times every game it holds, past ones too (a zone change changes each game's hash); a
   * game someone edited by hand keeps its time. Safe to send twice.
   */
  async teamLeagueZoneSet(
    actor: Actor,
    payload: Record<string, unknown>,
  ): Promise<{ error: string } | { result: { zone: string } }> {
    try {
      this.pauseRefusal();
      const off = this.teamOff();
      if (off) throw new InputError(off);
      if (!isMutationId(payload.requestId))
        throw new InputError(REQUEST_OUT_OF_DATE);
      const source = Object.values(SOURCE_RUNTIMES).find((s) => s.guard);
      if (!source) throw new InputError(LEAGUE_CHOOSE);
      const zone = ianaZone(payload.zone);
      if (!zone) throw new InputError(CAL_ZONE_REFUSED);
      const teamId = String(payload.teamId ?? "");
      const result = runMutation(
        this.ctx.storage,
        "mutations",
        `team-league-zone:${actor.id}:${payload.requestId}`,
        () => {
          const access = computeAccess(
            actor,
            this.settings(),
            this.sharpeningOn(),
          );
          if (!access.administrator)
            throw new InputError(CAL_LINK_REFUSED.admin);
          const sql = this.ctx.storage.sql;
          const row = sql
            .exec<{ zone: string }>(
              "SELECT zone FROM team_league_sources WHERE team_id = ? AND source = ? AND secret IS NOT NULL",
              teamId,
              source.id,
            )
            .toArray()[0];
          if (!row) throw new InputError(CAL_LINK_REFUSED.team);
          if (row.zone !== zone) {
            sql.exec(
              "UPDATE team_league_sources SET zone = ? WHERE team_id = ? AND source = ?",
              zone,
              teamId,
              source.id,
            );
            // The calendar's own zone is adopted once, on the first read; a person's choice stands over it.
            this.ctx.storage.kv.put(`league-zone-first:${teamId}`, 1);
            requestReplan(this.leagueCore(), Math.floor(Date.now() / 1000));
          }
          return { zone };
        },
      );
      await settleFeed(this.leagueCore());
      await this.schedule();
      return { result };
    } catch (error) {
      if (error instanceof InputError) return { error: error.message };
      throw error;
    }
  }
  /**
   * The host, zone and last failure (null, or one of `LINK_FAILURES`) of each team's calendar link, and whether this
   * server may use calendar links now; administrators only. A server taken off the allow list still sees its links, so
   * it can clear them. Never the link.
   */
  async teamLeagueLinks(actor: Actor) {
    const access = computeAccess(actor, this.settings(), this.sharpeningOn());
    if (!access.administrator) return null;
    const guildId = this.serverIdOrNull();
    const allowed = !!guildId && linkServers(this.env).includes(guildId);
    const links = this.ctx.storage.sql
      .exec<{ team_id: string; link_json: string; zone: string }>(
        "SELECT team_id, link_json, zone FROM team_league_sources WHERE link_json IS NOT NULL AND secret IS NOT NULL",
      )
      .toArray()
      .map((row) => {
        const link = JSON.parse(row.link_json) as {
          host: string;
          failure?: LinkFailure;
        };
        return {
          teamId: row.team_id,
          host: link.host,
          zone: row.zone,
          failure: link.failure ?? null,
        };
      });
    return { allowed, links };
  }
  /** The league sources a manager may choose from and each team's choice (design section 4); managers only. */
  async teamLeagueSources(actor: Actor) {
    const off = this.teamOff();
    if (off) throw new InputError(off);
    const access = computeAccess(actor, this.settings(), this.sharpeningOn());
    if (!access.manager) return null;
    // A link source is offered, with each link's host and zone, to administrators of a server that may use them.
    const links = await this.teamLeagueLinks(actor);
    return {
      ...leagueSourceView(
        this.leagueCore(),
        links && (links.allowed || links.links.length) ? links.links : null,
      ),
      rulebooks: rulebookSettings(
        this.ctx.storage.sql,
        todayIn(
          Math.floor(Date.now() / 1000),
          this.settings().timeZone,
        ).toString(),
      ),
    };
  }
  /** Stops syncing a team with its league (design 3.3): the source `none`. */
  async teamLeagueStop(
    actor: Actor,
    payload: Record<string, unknown>,
  ): Promise<{ error: string } | { result: object }> {
    return this.teamLeagueSourceSet(actor, { ...payload, source: "none" });
  }
  /** The rink row of a team's page (league cadence design 4.1): managers only; the feed's state is read before the synchronous part. */
  async teamRink(actor: Actor, teamId: string) {
    const off = this.teamOff();
    if (off) throw new InputError(off);
    const access = computeAccess(actor, this.settings(), this.sharpeningOn());
    if (!access.manager) return null;
    const core = this.leagueCore();
    const status: RinkStatus = {};
    for (const company of linkedCompanies(core, teamId))
      try {
        const answer = await rinkFeed(core, company)?.gamesStatus({ company });
        if (answer) status[company] = answer;
      } catch {
        // The row shows no state for a company the feed cannot answer for.
      }
    const view = rinkView(core, teamId, status, Math.floor(Date.now() / 1000));
    return { ...view, names: companyNames(view.companies) };
  }
  /** Looks a team up on its rink's schedule, confirms a candidate, unlinks it or picks a game for an event (design 4.1); managers only. Safe to send twice. */
  async teamRinkSet(
    actor: Actor,
    payload: Record<string, unknown>,
  ): Promise<{ error: string } | { result: object }> {
    try {
      this.pauseRefusal();
      const off = this.teamOff();
      if (off) throw new InputError(off);
      if (!isMutationId(payload.requestId))
        throw new InputError("This request is out of date.");
      if (!computeAccess(actor, this.settings(), this.sharpeningOn()).manager)
        throw new InputError("Only a manager can change this.");
      const core = this.leagueCore();
      const teamId = String(payload.teamId ?? "");
      const company = String(payload.company ?? "");
      const now = Math.floor(Date.now() / 1000);
      let result: object;
      if (payload.op === "look") {
        const season =
          typeof payload.season === "string" && payload.season
            ? payload.season
            : undefined;
        if (!core.league?.guildId) throw new InputError(RINK_UNAVAILABLE);
        const answer = await lookupRinkTeam(
          core,
          {
            serverId: core.league.guildId,
            teamId,
            company,
            ...(season ? { seasonHint: season } : {}),
          },
          now,
        );
        result = answer;
      } else {
        result = runMutation(
          this.ctx.storage,
          "mutations",
          `team-rink:${actor.id}:${payload.requestId}`,
          () => {
            if (payload.op === "confirm")
              return {
                changed: confirmRinkTeam(
                  core,
                  {
                    teamId,
                    company,
                    rinkTeamId: Number(payload.rinkTeamId),
                    by: actor.id,
                  },
                  now,
                ),
              };
            if (payload.op === "unlink")
              return {
                changed: unlinkRinkTeam(core, {
                  teamId,
                  ...(company ? { company } : {}),
                }),
              };
            if (payload.op === "pick")
              return {
                changed: pickRinkGame(core, {
                  teamId,
                  eventId: String(payload.eventId ?? ""),
                  gameId: String(payload.gameId ?? ""),
                }),
              };
            throw new InputError("Choose what to do.");
          },
        );
      }
      // The change is committed; a feed that cannot be read now is read again at the next wake.
      try {
        await syncRinks(core, Date.now(), payload.op !== "look");
      } catch (error) {
        console.warn(
          JSON.stringify({
            event: "rink_sync_failed",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
      await this.schedule();
      return { result };
    } catch (error) {
      if (error instanceof InputError) return { error: error.message };
      throw error;
    }
  }
  private teamGamesWho(actor: Actor): Who {
    const off = this.teamOff();
    if (off) throw new InputError(off);
    const settings = this.settings();
    return gameWho(
      this.ctx.storage.sql,
      settings,
      computeAccess(actor, settings, this.sharpeningOn()),
      actor,
    );
  }
  private honeActor(
    actor: Actor,
    surface: HoneSurface,
    team: unknown,
  ): CoachingActor {
    const who = this.teamGamesWho(actor);
    const sql = this.ctx.storage.sql;
    const settings = this.settings();
    const { captainRoleId, alternateRoleId } = settings;
    const readOnly = this.suspended();
    // Recipients recheck a session owner's cached rank. Remember a verified
    // loss of roles even when that change denies this request.
    if (!readOnly)
      sql.exec(
        "UPDATE profiles SET roles=?1 WHERE discord_id=?2 AND roles<>?1",
        JSON.stringify(actor.roles),
        actor.id,
      );
    const admin = computeAccess(
      actor,
      settings,
      this.sharpeningOn(),
    ).administrator;
    const teamId = coachingAccess(sql, who, surface, team, admin);
    const guildId = this.serverId();
    return {
      guildId,
      teamId,
      userId: actor.id,
      personId: personOf(sql, actor.id) ?? undefined,
      rankRoles: { captainRoleId, alternateRoleId },
      roles: actor.roles,
      readOnly,
      staff: surface === "gameday",
      admin: surface === "team",
      now: Math.floor(Date.now() / 1000),
      review: isReviewGuild(guildId),
    };
  }
  extraUsage(
    actor: Actor,
    surface: "player" | "gameday",
    team: unknown,
    page: CreditPage,
  ) {
    let status = 403;
    try {
      const who = this.honeActor(actor, surface, team);
      if (who.review || who.admin) throw new InputError("Usage unavailable.");
      status = 400;
      return {
        result: creditStatement(
          this.ctx.storage.sql,
          {
            teamId: who.teamId,
            userId: who.staff ? null : who.userId,
          },
          who.now,
          page,
        ),
      };
    } catch (error) {
      if (error instanceof InputError) return { error: error.message, status };
      throw error;
    }
  }
  async honePanel(
    actor: Actor,
    surface: HoneSurface,
    team: unknown,
    body?: Record<string, unknown>,
    game?: string,
  ) {
    let denied = true;
    try {
      if (body) this.pauseRefusal();
      const who = this.honeActor(actor, surface, team);
      denied = false;
      const result = coachingPanel(this.ctx.storage, who, body);
      if (!body && game && result.plus && "practice" in result) {
        const action = eventAction(this.ctx.storage.sql, who, this.env, game);
        if (action) result.eventAction = action;
      }
      if (who.admin && result.plus && !who.review)
        return {
          result: {
            ...result,
            usage: videoUsage(this.ctx.storage.sql, who, this.env),
            jobs: videoJobs(this.ctx.storage.sql, who.teamId),
          },
        } as const;
      return { result } as const;
    } catch (error) {
      if (error instanceof InputError)
        return { error: error.message, denied } as const;
      throw error;
    }
  }
  async honeMedia(
    actor: Actor,
    surface: HoneSurface,
    team: unknown,
    task: MediaAction,
  ) {
    let denied = true;
    try {
      const access = () => {
        this.pauseRefusal();
        const who = this.honeActor(actor, surface, team);
        denied = false;
        return who;
      };
      return {
        result: await mediaOperation(
          this.ctx.storage,
          this.env,
          access(),
          task,
          {
            ctx: this.ctx,
            schedule: () => this.schedule(),
            access,
          },
        ),
      } as const;
    } catch (error) {
      if (error instanceof InputError)
        return { error: error.message, denied } as const;
      throw error;
    }
  }
  async honeIce(
    actor: Actor,
    surface: HoneSurface,
    team: unknown,
    body?: Record<string, unknown>,
  ) {
    let denied = true;
    try {
      this.pauseRefusal();
      const who = this.honeActor(actor, surface, team);
      if (who.admin || who.review)
        throw new InputError("Open ice is unavailable.");
      const core = this.leagueCore();
      denied = false;
      if (!body) return { result: iceCatalog(core, who) } as const;
      const result = this.ctx.storage.transactionSync(() =>
        iceChange(core, who, body),
      );
      // A committed reservation survives a lost call to the runner. The
      // existing reservedWake alarm also services native Discord requests.
      if (body.action === "run") {
        await this.schedule();
        if (typeof body.id === "string") {
          const ticket = {
            guildId: who.guildId,
            teamId: who.teamId,
            id: body.id,
          };
          const reserved = core.storage.sql
            .exec(
              "SELECT 1 FROM hone_jobs WHERE id=? AND team_id=? AND owner=? AND state='reserved'",
              ticket.id,
              ticket.teamId,
              who.userId,
            )
            .toArray().length;
          if (reserved)
            this.ctx.waitUntil(
              iceRunner(this.env, ticket)
                .start(ticket)
                .catch(() => {}),
            );
        }
      }
      return { result } as const;
    } catch (error) {
      if (error instanceof InputError)
        return { error: error.message, denied } as const;
      throw error;
    }
  }
  async honeVideo(
    actor: Actor,
    team: unknown,
    body?: Record<string, unknown>,
    opponent?: string,
    count?: number,
  ) {
    let denied = true;
    try {
      const access = () => {
        this.pauseRefusal();
        const who = this.honeActor(actor, "gameday", team);
        denied = false;
        return who;
      };
      const result = await videoOperation(
        {
          ctx: this.ctx,
          core: this.leagueCore(),
          env: this.env,
          access,
          schedule: () => this.schedule(),
        },
        body,
        opponent,
        count,
      );
      return { result } as const;
    } catch (error) {
      if (error instanceof InputError)
        return { error: error.message, denied } as const;
      throw error;
    }
  }
  async honeLifecycle(
    ticket: HoneTicket,
    update: HoneUpdate,
  ): Promise<HoneReply> {
    if (this.review || ticket.guildId !== this.serverIdOrNull())
      return { state: "missing" };
    const off = !!this.teamOff();
    const suspended = this.suspended();
    const active = !off && !suspended;
    // The administrator's switch is the team's own change; a broken module or a paused server is not.
    const switchedOff =
      off && !suspended && !teamBroken({ storage: this.ctx.storage });
    const result = commitReceipt(
      this.ctx.storage,
      ticket,
      this.env,
      Math.floor(Date.now() / 1000),
      active,
      update,
      switchedOff,
    );
    if (
      (result.state === "complete" &&
        studyAlarm(this.ctx.storage.sql) !== undefined) ||
      ((result.state === "failed" ||
        result.state === "uncertain" ||
        result.state === "cancelled") &&
        replayCleanupWake(this.ctx.storage.sql) !== undefined)
    )
      await this.schedule();
    return result;
  }
  /** `/api/team/me`: only the caller's own teams, games and answers. */
  async teamMe(actor: Actor) {
    const who = this.teamGamesWho(actor);
    return meView(
      this.ctx.storage.sql,
      personOf(this.ctx.storage.sql, actor.id),
      who.rank,
      Math.floor(Date.now() / 1000),
    );
  }
  private phoneContext(actor: Actor, guild: string, at: number) {
    const enabled = this.enabledModules();
    const teamOn = enabled.has("team");
    const who = teamOn ? this.teamGamesWho(actor) : undefined;
    const sql = this.ctx.storage.sql;
    return {
      core: this.leagueCore(),
      sql,
      actorId: actor.id,
      actorName: actor.name,
      personId: teamOn ? personOf(sql, actor.id) : undefined,
      rank: who?.rank ?? (() => null),
      now: Math.floor(at / 1000),
      zone: this.settings().timeZone,
      roles: actor.roles,
      guildId: guild,
      sharpeningOn: this.sharpeningOn(),
      teamOn,
      iceOn: enabled.has("stick-puck"),
    };
  }

  private activityFor(actor: Actor, app: DeviceApp, game: string) {
    const guild = this.serverIdOrNull();
    if (!guild || this.review || this.suspended()) return null;
    return activityGame(this.phoneContext(actor, guild, Date.now()), app, game);
  }

  async followActivity(
    actor: Actor,
    app: DeviceApp,
    session: string,
    expires: number,
    command: ActivityCommand,
  ) {
    this.pauseRefusal();
    if (this.review || (command.action === "follow" && this.teamOff() !== null))
      return false;
    const accepted = await setActivity(
      this.ctx.storage,
      this.env,
      app,
      actor,
      session,
      expires,
      command,
      (member, product, game) => this.activityFor(member, product, game),
    );
    if (accepted) await this.schedule();
    return accepted;
  }

  /** Read the active club only. The device never chooses a member or grants itself a team. */
  async mobileAgenda(actor: Actor, app: DeviceApp) {
    const guild = this.serverIdOrNull();
    if (!guild || (app !== "player" && app !== "gameday")) return null;
    const at = Date.now();
    const context = this.phoneContext(actor, guild, at);
    const { teamOn } = context;
    const agenda = deviceAgenda(context, app, guild, at);
    if (agenda && !teamOn && teamBroken({ storage: this.ctx.storage }))
      agenda.incomplete = [
        ...new Set([
          ...(agenda.incomplete ?? []),
          "game",
          "practice",
          "event",
          "busy",
        ] as const),
      ];
    return agenda;
  }
  /** `/api/player/*`: the Player app's reads, the same for everyone. Null when what the caller asked for is not theirs to read. */
  async player(
    actor: Actor,
    view: PlayerView,
    params: Record<string, string | undefined> = {},
  ): Promise<PlayerReply | null> {
    const enabled = this.enabledModules();
    const teamOn = enabled.has("team");
    // Personal picks, bookings and sharpening do not require a team.
    // With Teams enabled only a current member may see an offer’s game.
    const bookings = view === "schedule" && params.types === "sharpening";
    const who =
      view === "ice" || (!teamOn && (bookings || view === "sharpening"))
        ? undefined
        : this.teamGamesWho(actor);
    const sql = this.ctx.storage.sql;
    if (
      (view === "sharpening" || (!teamOn && bookings)) &&
      !this.sharpeningOn()
    )
      throw new InputError(SHARPENING_OFF);
    const guildId = this.serverIdOrNull();
    const viewable =
      view === "sharpening" && guildId
        ? await this.visibleChannelsIn(guildId, actor)
        : undefined;
    return playerRead(
      {
        core: this.leagueCore(),
        sql,
        actorId: actor.id,
        actorName: actor.name,
        personId: teamOn ? personOf(sql, actor.id) : undefined,
        rank: who?.rank ?? (() => null),
        now: Math.floor(Date.now() / 1000),
        zone: this.settings().timeZone,
        roles: actor.roles,
        guildId,
        viewable,
        sharpeningOn: this.sharpeningOn(),
        teamOn,
        iceOn: enabled.has("stick-puck"),
      },
      view,
      params,
    );
  }
  private gamedayCaller(actor: Actor) {
    const who = this.teamGamesWho(actor);
    return { discordId: actor.id, rank: who.rank, manager: who.access.manager };
  }
  /** `/api/gameday/today`: null when the caller may open no team's Game Day. */
  async gamedayToday(actor: Actor) {
    const caller = this.gamedayCaller(actor);
    const zone = this.settings().timeZone;
    return {
      timeZone: zone,
      view: gamedayToday(
        this.ctx.storage.sql,
        caller,
        Math.floor(Date.now() / 1000),
        zone,
        this.gamedayLinks(),
      ),
      viewer: this.gamedayViewer(actor),
    };
  }
  private gamedayLinks(): GamedayLinks {
    const core = this.leagueCore();
    return {
      opponentLogo: (game) =>
        opponentLogoPath(
          core,
          game as unknown as Parameters<typeof opponentLogoPath>[1],
        ),
      guildId: this.serverIdOrNull(),
      ranks: this.settings(),
    };
  }
  /** Whose queue a Game Day device keeps: the signed-in Discord id and its person. */
  private gamedayViewer(actor: Actor) {
    const personId = personOf(this.ctx.storage.sql, actor.id) ?? null;
    return { discordId: actor.id, personId };
  }
  /** Both apps share this account's list only inside the current Workshop.
   * Only the input fingerprint is replayed. Grants and names are always live. */
  async peopleBlocks(
    actor: Actor,
    input?: Record<string, unknown>,
  ): Promise<{ result: ReturnType<typeof blockList> } | { error: string }> {
    try {
      const storage = this.ctx.storage;
      if (input) {
        this.pauseRefusal();
        if (!isMutationId(input.requestId))
          throw new InputError(REQUEST_OUT_OF_DATE);
        const digest = sha256Hex(
          new TextEncoder().encode(JSON.stringify(input)),
        );
        const stored = runMutation(
          storage,
          "gameday_ops",
          `people-block:${actor.id}:${input.requestId}`,
          () => {
            changeBlock(
              storage.sql,
              this.teamGamesWho(actor),
              input,
              Math.floor(Date.now() / 1000),
              quietTimes(this.leagueCore()),
            );
            return digest;
          },
        );
        if (stored !== digest) throw new InputError(REQUEST_OUT_OF_DATE);
        await this.schedule();
      }
      return {
        result: blockList(
          storage.sql,
          this.teamGamesWho(actor),
          this.settings(),
        ),
      };
    } catch (error) {
      if (error instanceof InputError) return { error: error.message };
      throw error;
    }
  }
  /** Both apps dismiss the same version for the signed-in account, without writing a game action. */
  async dismissAnnouncement(actor: Actor, input: Record<string, unknown>) {
    try {
      const dismissed = this.ctx.storage.transactionSync(() => {
        this.pauseRefusal();
        return dismissAnnouncement(
          this.ctx.storage.sql,
          this.teamGamesWho(actor),
          input,
        );
      });
      return { result: { dismissed } };
    } catch (error) {
      if (error instanceof InputError)
        return { error: error.message, field: error.field };
      throw error;
    }
  }
  // P14 Player API writes: everything a player does in the Player app.
  /**
   * `POST /api/player/action`: the actor is the session's, never the body's.
   * A request id applies once; the same domain functions as Discord do the work.
   */
  async playerAction(
    actor: Actor,
    body: Record<string, unknown>,
  ): Promise<{ error: string; field?: string } | { result: object }> {
    try {
      this.pauseRefusal();
      const requestId = body?.requestId;
      if (!isMutationId(requestId)) throw new InputError(REQUEST_OUT_OF_DATE);
      const action = parsePlayerAction(body);
      // I'm going keeps its own request ledger and refusals.
      if (action.action === "ice-pick") {
        const { action: _name, ...pick } = action;
        const saved = await this.icePick(actor, {
          requestId,
          ...pick,
          kind: pick.kind as SessionKind,
        });
        if ("error" in saved) return saved;
        // Discord needs the lists. Stride only needs my pick and the goalie count.
        const { mine, as, goalies } = saved.result;
        const jersey =
          mine &&
          as !== "goalie" &&
          suggestSweater(
            this.leagueCore(),
            this.serverId(),
            actor.id,
            actor.roles,
          );
        return {
          result: {
            going: mine,
            goalies: goalies.length,
            mine,
            as,
            ...(jersey && { jersey: true as const }),
          },
        };
      }
      // Keep private rooms and phone numbers out of the request ledger.
      const sent =
        action.action === "report-room"
          ? sha256Hex(new TextEncoder().encode(JSON.stringify(action)))
          : JSON.stringify(
              action.action === "phone-save"
                ? {
                    ...action,
                    phone: await phoneDigest(
                      this.env.SESSION_SECRET,
                      requestId,
                      action.phone,
                    ),
                  }
                : action,
            );
      // The channels this member can see are asked of Discord before the transaction opens.
      const key = `player:${actor.id}:${requestId}`;
      // A replayed request does no fetch: its stored answer is returned as it was.
      const replayed =
        this.ctx.storage.sql
          .exec("SELECT 1 FROM mutations WHERE id = ?", key)
          .toArray().length > 0;
      const viewable =
        action.action === "reserve" && this.serverIdOrNull() && !replayed
          ? await this.visibleChannelsIn(this.serverId(), actor)
          : new Set<string>();
      const stored = runMutation(
        this.ctx.storage,
        "mutations",
        key,
        () => {
          this.writeRefusal(
            action.action === "register"
              ? "profile-save"
              : action.action === "reserve"
                ? "player-reserve"
                : action.action === "offer-decline"
                  ? "player-offer"
                  : SHARPENING_ACTIONS.includes(action.action)
                    ? "player-sharpening"
                    : "player-action",
          );
          const result =
            action.action === "register"
              ? this.playerRegister(actor, action)
              : action.action === "appeal"
                ? this.playerAppeal(actor, action)
                : action.action === "reserve"
                  ? this.playerReserve(actor, action, viewable)
                  : action.action === "cancel-reservation" ||
                      action.action === "request-hollow" ||
                      action.action === "withdraw-request"
                    ? this.playerSharpening(actor, action)
                    : action.action === "offer-decline"
                      ? this.playerOfferDecline(actor, action)
                      : runPlayerAction(this.playerEnv(actor), action);
          return {
            sent,
            result: action.action === "report-room" ? {} : result,
          };
        },
        (previous) => {
          if (previous.sent === sent && action.action === "event-answer")
            memberEvent(
              this.ctx.storage.sql,
              this.teamGamesWho(actor),
              action.eventId,
            );
        },
      );
      if (stored.sent !== sent) throw new InputError(REQUEST_OUT_OF_DATE);
      // A retry after a correction, official posting or membership change
      // must always recheck the current room and reader.
      let result = stored.result;
      if (action.action === "report-room") {
        this.teamGamesWho(actor);
        const sql = this.ctx.storage.sql;
        const person = personOf(sql, actor.id);
        if (!person) throw new InputError("Profile not found.");
        result = {
          room: memberRoom(
            sql,
            action.gameId,
            person,
            Math.floor(Date.now() / 1000),
            actor.roles,
          ),
        };
      }
      await this.schedule();
      return { result };
    } catch (error) {
      if (error instanceof InputError)
        return {
          error: await this.plainText(error.message),
          field: error.field,
        };
      throw error;
    }
  }
  /** Discord markup in a refusal as the web shows it: a role's name and a time in the server's zone. */
  private async plainText(text: string): Promise<string> {
    let out = text;
    const roleIds = [...text.matchAll(/<@&(\d+)>/g)].map((m) => m[1] ?? "");
    if (roleIds.length) {
      const guildId = this.serverIdOrNull();
      const named =
        guildId && !this.review
          ? await discordRequest<{ id: string; name: string }[]>(
              "GET",
              `/guilds/${guildId}/roles`,
              undefined,
              this.env.DISCORD_BOT_TOKEN,
            ).catch(() => null)
          : null;
      for (const id of roleIds)
        out = out.replaceAll(
          `<@&${id}>`,
          named?.find((r) => r.id === id)?.name ?? "a role",
        );
    }
    const zone = this.settings().timeZone;
    return out.replace(/<t:(\d+)(?::[a-zA-Z])?>/g, (_, at: string) => {
      const when = Temporal.Instant.fromEpochMilliseconds(
        Number(at) * 1000,
      ).toZonedDateTimeISO(zone);
      return when.toLocaleString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
    });
  }
  private playerEnv(actor: Actor): PlayerEnv {
    const sql = this.ctx.storage.sql;
    const who = this.teamGamesWho(actor);
    const roles = this.settings();
    const personId = personOf(sql, actor.id);
    if (!personId) throw new InputError("Profile not found.");
    this.profiles.ensure(actor);
    return {
      core: this.leagueCore(),
      storage: this.ctx.storage,
      actorId: actor.id,
      actorName: actor.name,
      actorRoles: actor.roles,
      guildId: this.serverId(),
      personId,
      rank: who.rank,
      onTeam: (teamId, id) => isOnTeam(sql, roles, id, teamId),
      roles,
      quiet: quietTimes(this.leagueCore()),
      teamOff: this.teamOff(),
      now: Math.floor(Date.now() / 1000),
    };
  }
  private registrationTeams(actor: Actor) {
    const sql = this.ctx.storage.sql;
    return this.teamOff()
      ? []
      : registrationTeams(sql, personOf(sql, actor.id), actor.roles);
  }
  /** Register and edit: the Discord form's values into the same `profiles.register`, for the session's own profile only. */
  private playerRegister(
    actor: Actor,
    action: Extract<
      ReturnType<typeof parsePlayerAction>,
      { action: "register" }
    >,
  ) {
    const memberships = this.registrationTeams(actor);
    if (action.expectedMemberships) {
      const expected = new Map(
        action.expectedMemberships.map((team) => [team.id, team.numeral]),
      );
      if (
        expected.size !== memberships.length ||
        memberships.some((team) => expected.get(team.id) !== team.numeral)
      )
        throw new InputError(
          "Your teams changed. Review your profile.",
          "expectedMemberships",
        );
    }
    this.profiles.ensure(actor);
    const override = action.customTeam.trim();
    this.profiles.register(
      actor.id,
      {
        name: action.name,
        number: action.number,
        team:
          override ||
          (action.teamId === "custom"
            ? "Independent"
            : this.profiles.teams().find((t) => t.id === action.teamId)
                ?.name) ||
          "",
        preferredHollow: this.sharpeningOn() ? action.hollow : undefined,
      },
      memberships,
    );
    return { saved: true };
  }
  /** The appeal sent for the session's own suspension: the same own-only write Discord's Record appeal button makes. */
  private playerAppeal(
    actor: Actor,
    action: Extract<ReturnType<typeof parsePlayerAction>, { action: "appeal" }>,
  ) {
    const sql = this.ctx.storage.sql;
    seedRules(this.ctx.storage);
    // The Player surface is the person's own record only, whatever else their access allows.
    recordOwnAppeal(
      {
        sql,
        who: this.teamGamesWho(actor),
        personId: personOf(sql, actor.id),
        now: Math.floor(Date.now() / 1000),
        zone: this.settings().timeZone,
      },
      action.id,
      action.expectedVersion,
    );
    return { saved: true };
  }
  /** The hollow comes from the submitted form; a reservation is never ring usage. */
  private playerReserve(
    actor: Actor,
    action: Extract<
      ReturnType<typeof parsePlayerAction>,
      { action: "reserve" }
    >,
    viewable: ReadonlySet<string>,
  ) {
    const config = this.config(action.sessionId);
    if (!config || config.guildId !== this.serverIdOrNull())
      throw new InputError("Session not found.");
    // Only a session Discord's list shows this member: posted, active, in a channel they can view.
    const post = this.ctx.storage.sql
      .exec<{ active: number; message_id: string | null }>(
        "SELECT active, message_id FROM posts WHERE id = ?",
        config.id,
      )
      .toArray()[0];
    // An offer or a reservation already held is a way in that Discord honours without the list.
    const involved =
      (this.enabledModules().has("team") &&
        this.ctx.storage.sql
          .exec(
            "SELECT 1 FROM sharpen_offers WHERE session_id = ? AND user_id = ? AND outcome IS NULL",
            config.id,
            actor.id,
          )
          .toArray().length > 0) ||
      this.bookings(config.id).some((r) => r.user_id === actor.id);
    if (!involved && !sessionListed(post, config.channelId, viewable))
      throw new InputError("This session is no longer available.");
    this.profiles.ensure(actor);
    this.canBook(config, actor, true);
    if (!this.profiles.read(actor.id).registered_at)
      throw new InputError("Register first.");
    if (!this.stock().some((h) => h.id === action.hollow && bookable(h)))
      throw new InputError("Choose an available hollow.", "hollow");
    this.reserve(
      config,
      actor,
      action.hollow,
      action.currentHollow,
      action.changeConfirmed,
      true,
    );
    const mine = this.bookings(config.id).find((r) => r.user_id === actor.id);
    return {
      reserved: {
        sessionId: config.id,
        slot: mine ? mine.slot + 1 : null,
        at: mine
          ? reservationArrival(config.startsAt, mine, config.slotMinutes)
          : null,
        hollow: action.hollow,
      },
    };
  }
  /** No thanks on a sharpening offer: Discord's decline for the player's own open offer; the DM is edited by the sweep. */
  private playerOfferDecline(actor: Actor, action: { sessionId: string }) {
    if (
      !declineOffer(
        this.ctx.storage,
        action.sessionId,
        actor.id,
        Math.floor(Date.now() / 1000),
      )
    )
      throw new InputError("Offer ended");
    return { declined: { sessionId: action.sessionId } };
  }
  // N-API sharpening: the player's cancel and hollow requests, through the same methods as Discord.
  private playerSharpening(
    actor: Actor,
    action: Extract<
      ReturnType<typeof parsePlayerAction>,
      { action: "cancel-reservation" | "request-hollow" | "withdraw-request" }
    >,
  ) {
    if (action.action === "request-hollow") {
      this.profiles.ensure(actor);
      if (!this.profiles.read(actor.id).registered_at)
        throw new InputError("Register first.");
      const hollow = this.requestHollow(actor.id, action.hollow, action.note);
      return { requested: { hollow } };
    }
    if (action.action === "withdraw-request") {
      this.withdrawRequest(actor.id, action.hollow);
      return { withdrawn: { hollow: action.hollow } };
    }
    const config = this.config(action.sessionId);
    if (!config || config.guildId !== this.serverIdOrNull())
      throw new InputError("Session not found.");
    const booking = this.bookings(config.id).find(
      (r) => r.user_id === actor.id,
    );
    // A slot the player no longer holds is stale; a session with no booking gets Discord's own refusal.
    if (
      booking &&
      action.slot !== undefined &&
      booking.slot + 1 !== action.slot
    )
      throw new InputError(REQUEST_OUT_OF_DATE);
    this.cancel(config, actor.id);
    return {
      cancelled: { sessionId: config.id, slot: (booking?.slot ?? 0) + 1 },
    };
  }
  /** A hollow request, as the Discord form and the Player app both make it; returns the hollow asked for. */
  private requestHollow(
    userId: string,
    hollow: string | undefined,
    note: string,
  ): string {
    if (
      !hollow ||
      !HOLLOW_CATALOG.some((h) => h.id === hollow) ||
      note.length > 200
    )
      throw new InputError(REQUEST_HOLLOW_INVALID);
    if (this.stock().some((h) => h.id === hollow && bookable(h)))
      throw new InputError(REQUEST_HOLLOW_AVAILABLE);
    checkTeamText(note, "note");
    // The timestamp identifies the reviewed request and its notification.
    // Retain it through withdrawal, even when the next note arrives in the same millisecond.
    const last =
      this.ctx.storage.kv.get<number>("last-hollow-request") ??
      this.ctx.storage.sql
        .exec<{ latest: number }>(
          "SELECT COALESCE(MAX(created_at), 0) AS latest FROM requests",
        )
        .one().latest;
    const at = Math.max(Date.now(), last + 1);
    this.ctx.storage.kv.put("last-hollow-request", at);
    this.ctx.storage.sql.exec(
      "INSERT INTO requests VALUES (?, ?, ?, ?) ON CONFLICT(user_id, hollow_id) DO UPDATE SET note = excluded.note, created_at = excluded.created_at",
      userId,
      hollow,
      note.trim(),
      at,
    );
    return hollow;
  }
  private withdrawRequest(userId: string, hollow: string): void {
    this.ctx.storage.sql.exec(
      "DELETE FROM requests WHERE user_id = ? AND hollow_id = ?",
      userId,
      hollow,
    );
  }
  /** `/api/gameday/game`: a refusal with its code for a missing game or anyone but its team's C/A. */
  async gamedayGame(
    actor: Actor,
    id: string,
    since: number | null,
    audience?: string,
  ) {
    const caller = this.gamedayCaller(actor);
    try {
      const game = gamedayGame(
        this.ctx.storage.sql,
        caller,
        id,
        since,
        this.settings().timeZone,
        Math.floor(Date.now() / 1000),
        this.gamedayLinks(),
        audience,
      );
      if (!game)
        return {
          error: "Game not found.",
          code: "unknown-game" as RefusalCode,
          game: null,
        };
      return {
        error: null,
        code: null,
        game,
        viewer: this.gamedayViewer(actor),
      };
    } catch (error) {
      if (error instanceof GamedayRefusal)
        return { error: error.message, code: error.code, game: null };
      throw error;
    }
  }
  /**
   * One Game Day read of the team the caller names. Access is `gamedayTeam`'s, inside the reader:
   * a team the caller may not open and one that does not exist answer the same refusal.
   * Other Game Day readers go through this too, each as a method below the two here.
   */
  private gamedayRead<T>(
    actor: Actor,
    read: (
      caller: { discordId: string; rank: Who["rank"]; manager: boolean },
      now: number,
      zone: string,
    ) => T,
  ) {
    const caller = this.gamedayCaller(actor);
    const zone = this.settings().timeZone;
    try {
      return {
        error: null,
        code: null,
        timeZone: zone,
        viewer: this.gamedayViewer(actor),
        view: read(caller, Math.floor(Date.now() / 1000), zone),
      };
    } catch (error) {
      if (error instanceof GamedayRefusal)
        return { error: error.message, code: error.code, view: null };
      throw error;
    }
  }
  /** `/api/gameday/home`: one team's Home. */
  async gamedayHome(actor: Actor, team: unknown) {
    return this.gamedayRead(actor, (caller, now, zone) =>
      gamedayHome(
        this.ctx.storage.sql,
        caller,
        team,
        now,
        zone,
        this.gamedayLinks(),
      ),
    );
  }
  /** `/api/gameday/calendar`: every active fixture in the signed-in team's date range. */
  async gamedayCalendar(
    actor: Actor,
    input: { team: unknown; from?: string; to?: string },
  ) {
    return this.gamedayRead(actor, (caller, now, zone) =>
      gamedayCalendar(
        this.ctx.storage.sql,
        caller,
        input,
        now,
        zone,
        this.gamedayLinks(),
      ),
    );
  }
  /** `/api/gameday/players`: one team's players. */
  async gamedayPlayers(actor: Actor, team: unknown) {
    return this.gamedayRead(actor, (caller) =>
      gamedayPlayers(this.ctx.storage.sql, caller, team, this.settings()),
    );
  }
  /** `/api/gameday/rules`: the published rules, for a team the caller may open. */
  async gamedayRules(actor: Actor, team: unknown) {
    return this.gamedayRead(actor, (caller) =>
      gamedayRules(this.ctx.storage.sql, caller, team),
    );
  }
  /** `/api/gameday/discipline`: one team's open suspensions and what its Captain may do about them. */
  async gamedayDiscipline(actor: Actor, team: unknown) {
    return this.gamedayRead(actor, (caller, now, zone) =>
      gamedayDiscipline(
        { ...caller, zone, core: this.leagueCore() },
        team,
        now,
      ),
    );
  }
  /**
   * `/api/gameday/action`: one Game Day op, replayed by `opId`. Rank is read
   * inside the transaction, so an op queued before a demotion is refused.
   */
  async submitGameday(
    actor: Actor,
    payload: Record<string, unknown>,
  ): Promise<
    | { error: string; code: RefusalCode; field?: string; detail?: object }
    | { result: OpResult }
  > {
    try {
      this.pauseRefusal();
      const off = this.teamOff();
      if (off) throw new GamedayRefusal(off, "teams-off");
      const key = gamedayOpKey(actor.id, payload);
      const result = runMutation(this.ctx.storage, "gameday_ops", key, () => {
        this.profiles.ensure(actor);
        const caller = this.gamedayCaller(actor);
        const now = Math.floor(Date.now() / 1000);
        const gameAction = isGameAction(payload.action)
          ? applyGameOp
          : isCaptainAction(payload.action)
            ? applyCaptainOp
            : isPenaltyAction(payload.action)
              ? applyPenaltyOp
              : null;
        if (gameAction)
          return gameAction(
            {
              ...caller,
              zone: this.settings().timeZone,
              core: this.leagueCore(),
            },
            now,
            payload,
          );
        if (!isLineupAction(payload.action))
          return applyGamedayOp(this.ctx.storage.sql, caller, now, payload);
        const sql = this.ctx.storage.sql;
        const settings = this.settings();
        const personId = sql
          .exec<{ person_id: string }>(
            "SELECT person_id FROM profiles WHERE discord_id = ?",
            actor.id,
          )
          .one().person_id;
        return applyLineupOp(
          {
            ...caller,
            personId,
            onTeam: (teamId, id) => isOnTeam(sql, settings, id, teamId),
            core: this.leagueCore(),
          },
          now,
          payload,
        );
      });
      await this.schedule();
      // An answer-for receipt can predate the viewer's block. Don't return
      // the player's free text on either a replay or a conflict.
      const current =
        "conflict" in result ? result.conflict.current : result.current;
      if (
        current &&
        "note" in current &&
        "personId" in current &&
        typeof current.personId === "string" &&
        contactLimits(this.ctx.storage.sql, actor.id).people.has(
          current.personId,
        )
      )
        current.note = "";
      return { result };
    } catch (error) {
      if (error instanceof GamedayRefusal)
        return {
          error: error.message,
          code: error.code,
          ...(error.field ? { field: error.field } : {}),
          ...(error.detail ? { detail: error.detail } : {}),
        };
      throw error;
    }
  }
  // P09b: Game Day's readers and actions for duties, subs, the waitlist, phones, reliability and team events.
  // Each names its team and opens it through gamedayAccess (see src/team/gameday-bench.ts).
  private benchRead<T>(
    actor: Actor,
    read: (caller: bench.BenchCaller, now: number, zone: string) => T,
  ) {
    const sql = this.ctx.storage.sql;
    return this.gamedayRead(actor, (caller, now, zone) =>
      read(
        {
          ...caller,
          personId: personOf(sql, actor.id) ?? "",
        },
        now,
        zone,
      ),
    );
  }
  /** A duty per row: its holder, and whether the actor may set it. */
  async gamedayDuties(actor: Actor, input: { team: unknown; game: unknown }) {
    return this.benchRead(actor, (caller, now) =>
      bench.duties(this.ctx.storage.sql, caller, input, now),
    );
  }
  /** The team's sub list, the candidates for a spot and the game's asks. */
  async gamedaySubs(actor: Actor, input: { team: unknown; game: unknown }) {
    return this.benchRead(actor, (caller, now) =>
      bench.subs(this.ctx.storage.sql, caller, input, now),
    );
  }
  /** Who is in, the waitlist, and what a Captain may do to each row. */
  async gamedayWaitlist(actor: Actor, input: { team: unknown; game: unknown }) {
    return this.benchRead(actor, (caller, now) =>
      bench.waitlist(this.ctx.storage.sql, caller, input, now),
    );
  }
  /** A player's number, or `{ phone: null }` for no number and for a caller who may not see it alike. */
  async playerPhone(actor: Actor, input: { team: unknown; person: unknown }) {
    try {
      const read = this.benchRead(actor, (caller) =>
        bench.phone(this.ctx.storage.sql, caller, input),
      );
      if (this.review)
        return {
          phone: read.view?.phone ?? null,
          discordId: null,
          discordName: null,
        };
      return read.view ?? { phone: null };
    } catch (error) {
      if (error instanceof InputError) return { phone: null };
      throw error;
    }
  }
  async playerReliability(
    actor: Actor,
    input: { team: unknown; person: unknown },
  ) {
    return this.benchRead(actor, (caller) =>
      bench.playerReliability(this.ctx.storage.sql, caller, input),
    );
  }
  /** The team's events overlapping [from, to), in epoch seconds. */
  async gamedayEvents(
    actor: Actor,
    input: { team: unknown; from: unknown; to: unknown },
  ) {
    return this.benchRead(actor, (caller) =>
      bench.events(this.ctx.storage.sql, caller, input),
    );
  }
  /**
   * One Game Day write of the bench, replayed by `requestId`. A paused server refuses before the input
   * is read; a refusal rolls back, so it can be sent again.
   */
  private async benchWrite(
    actor: Actor,
    family: string,
    input: Record<string, unknown>,
    apply: (
      caller: bench.BenchCaller,
      now: number,
      requestId: string,
    ) => bench.BenchResult,
  ): Promise<
    | { error: string; code: RefusalCode; field?: string }
    | { result: bench.BenchResult }
  > {
    try {
      this.pauseRefusal();
      const off = this.teamOff();
      if (off) throw new GamedayRefusal(off, "teams-off");
      const requestId = input?.requestId;
      if (
        typeof requestId !== "string" ||
        !/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(
          requestId,
        )
      )
        throw new GamedayRefusal(REQUEST_OUT_OF_DATE, "bad-input");
      const { requestId: _, ...rest } = input;
      // A number is never kept in the ledger: a replay compares a digest of it.
      const sent = JSON.stringify(
        typeof rest.phone === "string"
          ? {
              ...rest,
              phone: await phoneDigest(
                this.env.SESSION_SECRET,
                requestId,
                rest.phone,
              ),
            }
          : rest,
      );
      const stored = runMutation(
        this.ctx.storage,
        "gameday_ops",
        `gameday-${family}:${actor.id}:${requestId}`,
        () => {
          this.profiles.ensure(actor);
          const caller = this.gamedayCaller(actor);
          const sql = this.ctx.storage.sql;
          const personId = personOf(sql, actor.id) ?? "";
          return {
            sent,
            result: refusing(() =>
              apply(
                {
                  ...caller,
                  personId,
                  guildId: this.ctx.storage.kv.get<string>("guild-id"),
                  guildName: this.serverBrand()?.name,
                },
                Math.floor(Date.now() / 1000),
                requestId,
              ),
            ),
          };
        },
        (previous) => {
          if (previous.sent !== sent) return;
          const sql = this.ctx.storage.sql;
          const team = gamedayTeam(sql, this.gamedayCaller(actor), input.team);
          if (family === "events")
            bench.authorizeEventReplay(
              sql,
              team,
              input,
              requestId,
              previous.result,
              actor.id,
            );
        },
      );
      if (stored.sent !== sent)
        throw new GamedayRefusal(REQUEST_OUT_OF_DATE, "bad-input");
      await this.schedule();
      return { result: stored.result };
    } catch (error) {
      if (error instanceof InputError)
        return {
          error: error.message,
          code: error instanceof GamedayRefusal ? error.code : "bad-input",
          ...(error.field ? { field: error.field } : {}),
        };
      throw error;
    }
  }
  /** Waitlist moves and duties: move-in, to-waitlist, move-up, move-down, set-duty, clear-duty, skip-duty, unskip-duty. */
  async gamedayBenchAction(actor: Actor, input: Record<string, unknown>) {
    return this.benchWrite(actor, "bench", input, (caller, now) =>
      bench.benchAction(this.ctx.storage.sql, caller, now, input),
    );
  }
  /** The sub list and the asks: sub-list-save, ask-start, ask-stop. */
  async gamedaySubAction(actor: Actor, input: Record<string, unknown>) {
    return this.benchWrite(actor, "subs", input, (caller, now) =>
      bench.subAction(
        this.ctx.storage.sql,
        caller,
        now,
        input,
        quietTimes(this.leagueCore()),
      ),
    );
  }
  /** Add player and a Captain's phone number: player-add, phone-set. */
  async gamedayPeopleAction(actor: Actor, input: Record<string, unknown>) {
    return this.benchWrite(actor, "people", input, (caller, now) =>
      bench.peopleAction(this.ctx.storage.sql, caller, now, input),
    );
  }
  /** Sync now for a team: sync-now. The feed's counts are read before the transaction, as Discord's button does. */
  async gamedayLeagueAction(actor: Actor, input: Record<string, unknown>) {
    const team = typeof input.team === "string" ? input.team : "";
    const status = await syncNowStatus(this.leagueCore(), team).catch(
      () => null,
    );
    return this.benchWrite(actor, "league", input, (caller, now) =>
      bench.leagueAction(this.ctx.storage.sql, caller, now, input, {
        core: this.leagueCore(),
        status,
        zone: this.settings().timeZone,
      }),
    );
  }
  /** Team events and private game announcements. */
  async gamedayEventAction(actor: Actor, input: Record<string, unknown>) {
    return this.benchWrite(actor, "events", input, (caller, now, requestId) =>
      bench.eventAction(
        this.ctx.storage.sql,
        caller,
        now,
        input,
        this.settings().timeZone,
        requestId,
      ),
    );
  }
  async teamOverview(actor: Actor) {
    const who = this.teamGamesWho(actor);
    const sql = this.ctx.storage.sql;
    // Each item derives from the rule its page enforces, so navigation never offers a page that refuses.
    return {
      ...overview(sql, who, Math.floor(Date.now() / 1000)),
      players: canSeePlayers(sql, who),
      // The League page: managers, where some team's source offers a schedule to read.
      league: who.access.manager && leagueFeatures(this.leagueCore()).page,
      games: readableTeams(sql, who).length > 0,
      // A count only managers act on (design 11.9); everyone else gets nothing to count.
      likelySuspensions: who.access.manager
        ? openWarnings(
            sql,
            todayIn(
              Math.floor(Date.now() / 1000),
              this.settings().timeZone,
            ).toString(),
          )
        : null,
    };
  }
  /** `/api/team/overview-games`: the Overview's games, answers and problems. */
  async teamOverviewGames(actor: Actor) {
    return overviewGames(
      this.ctx.storage.sql,
      this.teamGamesWho(actor),
      Math.floor(Date.now() / 1000),
      this.settings().timeZone,
      this.gamedayLinks(),
    );
  }
  async teamGames(actor: Actor, filter: GameFilter) {
    return listGames(
      this.ctx.storage.sql,
      this.teamGamesWho(actor),
      Math.floor(Date.now() / 1000),
      filter,
    );
  }
  /** The Games page: the games with their list problems, the teams the caller reads and the seasons. */
  async teamGamesView(actor: Actor, filter: GameFilter) {
    return gamesView(
      { storage: this.ctx.storage },
      this.teamGamesWho(actor),
      Math.floor(Date.now() / 1000),
      filter,
    );
  }
  async teamGame(actor: Actor, id: string) {
    const settings = this.settings();
    const game = readGame(
      this.ctx.storage.sql,
      this.teamGamesWho(actor),
      id,
      settings,
      settings,
    );
    return { ...game, opponentLogo: opponentLogoPath(this.leagueCore(), game) };
  }
  /** One team's suspensions; null for a team that is missing and for anyone but its C/A and managers (design 18.12). */
  async teamDiscipline(actor: Actor, teamId: string) {
    const who = this.teamGamesWho(actor);
    seedRules(this.ctx.storage);
    return disciplineView(this.ctx.storage.sql, who, teamId, {
      now: Math.floor(Date.now() / 1000),
      zone: this.settings().timeZone,
    });
  }
  /** The member's own discipline for the web profile: never anyone else's; undefined while the team module is off (design 18.12). */
  async profileDiscipline(actor: Actor) {
    if (!this.enabledModules().has("team")) return undefined;
    const sql = this.ctx.storage.sql;
    const personId = personOf(sql, actor.id);
    if (!personId) return null;
    return ownDiscipline(
      sql,
      personId,
      Math.floor(Date.now() / 1000),
      this.settings().timeZone,
    );
  }
  private rosterTeams() {
    return new Set(
      [...teamOffers(this.leagueCore())]
        .filter(([, offer]) => offers(offer, "roster"))
        .map(([id]) => id),
    );
  }
  /** The Players page; null for anyone but managers and C/A (design 11.6). */
  async teamPlayers(actor: Actor, filter: PlayerFilter) {
    const { timeZone } = this.settings();
    const rosterTeams = this.rosterTeams();
    const view = playersView(
      this.ctx.storage.sql,
      this.teamGamesWho(actor),
      filter,
      todayIn(Math.floor(Date.now() / 1000), timeZone).toString(),
      rosterTeams,
    );
    // League statuses exist only for teams whose source reads rosters.
    return (
      view && {
        ...view,
        players: personFacts(
          this.ctx.storage.sql,
          this.settings(),
          Math.floor(Date.now() / 1000),
          view.players,
        ),
        timeZone,
        league: { roster: rosterTeams.size > 0 },
      }
    );
  }
  /** What joining two player records moves, for a manager's confirm; refuses what the join refuses. */
  async teamJoinPreview(keepId: string, dropId: string) {
    return joinPreview(this.ctx.storage.sql, keepId, dropId);
  }
  /** Every record a manager may join, with only what tells two apart. */
  async teamJoinPeople() {
    return joinCandidates(this.ctx.storage.sql);
  }
  /** One team's members, ranks and history; null for a team that is missing and for anyone but its C/A and managers. */
  async teamPage(actor: Actor, teamId: string) {
    const off = this.teamOff();
    if (off) throw new InputError(off);
    const settings = this.settings();
    const page = teamPage(
      this.ctx.storage.sql,
      computeAccess(actor, settings, this.sharpeningOn()),
      settings,
      actor,
      teamId,
    );
    if (!page) return null;
    return {
      ...page,
      messages: teamMessages(
        this.ctx.storage.sql,
        teamId,
        settings,
        Math.floor(Date.now() / 1000),
      ),
    };
  }
  private teamLinkWrite(actor: Actor, payload: Record<string, unknown>) {
    const sql = this.ctx.storage.sql;
    const settings = this.settings();
    const access = computeAccess(actor, settings, this.sharpeningOn());
    // The route read the channel from Discord and put the result here.
    const state = payload.channelState as ChannelState | undefined;
    if (payload.action === "team-link-roles")
      saveRoles(sql, access, settings, actor.id, payload);
    else if (payload.action === "team-link-channel") {
      saveChannel(sql, access, actor.id, payload, state);
      // The route found it among this server's channels.
      if (state && state !== "missing")
        recordVerified(this.ctx.storage, [payload.channelId]);
      followChannels({ storage: this.ctx.storage });
    } else if (payload.action === "team-link-check" && state)
      recordChannelCheck(sql, access, String(payload.teamId ?? ""), state);
    else throw new InputError("Choose a team link.");
    return {};
  }
  /**
   * The one dispatcher for team writes (`/api/team/action`). The tier of each
   * action is checked here, inside the transaction, from the verified actor.
   */
  /** `verified`: channels the route read from Discord and found in this server. */
  async submitTeam(
    actor: Actor,
    payload: Record<string, unknown>,
    verified: readonly string[] = [],
  ): Promise<{ error: string; field?: string } | { result: object }> {
    try {
      this.pauseRefusal();
      return { result: await this.teamMutation(actor, payload, verified) };
    } catch (error) {
      if (error instanceof InputError)
        return { error: error.message, field: error.field };
      throw error;
    }
  }
  private async teamMutation(
    actor: Actor,
    payload: Record<string, unknown>,
    verified: readonly string[],
  ) {
    const off = this.teamOff();
    if (off) throw new InputError(off);
    if (!isMutationId(payload.requestId))
      throw new InputError(REQUEST_OUT_OF_DATE);
    const action = String(payload.action);
    const key = `team:${actor.id}:${payload.requestId}`;
    // Sync Now needs the day's league counts, read before the transaction; a replay never asks.
    const feedStatus =
      (action === "sync-now" || action === "game-check-again") &&
      computeAccess(actor, this.settings(), this.sharpeningOn()).manager &&
      this.ctx.storage.sql
        .exec("SELECT 1 FROM mutations WHERE id = ?", key)
        .toArray().length === 0
        ? await syncNowStatus(
            this.leagueCore(),
            action === "sync-now"
              ? String(payload.teamId ?? "")
              : (this.ctx.storage.sql
                  .exec<{ team_id: string }>(
                    "SELECT team_id FROM games WHERE id = ?",
                    String(payload.id ?? ""),
                  )
                  .toArray()[0]?.team_id ?? ""),
          )
        : null;
    // Check again looks at Discord, so it runs before the transaction; a replay never asks.
    if (
      action === "thread-check" &&
      computeAccess(actor, this.settings()).manager &&
      this.ctx.storage.sql
        .exec("SELECT 1 FROM mutations WHERE id = ?", key)
        .toArray().length === 0
    )
      await checkThreadAgain(
        this.leagueCore(),
        String(payload.teamId ?? ""),
        Math.floor(Date.now() / 1000),
      );
    const apply = () => {
      // A replay is answered before this, so a request that already ran is never refused later.
      // Teams may have been turned off while this request awaited.
      const late = this.teamOff();
      if (late) throw new InputError(late);
      const sql = this.ctx.storage.sql;
      const settings = this.settings();
      const access = computeAccess(actor, settings, this.sharpeningOn());
      const who = this.teamGamesWho(actor);
      const now = Math.floor(Date.now() / 1000);
      const teamId = String(payload.teamId ?? "");
      const gameId = String(payload.id ?? "");
      const patch =
        payload.patch &&
        typeof payload.patch === "object" &&
        !Array.isArray(payload.patch)
          ? (payload.patch as Record<string, unknown>)
          : {};
      const deny = (ok: boolean, message: string) => {
        if (!ok) throw new InputError(message);
      };
      // Captains and Alternates work in Discord and Game Day; these actions are the dashboard's, for managers and administrators.
      // Retrying a post, league decisions and discipline have no screen there yet, so they stay open to their holders.
      deny(
        access.manager || !managerTeamAction(action),
        "Only a manager can do this.",
      );
      let extra: Record<string, unknown> = {};
      this.profiles.ensure(actor);
      recordVerified(this.ctx.storage, verified);
      if (action === "rank-set" || action === "rank-clear")
        writeRank(sql, access, actor, payload);
      else if (action === "positions") {
        const person = positionsPerson(sql, {
          off: this.teamOff(),
          actorId: actor.id,
        });
        savePositions(sql, person, payload.positions, "self", actor.id);
      } else if (action === "thread-check") {
        deny(access.manager, "Only a manager can do this.");
      } else if (action === "positions-import") {
        deny(access.manager, "Only a manager can do this.");
        extra = {
          positions: importPositions(
            sql,
            payload.csv,
            actor.id,
            payload.dryRun === true,
          ),
        };
      } else if (action === "game-add") {
        const game = addGame(
          sql,
          who,
          settings.timeZone,
          now,
          payload as unknown as NewGame,
        );
        extra = { gameId: game.id };
      } else if (action === "game-edit")
        editGame(sql, who, now, gameId, payload);
      else if (action === "game-cancel") cancelGame(sql, who, now, gameId);
      else if (action === "game-restore") restoreGame(sql, who, now, gameId);
      else if (action === "game-delete") {
        deleteGame(sql, who, gameId);
        // Uploaded games keep a tombstone. Only explicit deletion should
        // remove their jobs, never a season archive or schedule correction.
        sql.exec("DELETE FROM hone_jobs WHERE game_id=?", gameId);
      } else if (action === "game-check-again")
        extra = checkAgain(this.leagueCore(), who, gameId, feedStatus);
      else if (action === "result-enter")
        enterResult(
          sql,
          {
            discordId: actor.id,
            rank: who.rank,
            manager: who.access.manager,
          },
          now,
          {
            gameId,
            goalsFor: payload.goalsFor,
            goalsAgainst: payload.goalsAgainst,
            decidedIn: payload.decidedIn,
          },
        );
      else if (action === "post-retry")
        retryGamePost(sql, who, now, gameId, String(payload.key ?? ""));
      else if (action === "settings-team") {
        allow(who, teamId);
        if (payload.useDefaults === true) clearGameSettings(sql, teamId);
        else saveGameSettings(sql, teamId, patch);
        // A raised or cleared maximum moves waiters in with the save.
        if (payload.useDefaults === true || changesSeats(patch))
          rebalanceTeam(sql, teamId, now);
      } else if (action === "hone" || action === "hone-plus") {
        deny(
          access.administrator,
          "Only an administrator can change Hone access.",
        );
        setTeamHone(sql, teamId, action, payload.enabled, actor.id, now);
      } else if (action === "lineup-method") {
        // The same function Game Day calls, for a manager acting for the team; its refusal reads as a dashboard one.
        try {
          const done = chooseMethod(
            {
              discordId: actor.id,
              rank: who.rank,
              manager: who.access.manager,
              zone: settings.timeZone,
              core: this.leagueCore(),
            },
            now,
            teamId,
            payload,
          );
          extra = {
            method: done.method,
            lineupEnabled: done.lineupEnabled,
            matchPositions: done.matchPositions,
          };
        } catch (error) {
          if (error instanceof GamedayRefusal)
            throw new InputError(error.message);
          throw error;
        }
      } else if (SEASON_ACTIONS.includes(action)) {
        extra = seasonAction(
          sql,
          access,
          actor.id,
          payload,
          now,
          settings.timeZone,
          this.leagueCore(),
        );
        // A newly linked team's games come with the next league plan (the feed keeps one request per page).
        if (action === "season-link" && Number(extra.linked) > 0)
          requestReplan(this.leagueCore(), now);
      } else if (action === "league-decide") {
        const decision = payload.decision;
        if (decision !== "apply" && decision !== "keep")
          throw new InputError(`Choose ${USE_LEAGUE} or ${KEEP_OURS}.`);
        decideReview(
          sql,
          who,
          now,
          String(payload.id ?? ""),
          decision,
          typeof payload.target === "string" ? payload.target : undefined,
          this.leagueCore(),
          typeof payload.seenAt === "number" ? payload.seenAt : undefined,
        );
      } else if (action === "sync-now")
        extra = syncNow(
          this.leagueCore(),
          who,
          teamId,
          feedStatus,
          settings.timeZone,
        );
      else if (action === "rulebooks-set" || action === "team-rulebook-set") {
        changeRulebook(
          sql,
          access,
          actor.id,
          payload,
          todayIn(now, settings.timeZone).toString(),
          now,
        );
      } else if (isRuleAction(action)) {
        seedRules(this.ctx.storage);
        extra = applyRuleAction(
          sql,
          access,
          actor.id,
          payload,
          Date.now(),
          this.ctx.storage.kv,
        );
      } else if (isWarningAction(action)) {
        deny(access.manager, "Only a manager can do this.");
        seedRules(this.ctx.storage);
        const { gameId } = applyWarningAction(
          this.leagueCore(),
          {
            sql,
            who,
            personId: personOf(sql, actor.id),
            now,
            zone: settings.timeZone,
          },
          action,
          payload,
        );
        touchGame(sql, gameId);
      } else if (isDisciplineAction(action)) {
        // The dashboard is for managers; appeals stay open to the suspended person's own profile.
        if (DASHBOARD_DISCIPLINE.has(action))
          deny(access.manager, "Only a manager can do this.");
        seedRules(this.ctx.storage);
        extra = applyDisciplineAction(
          {
            sql,
            who,
            personId: personOf(sql, actor.id),
            now,
            zone: settings.timeZone,
          },
          payload,
        );
      } else if (isApprovalAction(action)) {
        extra = applyApprovalAction(
          { sql, who, now },
          action as "approval-set" | "approval-clear",
          payload,
        );
      } else if (isPlayerAction(action)) {
        seedRules(this.ctx.storage);
        const { claimOutcomes, ...rest } = applyPlayerAction(
          {
            sql,
            who,
            now,
            rosterTeams:
              action === "player-confirm-strong" &&
              payload.expectedMatches !== undefined &&
              who.access.manager
                ? this.rosterTeams()
                : undefined,
          },
          payload,
        );
        queueClaimOutcomes(
          this.leagueCore(),
          (claimOutcomes ?? []) as ClaimOutcome[],
        );
        extra = rest;
      } else if (isMergeAction(action)) {
        extra = applyMergeAction({ sql, who, now }, payload);
      } else throw new InputError("Unknown action.");
      return { saved: true, ...extra };
    };
    const result = runMutation(
      this.ctx.storage,
      "mutations",
      key,
      apply,
      (saved) => {
        if (!isSeasonChange(action) && !("seasonChange" in saved)) return;
        if (
          !computeAccess(actor, this.settings()).administrator ||
          !("seasonChange" in saved) ||
          saved.seasonChange !== seasonRequest(payload) ||
          !("version" in saved) ||
          saved.version !==
            findSeason(this.ctx.storage.sql, String(payload.season ?? ""), true)
              ?.removal_version
        )
          throw new InputError(REQUEST_OUT_OF_DATE);
      },
    );
    if (isSeasonChange(action)) await settleFeed(this.leagueCore());
    await this.schedule();
    return result;
  }
  async profileMutation(actor: Actor, payload: Record<string, unknown>) {
    this.pauseRefusal();
    if (!isMutationId(payload.requestId))
      throw new InputError(REQUEST_OUT_OF_DATE);
    await this.syncEquipment(this.serverId());
    if (
      payload.action === "profile-complete" &&
      payload.correct === true &&
      payload.pairs === 0
    ) {
      this.operator(actor);
      await this.identifyUsagePool(
        String(payload.sessionId),
        String(payload.profileId || actor.id),
      );
    }
    const result = this.ctx.storage.transactionSync(() => {
      this.profiles.ensure(actor);
      const id = String(payload.profileId || actor.id);
      if (payload.action === "reservation-cancel") {
        if (!computeAccess(actor, this.settings(), this.sharpeningOn()).manager)
          this.operator(actor);
      } else if (
        id !== actor.id ||
        (String(payload.action).startsWith("team-") &&
          !/^team-(link|suggestion|save|delete)/.test(
            String(payload.action),
          )) ||
        String(payload.action).startsWith("label-") ||
        payload.action === "profile-sharpen" ||
        payload.action === "profile-undo" ||
        payload.action === "walkin-add" ||
        payload.action === "walkin-remove" ||
        payload.action === "sync-members"
      )
        this.operator(actor);
      const key = `profile:${actor.id}:${payload.requestId}`;
      const seen = this.ctx.storage.sql
        .exec<{ result: string }>(
          "SELECT result FROM mutations WHERE id=?",
          key,
        )
        .toArray()[0];
      if (seen)
        return JSON.parse(seen.result) as {
          saved: boolean;
          batchId?: string;
          teamId?: string;
          completedAt?: number;
        };
      this.writeRefusal(payload.action);
      if (
        (payload.action === "label-assign" ||
          payload.action === "label-revoke") &&
        payload.expectedLabelRevision !== undefined &&
        this.reviewedLabel(String(payload.code)).revision !==
          payload.expectedLabelRevision
      )
        throw new InputError(
          "This label changed. Refresh the label.",
          "expectedLabelRevision",
        );
      // Team setup is manager and administrator work, not a Sharpener's.
      if (
        (payload.action === "team-save" || payload.action === "team-delete") &&
        !computeAccess(actor, this.settings(), this.sharpeningOn()).manager
      )
        throw new InputError("Only a manager can do this.");
      let extra: {
        batchId?: string;
        teamId?: string;
        applied?: number;
        setId?: string;
        /** When the pair was settled: what an undo of it names. */
        completedAt?: number;
      } = {};
      if (payload.action === "profile-save")
        this.profiles.register(id, payload);
      else if (payload.action === "positions-save") {
        const person = positionsPerson(this.ctx.storage.sql, {
          off: this.teamOff(),
          actorId: actor.id,
          profileId: id,
        });
        savePositions(
          this.ctx.storage.sql,
          person,
          payload.positions,
          "self",
          actor.id,
        );
      } else if (payload.action === "profile-preference")
        this.profiles.setPreferredHollow(id, payload.preferredHollow);
      else if (payload.action === "profile-hollows") {
        this.confirmScanHollows(actor, id, payload);
      } else if (payload.action === "label-create") {
        const batchId = String(payload.requestId);
        this.profiles.createLabels(payload.count, batchId);
        extra = { batchId };
      } else if (payload.action === "label-assign")
        this.profiles.assignLabel(
          String(payload.code),
          payload.profileId ? String(payload.profileId) : null,
          payload.label,
          payload.expectedProfileId,
        );
      else if (payload.action === "label-revoke")
        this.profiles.revokeLabel(String(payload.code));
      else if (payload.action === "team-save") {
        const core = this.leagueCore();
        const picked = payload.leagueTeam;
        const url =
          typeof payload.teamUrl === "string" ? payload.teamUrl.trim() : "";
        const directory =
          (picked || url) && !payload.id && !this.teamOff()
            ? leagueTeamOptions(core)
            : null;
        const option = directory?.teams.find((t) => t.key === picked);
        if ((picked && !option) || (url && (!directory || picked)))
          throw new InputError("Choose a team from the current league.");
        const teamId = this.profiles.saveTeam({
          ...payload,
          name: option?.name ?? payload.name,
        });
        if (option?.seasonRef || url) {
          seasonLink(
            core.storage.sql,
            actor.id,
            option
              ? {
                  teamId,
                  seasonRef: option.seasonRef,
                  leagueTeamRef: option.leagueTeamRef,
                }
              : { teamId, url },
          );
          requestReplan(core, Math.floor(Date.now() / 1000));
        }
        extra = { teamId };
      } else if (payload.action === "team-delete") {
        // Before the team row goes, which takes its thread row with it; a refused delete rolls both back.
        forgetTeamThreads(this.ctx.storage, String(payload.id));
        forgetTeamRinks(this.leagueCore(), String(payload.id));
        this.profiles.deleteTeam(String(payload.id));
      } else if (
        payload.action === "team-rank-set" ||
        payload.action === "team-rank-clear"
      ) {
        const off = this.teamOff();
        if (off) throw new InputError(off);
        writeRank(
          this.ctx.storage.sql,
          computeAccess(actor, this.settings(), this.sharpeningOn()),
          actor,
          payload,
        );
      } else if (String(payload.action).startsWith("team-link"))
        extra = this.teamLinkWrite(actor, payload);
      else if (
        payload.action === "team-suggestions-accept" ||
        payload.action === "team-suggestion-dismiss"
      ) {
        const access = computeAccess(
          actor,
          this.settings(),
          this.sharpeningOn(),
        );
        if (payload.action === "team-suggestions-accept") {
          const channels: string[] = [];
          extra = {
            applied: acceptSuggestions(
              this.ctx.storage.sql,
              access,
              this.settings(),
              actor.id,
              payload,
              channels,
            ),
          };
          // The route found each among this server's channels.
          recordVerified(this.ctx.storage, channels);
        } else
          dismissSuggestion(this.ctx.storage.sql, access, actor.id, payload);
      } else if (payload.action === "sync-members")
        this.ctx.storage.kv.put("member-sync", {
          after: "0",
          count: 0,
          next: Date.now(),
          completedAt: null,
          error: null,
        });
      else if (payload.action === "profile-undo")
        this.withEquipmentReply(key, () =>
          this.undoSettled(
            String(payload.sessionId),
            id,
            Number(payload.completedAt),
          ),
        );
      else if (payload.action === "walkin-add")
        this.addWalkIn(
          this.sessionOf(payload.sessionId),
          id,
          actor.id,
          payload.hollow,
          payload.note,
        );
      else if (payload.action === "walkin-remove")
        this.removeWalkIn(this.sessionOf(payload.sessionId), id);
      else if (payload.action === "reservation-cancel")
        this.cancelFor(this.sessionOf(payload.sessionId), id, payload.slot);
      else if (
        payload.action === "profile-sharpen" ||
        payload.action === "profile-complete"
      ) {
        this.operator(actor);
        if (
          (payload.equipmentEpoch !== undefined ||
            payload.ringGeneration !== undefined) &&
          payload.pairs !== 0 &&
          Number(payload.equipmentEpoch) !==
            (this.ctx.storage.kv.get<number>("equipment-epoch") ?? 0)
        )
          throw new InputError(
            "The equipment pool changed. Reopen the profile.",
          );
        // A retry of accepted work returned its original reply above. Only
        // check the ring for new usage, never for a reversal of old usage.
        if (
          payload.ringGeneration !== undefined &&
          payload.pairs !== 0 &&
          this.stock().find((ring) => ring.id === payload.hollow)
            ?.generation !== payload.ringGeneration
        )
          throw new InputError("This ring was replaced. Reopen the profile.");
        this.withEquipmentReply(key, () => {
          const cycles = Number(
            payload.cyclesPerBlade ?? this.settings().cyclesPerBlade,
          );
          if (payload.action === "profile-complete") {
            const config = this.config(String(payload.sessionId));
            if (!config) throw new InputError("Reservation not found.");
            const booking = this.reservationOf(
              config,
              id,
              Number(payload.slot),
            );
            if (
              (payload.expectedBookedHollow !== undefined &&
                payload.expectedBookedHollow !== booking.hollow_id) ||
              (payload.expectedCompletedAt !== undefined &&
                payload.expectedCompletedAt !== (booking.completed_at ?? null))
            )
              throw new InputError(RESERVATION_CHANGED);
            this.reopenForCorrection(
              config,
              booking,
              payload.correct === true,
              payload.pairs === 0 ? 0 : 1,
            );
            if (payload.confirmProfileHollows === true)
              this.confirmScanHollows(actor, id, payload);
            const completedAt = this.complete(
              config,
              booking,
              actor.id,
              cycles,
              String(payload.hollow),
              payload.pairs === 0 ? 0 : 1,
              payload.note,
              payload.hollowChangeConfirmed === true,
            );
            extra = { completedAt };
          } else {
            extra = {
              completedAt: this.recordProfileSharpening(
                actor,
                id,
                payload,
                cycles,
              ),
            };
          }
        });
      } else throw new InputError("Unknown action.");
      const value = { saved: true, ...extra };
      this.ctx.storage.sql.exec(
        "INSERT INTO mutations VALUES (?, ?)",
        key,
        JSON.stringify(value),
      );
      return value;
    });
    if (payload.action === "label-create" && result.batchId)
      await this.publishLabels(
        this.profiles.batch(result.batchId),
        this.serverId(),
      );
    if (payload.action === "team-delete") {
      await this.schedule();
      await this.tellRinks();
    }
    if (
      payload.action === "team-save" &&
      (payload.leagueTeam || payload.teamUrl)
    )
      await this.schedule();
    return this.finishEquipmentMutation(
      `profile:${actor.id}:${payload.requestId}`,
      result,
    );
  }

  async sharpeningSessions(actor: Actor, playerId?: string) {
    this.operator(actor);
    this.sharpeningRefusal();
    return this.ctx.storage.sql
      .exec<{
        id: string;
        description: string;
        startsAt: number;
        endsAt: number;
      }>(
        `SELECT s.id, json_extract(s.config, '$.description') AS description, json_extract(s.config, '$.startsAt') AS startsAt,
       json_extract(s.config, '$.startsAt') + COALESCE(json_extract(s.config, '$.capacity'), 1) * COALESCE(json_extract(s.config, '$.slotMinutes'), 5) * 60 + ${WORK_GRACE_SECONDS} AS endsAt
       FROM sessions s WHERE endsAt > ? AND COALESCE(json_extract(s.config, '$.cancelled'), 0) = 0
       AND NOT EXISTS (SELECT 1 FROM events e WHERE e.session_id=s.id AND e.user_id=? AND e.kind='completed')
       ORDER BY startsAt`,
        Math.floor(Date.now() / 1000),
        playerId ?? null,
      )
      .toArray();
  }

  /** What Grind's menu says beside its places, in one read. */
  async sharpeningCounts(actor: Actor, guildId?: string) {
    this.operator(actor);
    this.sharpeningRefusal();
    await this.syncEquipment(guildId);
    const now = Math.floor(Date.now() / 1000);
    const sql = this.ctx.storage.sql;
    const sessions = sql
      .exec<{ config: string }>(
        "SELECT config FROM sessions WHERE COALESCE(json_extract(config, '$.cancelled'), 0) = 0 ORDER BY json_extract(config, '$.startsAt')",
      )
      .toArray()
      .map((row) => JSON.parse(row.config) as SessionConfig);
    const rinkDay = new Intl.DateTimeFormat("en-CA", {
      timeZone: this.settings().timeZone,
    });
    const next = sessions.find((s) => workEndsAt(s) > now);
    const tonight =
      next && rinkDay.format(next.startsAt * 1000) <= rinkDay.format(now * 1000)
        ? next
        : undefined;
    const pairs = tonight ? this.bookings(tonight.id) : [];
    const walkIns = tonight ? this.walkIns(tonight.id) : [];
    const wanted = new Map<string, number>();
    for (const r of next ? this.bookings(next.id) : [])
      if (!r.completed_at && r.hollow_id)
        wanted.set(r.hollow_id, (wanted.get(r.hollow_id) ?? 0) + 1);
    const most = [...wanted].sort((a, b) => b[1] - a[1])[0]?.[0];
    const ring = this.stock().find((h) => h.id === most);
    return {
      /** Pairs still to sharpen tonight; null with no session today or nobody at it. */
      toGo:
        pairs.length || walkIns.length
          ? waitingOrder(pairs, walkIns).length
          : null,
      requests: this.requestRows().length,
      ring: ring
        ? {
            id: ring.id,
            left: Math.max(0, ring.cycle_capacity - ring.cycles_used),
          }
        : null,
      ahead: sessions.filter((s) => s.startsAt > now).length,
    };
  }

  // Operators the browser verified against Discord recently. The live roster
  // poll trusts this instead of calling Discord on every tick.
  private rosterOperators = new Map<string, number>();
  async eventRoster(actor: Actor, eventId: string) {
    this.operator(actor);
    this.sharpeningRefusal();
    const roster = this.roster(eventId);
    if (this.rosterOperators.size >= 500) this.rosterOperators.clear();
    this.rosterOperators.set(actor.id, Date.now());
    return roster;
  }
  // Null when the caller has to verify again with a full roster request.
  async liveRoster(actorId: string, eventId: string) {
    // Null sends the poll to the full request, which says why.
    if (!this.sharpeningOn()) return null;
    const verified = this.rosterOperators.get(actorId);
    if (verified === undefined || Date.now() - verified > LIVE_ROSTER_TRUST_MS)
      return null;
    return this.roster(eventId);
  }
  private roster(eventId: string) {
    const event = this.config(eventId);
    if (!event) throw new InputError("Event not found.");
    const reservations = this.ctx.storage.sql
      .exec<{
        user_id: string;
        name: string;
        number: string;
        avatar: string | null;
        slot: number;
        hollow_id: string;
        hollow_change: number;
        completed_at: number | null;
        actual_hollow_id: string | null;
        actual_cycles_per_blade: number | null;
        actual_pairs: number | null;
        outcome: string | null;
        note: string;
      }>(
        `SELECT r.user_id, COALESCE(NULLIF(p.name,''),m.name,r.user_id) AS name, COALESCE(p.number,'') AS number, m.avatar,
      r.slot, r.hollow_id, r.hollow_change, r.completed_at, r.actual_hollow_id, r.actual_cycles_per_blade, r.actual_pairs, r.outcome, r.confirmation_note AS note FROM reservations r
      LEFT JOIN members m ON m.id=r.user_id LEFT JOIN profiles f ON f.discord_id=r.user_id LEFT JOIN people p ON p.id=f.person_id
      WHERE r.session_id=? ORDER BY r.slot`,
        eventId,
      )
      .toArray();
    const walkIns = this.walkIns(eventId);
    const lastNotes = this.lastNotes(eventId);
    const last = (userId: string) => lastNotes.get(userId) ?? "";
    const sharpened = this.eventWalkIns(eventId);
    const plates = this.plates(
      [...reservations, ...walkIns, ...sharpened].map((row) => row.user_id),
    );
    const lettered = (userId: string): { letter?: "C" | "A" } => {
      const letter = plates.get(userId)?.letter;
      return letter ? { letter } : {};
    };
    return {
      id: event.id,
      description: event.description,
      startsAt: event.startsAt,
      slotMinutes: event.slotMinutes ?? 5,
      capacity: event.capacity,
      timeZone: this.settings().timeZone,
      status: sessionStatus(event),
      workOpen: workOpen(event),
      reservations: reservations.map((r) => ({
        ...r,
        ...lettered(r.user_id),
        last_note: last(r.user_id),
      })),
      offers: offerCounts(this.ctx.storage.sql, event.id),
      /** Walk-ins that were sharpened. */
      walkups: sharpened.map((w) => ({ ...w, ...lettered(w.user_id) })),
      /** Walk-ins still waiting, or not sharpened. */
      walkIns: walkIns
        .filter((w) => w.outcome !== "sharpened")
        .map((w) => ({
          user_id: w.user_id,
          name: w.player_name ?? w.user_name ?? w.user_id,
          number: w.player_number ?? "",
          ...lettered(w.user_id),
          avatar: w.avatar ?? null,
          hollow_id: w.hollow_id,
          hollow_change: w.hollow_change ?? 0,
          added_at: w.added_at,
          completed_at: w.completed_at ?? null,
          outcome: w.outcome ?? null,
          note: w.confirmation_note ?? "",
          last_note: last(w.user_id),
        })),
      /** The players still waiting, next one first. */
      order: waitingOrder(this.bookings(eventId), walkIns).map(
        (r) => r.user_id,
      ),
    };
  }

  // Only completed work from this event belongs on the roster. A Walk-in
  // receipt never needs the rest of the player's profile or equipment history.
  private eventWalkIns(eventId: string) {
    return this.ctx.storage.sql
      .exec<{
        user_id: string;
        name: string;
        number: string;
        avatar: string | null;
        hollow_id: string;
        created_at: number;
        cycles: number;
        passes_per_blade: number | null;
        completed_at: number | null;
        note: string;
      }>(
        `SELECT e.user_id, COALESCE(NULLIF(p.name,''),m.name,e.user_id) AS name, COALESCE(p.number,'') AS number, m.avatar,
         e.hollow_id, e.created_at, u.cycles, u.cycles / NULLIF(2 * u.uses, 0) AS passes_per_blade,
         w.completed_at, COALESCE(w.confirmation_note,'') AS note
         FROM events e JOIN usage_log u ON u.id = 'event:' || e.session_id || ':' || e.user_id
         LEFT JOIN walkins w ON w.session_id=e.session_id AND w.user_id=e.user_id
         LEFT JOIN members m ON m.id=e.user_id LEFT JOIN profiles f ON f.discord_id=e.user_id LEFT JOIN people p ON p.id=f.person_id
         WHERE e.kind='completed' AND e.session_id=? ORDER BY e.created_at, e.id`,
        eventId,
      )
      .toArray();
  }

  /** The Walk-ins of a session in the order they came: waiting, or settled there. */
  private walkIns(sessionId: string) {
    return this.ctx.storage.sql
      .exec<WalkIn & { avatar: string | null }>(
        `SELECT w.*, f.current_hollow IS NOT w.hollow_id AS hollow_change, m.name AS user_name, m.avatar,
         NULLIF(p.name,'') AS player_name, NULLIF(p.number,'') AS player_number FROM walkins w
         LEFT JOIN members m ON m.id=w.user_id LEFT JOIN profiles f ON f.discord_id=w.user_id LEFT JOIN people p ON p.id=f.person_id
         WHERE w.session_id=? ORDER BY w.added_at, w.user_id`,
        sessionId,
      )
      .toArray();
  }
  /** What sharpeners wrote on the latest settled pair of each player here, from any other session. */
  private lastNotes(sessionId: string): Map<string, string> {
    return new Map(
      this.ctx.storage.sql
        .exec<{ user_id: string; note: string }>(
          `SELECT user_id, confirmation_note AS note FROM (
             SELECT session_id, user_id, completed_at, confirmation_note FROM reservations
             UNION ALL SELECT session_id, user_id, completed_at, confirmation_note FROM walkins)
           WHERE completed_at IS NOT NULL AND session_id<>?1 AND user_id IN
             (SELECT user_id FROM reservations WHERE session_id=?1 UNION SELECT user_id FROM walkins WHERE session_id=?1)
           ORDER BY completed_at`,
          sessionId,
        )
        .toArray()
        .map((row) => [row.user_id, row.note]),
    );
  }
  private sessionOf(id: unknown): SessionConfig {
    const config = this.config(String(id));
    if (!config) throw new InputError("Session not found.");
    return config;
  }
  /** A session that still takes work from sharpeners. */
  private openSession(config: SessionConfig) {
    if (config.cancelled) throw new InputError("This session was cancelled.");
    if (!workOpen(config)) throw new InputError("This session is over.");
  }
  private addWalkIn(
    config: SessionConfig,
    userId: string,
    actorId: string,
    hollow: unknown,
    note: unknown,
  ) {
    this.openSession(config);
    this.profiles.read(userId);
    if (!HOLLOW_CATALOG.some((entry) => entry.id === hollow))
      throw new InputError("Choose a hollow.");
    if (this.bookings(config.id).some((r) => r.user_id === userId))
      throw new InputError("This player has a reservation.");
    const present = this.walkIns(config.id).find((w) => w.user_id === userId);
    if (present && !present.completed_at)
      throw new InputError("This player is already waiting.");
    if (
      present ||
      this.ctx.storage.sql
        .exec(
          "SELECT 1 FROM usage_log WHERE id = ?",
          `event:${config.id}:${userId}`,
        )
        .toArray().length
    )
      throw new InputError("This player is already recorded in this session.");
    this.ctx.storage.sql.exec(
      "INSERT INTO walkins (session_id, user_id, hollow_id, added_by, added_at, confirmation_note) VALUES (?, ?, ?, ?, ?, ?)",
      config.id,
      userId,
      hollow,
      actorId,
      Date.now(),
      this.shiftNote(note) ?? "",
    );
    this.dirty(config.id);
  }
  private removeWalkIn(config: SessionConfig, userId: string) {
    const removed = this.ctx.storage.sql
      .exec(
        "DELETE FROM walkins WHERE session_id = ? AND user_id = ? AND completed_at IS NULL RETURNING user_id",
        config.id,
        userId,
      )
      .toArray();
    if (!removed.length) throw new InputError("This Walk-in is not waiting.");
    this.dirty(config.id);
  }
  /** Settles a Walk-in of a session, whether they waited or were served at once. */
  private settleWalkIn(
    config: SessionConfig,
    userId: string,
    actorId: string,
    work: {
      hollow: string;
      cycles: number;
      pairs: number;
      note?: unknown;
      confirmed: boolean;
    },
  ): number {
    const waiting = this.walkIns(config.id).find((w) => w.user_id === userId);
    if (!workOpen(config)) throw new InputError("Choose an upcoming event.");
    if (this.bookings(config.id).some((r) => r.user_id === userId))
      throw new InputError(
        "This player has a reservation. Reopen the player to confirm it.",
      );
    if (!work.pairs && (!waiting || waiting.completed_at))
      throw new InputError("This Walk-in is not waiting.");
    const note = this.shiftNote(work.note) ?? waiting?.confirmation_note ?? "";
    const prior = work.pairs ? this.profiles.read(userId).current_hollow : null;
    if (work.pairs) {
      this.hollowChange(prior, work.hollow, work.cycles, work.confirmed);
      this.logUsage(
        `event:${config.id}:${userId}`,
        work.hollow,
        1,
        actorId,
        work.cycles,
      );
      this.recordCut(userId, work.hollow);
    }
    const completedAt = Date.now();
    this.ctx.storage.sql.exec(
      `INSERT INTO walkins (session_id, user_id, hollow_id, added_by, added_at, completed_at, actual_hollow_id, actual_pairs, actual_cycles_per_blade, confirmed_by, confirmation_note, outcome, prior_hollow, prior_known)
       VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6, ?7, ?8, ?4, ?9, ?10, ?11, ?7)
       ON CONFLICT(session_id, user_id) DO UPDATE SET prior_note = CASE WHEN completed_at IS NULL THEN confirmation_note ELSE prior_note END,
         completed_at = excluded.completed_at, actual_hollow_id = excluded.actual_hollow_id, actual_pairs = excluded.actual_pairs,
         actual_cycles_per_blade = excluded.actual_cycles_per_blade, confirmed_by = excluded.confirmed_by, confirmation_note = excluded.confirmation_note,
         outcome = excluded.outcome, prior_hollow = excluded.prior_hollow, prior_known = excluded.prior_known`,
      config.id,
      userId,
      waiting?.hollow_id ?? work.hollow,
      actorId,
      completedAt,
      work.pairs ? work.hollow : null,
      work.pairs,
      work.pairs ? work.cycles : 0,
      note,
      work.pairs ? "sharpened" : "not-sharpened",
      prior,
    );
    // Served after all: one outcome per Walk-in and session.
    this.ctx.storage.sql.exec(
      "DELETE FROM events WHERE kind = 'not-sharpened' AND session_id = ? AND user_id = ?",
      config.id,
      userId,
    );
    this.ctx.storage.sql.exec(
      "INSERT INTO events(kind, session_id, user_id, hollow_id, created_at) VALUES (?, ?, ?, ?, ?)",
      work.pairs ? "completed" : "not-sharpened",
      config.id,
      userId,
      work.pairs ? work.hollow : (waiting?.hollow_id ?? ""),
      completedAt,
    );
    this.dirty(config.id);
    return completedAt;
  }

  /** Returns when it was settled; undefined for one without a session, or recorded before that was kept. */
  private recordProfileSharpening(
    actor: Actor,
    id: string,
    payload: Record<string, unknown>,
    cycles: number,
  ): number | undefined {
    const eventId =
      payload.eventId === undefined ? undefined : String(payload.eventId);
    const usageId =
      eventId === undefined
        ? `manual:${actor.id}:${payload.requestId}`
        : `event:${eventId}:${id}`;
    if (eventId === undefined && payload.pairs === 0)
      throw new InputError("This Walk-in is not waiting.");
    if (eventId !== undefined && payload.pairs !== 0) {
      const prior = this.ctx.storage.sql
        .exec<{ hollow_id: string; passes_per_blade: number | null }>(
          "SELECT hollow_id, cycles / NULLIF(2 * uses, 0) AS passes_per_blade FROM usage_log WHERE id=?",
          usageId,
        )
        .toArray()[0];
      if (prior) {
        if (
          prior.hollow_id !== payload.hollow ||
          prior.passes_per_blade !== cycles
        )
          throw new InputError(
            `Already recorded · ${hollowSize(prior.hollow_id)}${prior.passes_per_blade ? ` · ${passesPerBlade(prior.passes_per_blade)}` : ""}.`,
          );
        return (
          this.walkIns(eventId).find((w) => w.user_id === id)?.completed_at ??
          undefined
        );
      }
    }
    const event = eventId === undefined ? undefined : this.config(eventId);
    if (eventId !== undefined && !event)
      throw new InputError("Choose an upcoming event.");
    if (payload.confirmProfileHollows === true)
      this.confirmScanHollows(actor, id, payload);
    const hollow = String(payload.hollow);
    if (event)
      return this.settleWalkIn(event, id, actor.id, {
        hollow,
        cycles,
        pairs: payload.pairs === 0 ? 0 : 1,
        note: payload.note,
        confirmed: payload.hollowChangeConfirmed === true,
      });
    this.hollowChange(
      this.profiles.read(id).current_hollow,
      hollow,
      cycles,
      payload.hollowChangeConfirmed === true,
    );
    this.logUsage(usageId, hollow, 1, actor.id, cycles);
    this.recordCut(id, hollow);
    this.ctx.storage.sql.exec(
      "INSERT INTO events(kind, session_id, user_id, hollow_id, created_at) VALUES ('completed', ?, ?, ?, ?)",
      usageId,
      id,
      hollow,
      Date.now(),
    );
    return undefined;
  }

  private reopenForCorrection(
    config: SessionConfig,
    booking: Reservation,
    correct: boolean,
    pairs: number,
  ) {
    if (!booking.completed_at) return;
    if (!correct || (booking.outcome === "sharpened") === pairs > 0)
      throw new InputError("This reservation is already recorded.");
    this.reopen(
      config,
      booking,
      booking.confirmation_note ?? "",
      // Skates that were not sharpened used no ring yet.
      booking.first_completed_at ??
        (booking.outcome === "sharpened" ? booking.completed_at : null),
    );
  }
  /** Puts a settled pair back to waiting at the time it was settled; the player's outcome DM goes with it. */
  private undoSettled(sessionId: string, userId: string, completedAt: number) {
    const config = this.sessionOf(sessionId);
    const booking =
      this.bookings(sessionId).find((r) => r.user_id === userId) ??
      this.walkIns(sessionId).find((w) => w.user_id === userId);
    if (!booking) throw new InputError("This pair is no longer on the list.");
    // A pair waits only while the session takes work.
    this.openSession(config);
    if (!booking.completed_at)
      throw new InputError("This pair is already waiting.");
    if (booking.completed_at !== completedAt)
      throw new InputError("This pair changed. Reopen it.");
    if (Date.now() - completedAt > UNDO_MS)
      throw new InputError(
        `This was recorded more than ${UNDO_MS / 60_000} minutes ago. Undo is closed.`,
      );
    // A Walk-in has no player's message.
    if (!("slot" in booking)) {
      this.reopen(config, booking, booking.prior_note);
      return;
    }
    this.reopen(config, booking, "");
    withdrawSettledNotices(
      this.ctx.storage,
      sessionId,
      userId,
      richMessage(
        "Your skates are not done yet",
        [
          `${this.escape(config.description)} · Starts <t:${config.startsAt}:f>`,
          "They are waiting to be sharpened.",
        ],
        this.sessionLink(config),
      ),
    );
  }
  private reopen(
    config: SessionConfig,
    booking: Reservation | WalkIn,
    note: string,
    firstCompletedAt: number | null = null,
  ) {
    const userId = booking.user_id;
    const reserved = "slot" in booking;
    if (booking.outcome === "sharpened") {
      this.reverseUsage(
        `${reserved ? "booking" : "event"}:${config.id}:${userId}`,
      );
      if (booking.prior_known && booking.actual_hollow_id)
        this.takeBackCut(
          config.id,
          userId,
          booking.actual_hollow_id,
          booking.prior_hollow ?? null,
        );
    }
    this.ctx.storage.sql.exec(
      "DELETE FROM events WHERE kind IN ('completed', 'not-sharpened') AND session_id = ? AND user_id = ?",
      config.id,
      userId,
    );
    this.ctx.storage.sql.exec(
      `UPDATE ${reserved ? "reservations" : "walkins"} SET completed_at = NULL, actual_hollow_id = NULL, actual_pairs = NULL, actual_cycles_per_blade = NULL, confirmed_by = NULL, confirmation_note = ?, outcome = NULL, prior_hollow = NULL, prior_known = 0 WHERE session_id = ? AND user_id = ?`,
      note,
      config.id,
      userId,
    );
    if (reserved)
      this.ctx.storage.sql.exec(
        "UPDATE reservations SET first_completed_at = ? WHERE session_id = ? AND user_id = ?",
        firstCompletedAt,
        config.id,
        userId,
      );
    this.dirty(config.id);
  }
  /** Only a player's latest cut says what is on the skates. An older one hands what it replaced to the cut after it. */
  private takeBackCut(
    sessionId: string,
    userId: string,
    hollow: string,
    prior: string | null,
  ) {
    const next = this.ctx.storage.sql
      .exec<{ session_id: string | null }>(
        "SELECT session_id FROM events WHERE kind = 'completed' AND user_id = ? AND id > (SELECT MAX(id) FROM events WHERE kind = 'completed' AND session_id = ? AND user_id = ?) ORDER BY id LIMIT 1",
        userId,
        sessionId,
        userId,
      )
      .toArray()[0];
    if (!next) {
      for (const session of this.profiles.restoreCut(userId, hollow, prior))
        this.dirty(session.session_id);
      return;
    }
    for (const table of ["reservations", "walkins"])
      this.ctx.storage.sql.exec(
        `UPDATE ${table} SET prior_hollow = ? WHERE session_id = ? AND user_id = ? AND prior_known = 1 AND prior_hollow = ?`,
        prior,
        next.session_id,
        userId,
        hollow,
      );
  }
  /** Older receipts have no pool id. Only a server that moved needs to check the pool's own delivery record. */
  private async identifyUsagePool(sessionId: string, userId: string) {
    if (!this.ctx.storage.kv.get<number>("equipment-epoch")) return;
    const id = `booking:${sessionId}:${userId}`;
    const receipt = this.ctx.storage.sql
      .exec<{ created_at: number }>(
        "SELECT created_at FROM usage_log WHERE id = ? AND pool_id IS NULL",
        id,
      )
      .toArray()[0];
    if (!receipt) return;
    const poolId = this.equipmentId();
    if (
      await this.env.EQUIPMENT_POOLS.getByName(poolId).hasBookingUsage(
        this.serverId(),
        id,
        receipt.created_at,
      )
    )
      this.ctx.storage.sql.exec(
        "UPDATE usage_log SET pool_id = ? WHERE id = ? AND created_at = ? AND pool_id IS NULL",
        poolId,
        id,
        receipt.created_at,
      );
  }

  /** The ring of a hollow that was in place at a time. */
  private ringGenerationAt(ring: HollowStock, at: number) {
    return (
      this.ctx.storage.sql
        .exec<{ generation: number }>(
          "SELECT generation FROM ring_history WHERE hollow_id = ? AND replaced_at >= ? ORDER BY generation LIMIT 1",
          ring.id,
          at,
        )
        .toArray()[0]?.generation ?? ring.generation
    );
  }
  /** A reading by hand already counts the cycles before it. */
  private ringReadSince(hollow: string, generation: number, at: number) {
    return (
      this.ctx.storage.sql
        .exec(
          "SELECT 1 FROM ring_adjustments WHERE hollow_id = ? AND generation = ? AND created_at >= ? LIMIT 1",
          hollow,
          generation,
          at,
        )
        .toArray().length > 0
    );
  }
  // A correction takes the recorded ring use back out of the shared pool.
  private reverseUsage(id: string): void {
    const usage = this.ctx.storage.sql
      .exec<{
        hollow_id: string;
        uses: number;
        cycles: number;
        generation: number;
        pool_id: string | null;
        created_at: number;
      }>(
        "SELECT hollow_id, uses, cycles, generation, pool_id, created_at FROM usage_log WHERE id = ?",
        id,
      )
      .toArray()[0];
    if (!usage) return;
    if (usage.pool_id !== null && usage.pool_id !== this.equipmentId())
      throw new InputError(
        "This sharpening was recorded with different equipment.",
      );
    if (
      usage.pool_id === null &&
      this.ctx.storage.kv.get<number>("equipment-epoch")
    )
      throw new InputError(
        "The original equipment for this sharpening could not be verified.",
      );
    this.ctx.storage.sql.exec("DELETE FROM usage_log WHERE id = ?", id);
    this.changeEquipment(
      "unusage",
      {
        hollow: usage.hollow_id,
        uses: usage.uses,
        cycles: this.ringReadSince(
          usage.hollow_id,
          usage.generation,
          usage.created_at,
        )
          ? 0
          : usage.cycles,
        generation: usage.generation,
        at: usage.created_at,
      },
      `unusage:${id}:${crypto.randomUUID()}`,
    );
    this.dirtyPanels();
  }

  private recordCut(id: string, hollow: string) {
    for (const session of this.profiles.recordCut(id, hollow))
      this.dirty(session.session_id);
  }

  private confirmScanHollows(
    actor: Actor,
    id: string,
    payload: Record<string, unknown>,
  ) {
    this.operator(actor);
    for (const session of this.profiles.confirmHollows(id, payload))
      this.dirty(session.session_id);
  }
  /** Setup's `members` step follows the job: a first page done ends it, a failure while it waits fails it. */
  private memberSyncAnswered(next: InitState) {
    const step = readInit(this.ctx.storage, "members");
    if (!step || step.status === "done") return;
    if (next.status === "failed" && step.status !== "queued") return;
    writeInit(this.ctx.storage, "members", next);
  }
  private async syncMemberPage() {
    const job = this.ctx.storage.kv.get<{
      after: string;
      count: number;
      next: number;
      completedAt: number | null;
      error: string | null;
      full?: boolean;
    }>("member-sync");
    if (!job || job.next > Date.now()) return;
    try {
      const members = await discordRequest<GuildMember[]>(
        "GET",
        `/guilds/${this.serverId()}/members?limit=1000&after=${job.after}`,
        undefined,
        this.env.DISCORD_BOT_TOKEN,
      );
      if (!Array.isArray(members)) throw new Error("Invalid member list");
      this.ctx.storage.transactionSync(() => {
        // Only a pass that began at the start with an empty seen list may forget anyone; one already under way
        // when this shipped has a partial list.
        const full = job.full ?? job.after === "0";
        if (job.full === undefined && full) this.profiles.beginMemberPass();
        const count = job.count + this.profiles.importMembers(members);
        this.memberSyncAnswered({ status: "done", at: Date.now() });
        const last = members.at(-1)?.user.id;
        if (
          members.length === 1000 &&
          last &&
          isSnowflake(last) &&
          BigInt(last) > BigInt(job.after)
        )
          this.ctx.storage.kv.put("member-sync", {
            ...job,
            full,
            after: last,
            count,
            next: Date.now() + 1000,
            error: null,
          });
        else {
          // The bot hears no leave event: whoever a whole pass did not list has left, and their number goes.
          if (
            full &&
            this.ctx.storage.kv.get("module-broken:stick-puck") === undefined
          )
            forgetDepartedGoing(this.ctx.storage.sql);
          const gone = this.profiles.finishMemberPass(full);
          if (
            gone.length &&
            this.ctx.storage.sql
              .exec(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'person_phones'",
              )
              .toArray().length
          )
            for (const personId of gone)
              forgetPhone(this.ctx.storage.sql, personId);
          logMembers(this.ctx.storage, false);
          this.ctx.storage.kv.put("member-sync", {
            after: "0",
            count: 0,
            imported: count,
            next: Date.now() + 6 * 60 * 60 * 1000,
            completedAt: Date.now(),
            error: null,
          });
        }
      });
    } catch (error) {
      logMembers(this.ctx.storage, true);
      this.memberSyncAnswered({
        status: "failed",
        at: Date.now(),
        error:
          error instanceof DiscordError && error.status === 403
            ? "Enable Server Members Intent for the Discord application."
            : "Discord member sync failed. Try the sync again.",
      });
      this.ctx.storage.kv.put("member-sync", {
        ...job,
        next:
          Date.now() +
          Math.max(
            30 * 60 * 1000,
            error instanceof DiscordError ? error.retryAfterMs : 0,
          ),
        error:
          error instanceof DiscordError && error.status === 403
            ? "Enable Server Members Intent for the Discord application."
            : "Discord member sync failed. Try the sync again.",
      });
    }
  }

  async timeZone() {
    return this.settings().timeZone;
  }
  private sharpeningOn(): boolean {
    return sharpeningOn({ storage: this.ctx.storage });
  }
  /**
   * A server control of a module that is off (settings design 2.5): typing gets no
   * choices; anything else gets the module's off message with a settings link for
   * someone who may switch modules and My profile for anyone. Undefined when the action answers.
   */
  private moduleRefusal(i: Interaction, actor: Actor): object | undefined {
    const off = refusingModule(
      modulesOf(this.ctx.storage),
      interactionAction(i),
    );
    if (!off) return undefined;
    if (i.type === 4) return { type: 8, data: { choices: [] } };
    const admin = canSwitchModules(computeAccess(actor, this.settings()));
    const reply = refused(says("module_off", { what: MODULE_OFF[off] }), [
      {
        type: 1,
        components: [
          ...(admin ? [settingsLink()] : []),
          {
            type: 2 as const,
            style: 2 as const,
            label: "My profile",
            custom_id: "profile:view",
          },
        ],
      },
    ]);
    // A select inside a private picker turns that picker into the refusal, not a second private message.
    return privateMessage(reply, i.data?.values ? i : undefined);
  }
  /** Refuses a Sharpening read while the module is off. */
  private sharpeningRefusal() {
    if (!this.sharpeningOn()) throw new InputError(MODULE_OFF.sharpening);
  }
  /** Refuses a web write whose module is off (settings design 2.5). Call it inside the write's transaction. */
  private writeRefusal(action: unknown) {
    this.pauseRefusal();
    const off = refusingModule(
      modulesOf(this.ctx.storage),
      String(action),
      "writes",
    );
    if (off)
      throw new InputError(
        off === "team" ? (this.teamOff() ?? `${TEAMS_OFF}.`) : MODULE_OFF[off],
      );
  }
  /** This server's id: stored, else the name of its own Workshop; never the environment. */
  private serverIdOrNull(): string | null {
    const stored = this.ctx.storage.kv.get<string>("guild-id");
    if (stored) return stored;
    const name = this.ctx.id.name;
    return name && isSnowflake(name) ? name : null;
  }
  private serverId(): string {
    const id = this.serverIdOrNull();
    if (!id) throw new InputError("Choose a Discord server.");
    return id;
  }
  private settings(): Settings {
    const settings = {
      ...DEFAULT_SETTINGS,
      ...(this.ctx.storage.kv.get<Settings>("settings") ?? DEFAULT_SETTINGS),
    };
    // The one place settings are loaded: an older Worker's team `state` is dropped here, never read.
    const { state: _legacyState, ...team } =
      settings.team as typeof settings.team & Record<string, unknown>;
    settings.team = { ...DEFAULT_TEAM_SETTINGS, ...team };
    settings.sharpening = {
      ...DEFAULT_SETTINGS.sharpening,
      ...settings.sharpening,
    };
    // Older guilds stored @everyone (the guild id), which no member holds: read it as unset.
    const everyone = this.serverIdOrNull() ?? "";
    for (const key of [
      "organizerRoleId",
      "operatorRoleId",
      "priorityRoleId",
      "bookingRoleId",
    ] as const)
      if (everyone && settings[key] === everyone) settings[key] = "";
    return settings;
  }
  private stock(): HollowStock[] {
    return this.ctx.storage.sql
      .exec<HollowStock>("SELECT * FROM hollows")
      .toArray();
  }
  private ringDetails(stock: HollowStock[], ring: HollowStock) {
    const { cyclesPerBlade, lowRingPercent } = this.settings();
    return ringMessage(
      stock,
      ring,
      cyclesPerBlade,
      lowRingPercent,
      this.equipmentEpoch(),
    );
  }
  private saveSettings(settings: Settings): void {
    const previous = this.settings();
    this.ctx.storage.kv.put("settings", settings);
    // A save reads the channels Discord refused again at once.
    clearRefused(this.ctx.storage);
    if (previous.bookingRoleId !== settings.bookingRoleId) {
      this.ctx.storage.sql.exec(
        "UPDATE sessions SET config=json_set(config,'$.bookingRoleId',?) WHERE json_extract(config,'$.startsAt')>?",
        settings.bookingRoleId || null,
        Math.floor(Date.now() / 1000),
      );
      this.ctx.storage.sql.exec(
        "UPDATE session_series SET template=json_set(template,'$.base.bookingRoleId',?)",
        settings.bookingRoleId || null,
      );
      this.dirtyPanels();
    }
  }
  private equipmentEpoch(): number {
    return this.ctx.storage.kv.get<number>("equipment-epoch") ?? 0;
  }
  private equipmentId(): string {
    return (
      this.ctx.storage.kv.get<string>("equipment-pool") ??
      `private:${this.serverId()}`
    );
  }
  private installEquipment(
    poolId: string,
    snapshot: EquipmentSnapshot,
    reconcile = false,
  ): void {
    // The local rings already include every queued change. An intermediate snapshot would undo them.
    if (
      poolId !== this.equipmentId() ||
      nextEquipmentAttempt(this.ctx.storage.sql, poolId) !== undefined
    )
      return;
    const cache = this.ctx.storage.kv.get<{ id: string; revision: number }>(
      "equipment-cache",
    );
    if (cache?.id === poolId && cache.revision > snapshot.revision) return;
    this.ctx.storage.kv.put("equipment-members", snapshot.members);
    if (
      !reconcile &&
      cache?.id === poolId &&
      cache.revision === snapshot.revision
    )
      return;
    this.ctx.storage.transactionSync(() => {
      for (const ring of snapshot.rings)
        this.ctx.storage.sql.exec(
          "UPDATE hollows SET enabled=?, uses=?, ring_uses=?, cycles_used=?, cycle_capacity=?, generation=?, installed_at=? WHERE id=?",
          ring.enabled,
          ring.uses,
          ring.ring_uses,
          ring.cycles_used,
          ring.cycle_capacity,
          ring.generation,
          ring.installed_at,
          ring.id,
        );
      this.ctx.storage.sql.exec("DELETE FROM ring_history");
      for (const ring of snapshot.history)
        this.ctx.storage.sql.exec(
          "INSERT INTO ring_history VALUES (?,?,?,?,?,?,?,?)",
          ring.hollow_id,
          ring.generation,
          ring.ring_uses,
          ring.cycles_used,
          ring.cycle_capacity,
          ring.installed_at,
          ring.replaced_at,
          ring.actor_id,
        );
      this.ctx.storage.kv.put("equipment-cache", {
        id: poolId,
        revision: snapshot.revision,
      });
      this.ctx.storage.kv.put("equipment-members", snapshot.members);
      this.dirtyPanels();
    });
  }
  /** Queue a ring change with its originating reply while this synchronous mutation runs. */
  private withEquipmentReply<T>(id: string, write: () => T): T {
    const previous = this.equipmentReplyId;
    this.equipmentReplyId = id;
    try {
      return write();
    } finally {
      this.equipmentReplyId = previous;
    }
  }
  private changeEquipment(
    kind: EquipmentOperation["kind"],
    payload: Record<string, unknown>,
    id?: string,
  ) {
    queueEquipmentChange(
      this.ctx.storage.sql,
      this.equipmentId(),
      kind,
      payload,
      id,
      this.equipmentReplyId,
    );
  }
  private async flushEquipment(): Promise<boolean> {
    const guildId = this.ctx.storage.kv.get<string>("guild-id");
    if (!guildId) return true;
    const poolId = this.equipmentId();
    return drainEquipment(
      this.ctx.storage,
      this.env.EQUIPMENT_POOLS,
      guildId,
      poolId,
      (snapshot, replyId, error) => {
        this.installEquipment(poolId, snapshot, true);
        if (error && replyId) {
          this.ctx.storage.sql.exec(
            "UPDATE replies SET response=? WHERE id=?",
            JSON.stringify(refused(error, errorControls("hollows:"))),
            replyId,
          );
          this.ctx.storage.sql.exec(
            "UPDATE mutations SET result=? WHERE id=?",
            JSON.stringify({ saved: false, error }),
            replyId,
          );
        }
      },
    );
  }
  private async requireEquipmentDelivery() {
    if (!(await this.flushEquipment())) {
      await this.schedule();
      throw new EquipmentPending();
    }
  }
  private async syncEquipment(
    guildId = this.serverIdOrNull() ?? "",
  ): Promise<void> {
    // A read on a paused server shows what is stored and changes nothing.
    if (halted(this.ctx.storage.kv)) return;
    if (!isSnowflake(guildId)) {
      guildId =
        this.ctx.storage.sql
          .exec<{ guild_id: string }>(
            "SELECT json_extract(config,'$.guildId') AS guild_id FROM sessions LIMIT 1",
          )
          .toArray()[0]?.guild_id ?? "";
      if (!isSnowflake(guildId)) {
        const channelId = this.ctx.storage.sql
          .exec<{ channel_id: string }>("SELECT channel_id FROM posts LIMIT 1")
          .toArray()[0]?.channel_id;
        if (channelId)
          guildId =
            (
              await discordRequest<{ guild_id: string }>(
                "GET",
                `/channels/${channelId}`,
                undefined,
                this.env.DISCORD_BOT_TOKEN,
              )
            )?.guild_id ?? "";
      }
    }
    if (!isSnowflake(guildId)) throw new InputError("Choose a server.");
    this.ctx.storage.kv.put("guild-id", guildId);
    await this.resumeEquipmentLink();
    const poolId = this.equipmentId();
    const pool = this.env.EQUIPMENT_POOLS.getByName(poolId);
    const initial = await pool.open(
      guildId,
      this.ctx.storage.kv.get("equipment-opened") === poolId
        ? undefined
        : {
            rings: this.stock(),
            history: this.ctx.storage.sql
              .exec<RingHistory>("SELECT * FROM ring_history")
              .toArray(),
          },
    );
    if (poolId !== this.equipmentId()) return this.syncEquipment(guildId);
    if (initial.removed) {
      await this.leaveRemovedPool(guildId, poolId);
      return this.syncEquipment(guildId);
    }
    this.ctx.storage.kv.put("equipment-opened", poolId);
    if (!this.ctx.storage.kv.get("private-equipment-pool"))
      this.ctx.storage.kv.put("private-equipment-pool", poolId);
    await this.requireEquipmentDelivery();
    this.installEquipment(poolId, initial);
  }
  /** A pool of this server's own: the one it had, or an empty one when that is taken. */
  private async ownPool(guildId: string, fresh: string, exclusive: boolean) {
    const own =
      this.ctx.storage.kv.get<string>("private-equipment-pool") ??
      `private:${guildId}`;
    if (
      await this.env.EQUIPMENT_POOLS.getByName(own).claimOwn(guildId, exclusive)
    )
      return own;
    const to = `equipment:${guildId}:${fresh}`;
    await this.env.EQUIPMENT_POOLS.getByName(to).open(
      guildId,
      freshEquipment(false),
    );
    await this.env.EQUIPMENT_POOLS.getByName(to).claimOwn(guildId, exclusive);
    return to;
  }
  /** The pool's owner disconnected this server. */
  private async leaveRemovedPool(guildId: string, from: string) {
    const to = await this.ownPool(guildId, crypto.randomUUID(), false);
    // Another request may have started a move while the pool answered.
    if (
      from === this.equipmentId() &&
      !this.ctx.storage.kv.get("equipment-link")
    )
      this.ctx.storage.kv.put("equipment-link", {
        from,
        to,
        guildId,
        sourceGuildId: guildId,
        own: true,
        phase: "attach",
      });
    await this.resumeEquipmentLink();
  }
  private async resumeEquipmentLink(): Promise<void> {
    const link = this.ctx.storage.kv.get<{
      from: string;
      to: string;
      sourceGuildId: string;
      guildId: string;
      own: boolean;
      exclusive?: boolean;
      phase: string;
      requestKey?: string;
    }>("equipment-link");
    if (!link) return;
    if (link.phase === "attach") {
      // A move persisted by an older Workshop may still have work in the departing pool.
      await this.requireEquipmentDelivery();
      const departing = this.env.EQUIPMENT_POOLS.getByName(link.from);
      if (link.from !== link.to) await departing.leaving(link.guildId);
      const joined = await this.env.EQUIPMENT_POOLS.getByName(link.to).attach(
        link.sourceGuildId,
        link.guildId,
      );
      if (joined !== true) {
        if (link.from !== link.to) await departing.stay(link.guildId);
        this.ctx.storage.kv.delete("equipment-link");
        throw new InputError(
          joined === "member"
            ? "Choose the server that owns that equipment."
            : "The source server changed equipment pools. Choose it again.",
        );
      }
      this.ctx.storage.transactionSync(() => {
        // On the first move, every older receipt still belongs to the original equipment.
        if (!this.ctx.storage.kv.get<number>("equipment-epoch"))
          this.ctx.storage.sql.exec(
            "UPDATE usage_log SET pool_id = ? WHERE pool_id IS NULL",
            link.from,
          );
        this.ctx.storage.kv.put("equipment-pool", link.to);
        if (link.exclusive)
          this.ctx.storage.kv.put("equipment-exclusive", true);
        if (link.own)
          this.ctx.storage.kv.put("private-equipment-pool", link.to);
        this.ctx.storage.kv.put(
          "equipment-epoch",
          (this.ctx.storage.kv.get<number>("equipment-epoch") ?? 0) + 1,
        );
        this.ctx.storage.kv.put("equipment-link", { ...link, phase: "detach" });
      });
    }
    if (link.from !== link.to)
      await this.env.EQUIPMENT_POOLS.getByName(link.from).detach(link.guildId);
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.kv.delete("equipment-link");
      if (link.requestKey)
        this.ctx.storage.sql.exec(
          "INSERT OR IGNORE INTO mutations VALUES (?,?)",
          link.requestKey,
          JSON.stringify({ saved: true }),
        );
    });
  }
  private equipmentPolicy() {
    const members =
      this.ctx.storage.kv.get<string[]>("equipment-members") ?? [];
    const own = this.ctx.storage.kv.get<string>("private-equipment-pool");
    return {
      exclusive:
        this.ctx.storage.kv.get<boolean>("equipment-exclusive") === true,
      shared: members.length > 1 || Boolean(own && own !== this.equipmentId()),
    };
  }
  async equipmentDescriptor(
    actor: Actor,
    guildId: string,
    includeRings = false,
  ) {
    this.operator(actor);
    await this.syncEquipment(guildId);
    return {
      ...this.equipmentPolicy(),
      id: this.equipmentId(),
      guildId,
      cyclesPerBlade: this.settings().cyclesPerBlade,
      // Only the current ring measurements belong on a work form. The
      // booking catalog remains independent of the stock in this pool.
      ...(includeRings && {
        rings: this.stock().map((ring) => ({
          id: ring.id,
          generation: ring.generation,
          enabled: Boolean(ring.enabled),
          remaining: Math.max(0, ring.cycle_capacity - ring.cycles_used),
        })),
      }),
      members: this.ctx.storage.kv.get<string[]>("equipment-members") ?? [
        guildId,
      ],
      epoch: this.ctx.storage.kv.get<number>("equipment-epoch") ?? 0,
    };
  }
  async connectEquipment(
    actor: Actor,
    guildId: string,
    source?: { id: string; guildId: string },
    requestId: string = crypto.randomUUID(),
    confirmLeavePool?: string,
  ) {
    this.pauseRefusal();
    if (!isAdmin(actor, this.settings()))
      throw new InputError("Only server managers can connect equipment pools.");
    const result = await this.ctx.blockConcurrencyWhile(async () => {
      try {
        await this.syncEquipment(guildId);
        // Checked after the sync's await, with nothing else running until the write.
        if (!this.sharpeningOn()) throw new InputError(SHARPENING_OFF);
        const requestKey = `equipment:${actor.id}:${requestId}`;
        if (
          this.ctx.storage.sql
            .exec("SELECT id FROM mutations WHERE id=?", requestKey)
            .toArray().length
        )
          return { saved: true };
        const from = this.equipmentId();
        const policy = this.equipmentPolicy();
        if (source && policy.exclusive)
          throw new InputError(
            "This server permanently uses its own equipment.",
          );
        const leaving = !source && policy.shared;
        if (leaving && confirmLeavePool !== from)
          throw new InputError(
            "Confirm permanently leaving the shared equipment pool.",
          );
        const to =
          source?.id ?? (await this.ownPool(guildId, requestId, leaving));
        if (from !== to) {
          this.ctx.storage.kv.put("equipment-link", {
            from,
            to,
            guildId,
            sourceGuildId: source?.guildId ?? guildId,
            own: !source,
            exclusive: leaving,
            phase: "attach",
            requestKey,
          });
          await this.resumeEquipmentLink();
          await this.syncEquipment(guildId);
        }
        this.ctx.storage.sql.exec(
          "INSERT OR IGNORE INTO mutations VALUES (?,?)",
          requestKey,
          JSON.stringify({ saved: true }),
        );
        await this.schedule();
        return { saved: true };
      } catch (error) {
        if (error instanceof InputError) return { error: error.message };
        throw error;
      }
    });
    if (result.error) throw new InputError(result.error);
    return { saved: true };
  }
  /** The other servers using equipment this one owns, with their names, for its administrators. */
  private async equipmentServers(actor: Actor, guildId?: string) {
    if (!guildId || !isAdmin(actor, this.settings())) return [];
    const ids = await this.env.EQUIPMENT_POOLS.getByName(
      this.equipmentId(),
    ).servers(guildId);
    return Promise.all(
      ids.map(async (id) => ({
        id,
        name:
          (await this.env.WORKSHOPS.getByName(id).serverBrand())?.name ?? id,
      })),
    );
  }
  async detachEquipmentServer(actor: Actor, guildId: string, target: unknown) {
    this.pauseRefusal();
    if (!isAdmin(actor, this.settings()))
      throw new InputError("Only server managers can connect equipment pools.");
    if (typeof target !== "string" || !isSnowflake(target))
      throw new InputError("Choose a connected server.");
    await this.syncEquipment(guildId);
    await this.env.EQUIPMENT_POOLS.getByName(this.equipmentId()).remove(
      guildId,
      target,
    );
    return { saved: true };
  }
  async refreshEquipment(): Promise<void> {
    // The pool's notice waits for the resume: a paused server changes nothing.
    if (halted(this.ctx.storage.kv)) return;
    await this.syncEquipment();
    this.dirtyPanels();
    await this.schedule();
  }
  /** A league response from `LeagueFeed` for one of this server's jobs; false when a module's hook threw, so the feed retries. */
  async leagueResponse(
    jobId: string,
    response: FeedResponse,
  ): Promise<boolean> {
    const enabled = this.enabledModules();
    let applied = true;
    for (const module of this.modules) {
      if (!module.league || !enabled.has(module.id)) continue;
      try {
        this.ctx.storage.transactionSync(() =>
          module.league?.(this.leagueCore(), jobId, response),
        );
      } catch (error) {
        applied = false;
        console.error(
          JSON.stringify({
            event: "module_league_failed",
            module: module.id,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }
    await this.schedule();
    return applied;
  }
  private config(id: string): SessionConfig | undefined {
    const row = this.ctx.storage.sql
      .exec<{ config: string }>("SELECT config FROM sessions WHERE id = ?", id)
      .toArray()[0];
    return row ? JSON.parse(row.config) : undefined;
  }
  private bookings(id: string): Reservation[] {
    return this.ctx.storage.sql
      .exec<Reservation>(
        "SELECT *, (SELECT name FROM members WHERE members.id = reservations.user_id) AS user_name, (SELECT NULLIF(p.name,'') FROM profiles f JOIN people p ON p.id=f.person_id WHERE f.discord_id=reservations.user_id) AS player_name, (SELECT NULLIF(p.number,'') FROM profiles f JOIN people p ON p.id=f.person_id WHERE f.discord_id=reservations.user_id) AS player_number FROM reservations WHERE session_id = ? ORDER BY hollow_change, CASE WHEN hollow_change THEN (SELECT MAX(events.id) FROM events WHERE events.session_id=reservations.session_id AND events.user_id=reservations.user_id AND events.kind='reserved') ELSE slot END",
        id,
      )
      .toArray();
  }
  private save(config: SessionConfig): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO sessions (id, config) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET config = excluded.config",
      config.id,
      JSON.stringify(config),
    );
  }
  private dirty(id: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE posts SET revision = revision + 1 WHERE id = ?",
      id,
    );
  }
  private dirtyPanels(): void {
    this.fulfilRequests();
    this.ctx.storage.sql.exec(
      "UPDATE posts SET revision = revision + 1 WHERE kind = 'panel' OR (kind = 'session' AND json_extract((SELECT config FROM sessions WHERE sessions.id = posts.id), '$.startsAt') > ?)",
      Math.floor(Date.now() / 1000),
    );
  }
  private notify(
    id: string,
    userId: string,
    message: Message,
    ring: NoticeRing,
    when: { at?: number; startsAt: number | null },
  ): void {
    enqueueNotice(this.ctx.storage, { id, userId, message, ring, ...when });
  }
  private noticeLink(
    label: string,
    url: string,
    emoji?: EmojiName,
  ): MessageRows {
    const link = { type: 2 as const, style: 5 as const, label, url };
    return [
      {
        type: 1,
        components: [emoji ? { ...link, emoji: componentEmoji(emoji) } : link],
      },
    ];
  }
  // A request is fulfilled once its hollow can be booked; the requester hears about it once.
  // The request stays until its notice is sent or given up (`noticeDone`), so a notice dropped
  // because the hollow went out of stock again leaves the request waiting.
  private fulfilRequests(): void {
    // While Sharpening is off, requests stay queued.
    if (!this.sharpeningOn()) return;
    const open = new Set(
      this.stock()
        .filter(bookable)
        .map((h) => h.id),
    );
    const guildId = this.serverIdOrNull() ?? "";
    for (const request of this.ctx.storage.sql
      .exec<{ user_id: string; hollow_id: string; created_at: number }>(
        "SELECT user_id, hollow_id, created_at FROM requests",
      )
      .toArray()
      .filter((r) => open.has(r.hollow_id))) {
      const now = Math.floor(Date.now() / 1000);
      const next = this.ctx.storage.sql
        .exec<{ config: string; message_id: string }>(
          "SELECT config, message_id FROM sessions JOIN posts ON sessions.id = posts.id WHERE posts.active = 1 AND posts.message_id IS NOT NULL AND json_extract(config, '$.startsAt') > ? AND COALESCE(json_extract(config, '$.cancelled'), 0) = 0 ORDER BY json_extract(config, '$.startsAt')",
          now,
        )
        .toArray()
        .find((row) => {
          const candidate: SessionConfig = JSON.parse(row.config);
          return (
            !candidate.bookingRoleId &&
            phase(candidate, now) === "open" &&
            this.bookings(candidate.id).length < candidate.capacity
          );
        });
      const session: SessionConfig | undefined = next
        ? JSON.parse(next.config)
        : undefined;
      this.notify(
        `request:${request.hollow_id}:${request.user_id}:${request.created_at}`,
        request.user_id,
        richMessage(
          "Hollow available",
          [`${hollowWords(request.hollow_id)} · you asked for it`],
          this.noticeLink(
            session ? "Open session" : "Open server",
            session
              ? `https://discord.com/channels/${session.guildId}/${session.channelId}/${next?.message_id}`
              : `https://discord.com/channels/${guildId}`,
            session ? "calendar" : undefined,
          ),
          [
            {
              url: hollowImage(request.hollow_id),
              description: hollowLabel(request.hollow_id),
            },
          ],
        ),
        "dm.hollow",
        { startsAt: null },
      );
    }
  }
  private clubClock(startsAt?: number | null): Clock {
    const { timeZone, team } = this.settings();
    return {
      timeZone,
      quietStart: team?.quietStart ?? DEFAULT_TEAM_SETTINGS.quietStart,
      quietEnd: team?.quietEnd ?? DEFAULT_TEAM_SETTINGS.quietEnd,
      startsAt,
    };
  }
  /** At most 10 notices per enabled module, sharpening's first; a hold stops all. A module that is off keeps its notices. */
  private async deliverNotices(): Promise<void> {
    const sql = this.ctx.storage.sql;
    const enabled = this.enabledModules();
    // Offer DMs are held while offers are off and re-checked against their cutoff when they come back.
    const held = offersOn(this.ctx.storage) ? 0 : 1;
    const due = (module: string) =>
      sql
        .exec<{
          id: string;
          user_id: string;
          message: string;
          attempts: number;
          ring: NoticeRing;
          starts_at: number | null;
        }>(
          "SELECT * FROM notices WHERE module = ? AND next_attempt <= ? AND NOT (? AND id LIKE 'offer:%') ORDER BY next_attempt LIMIT 10",
          module,
          Date.now(),
          held,
        )
        .toArray();
    const batch = this.modules
      .filter((module) => enabled.has(module.id))
      .flatMap((module) =>
        due(module.id).map((notice) => ({
          ...notice,
          module,
          team: module.id === "team",
        })),
      );
    for (const notice of batch) {
      if (this.discordHold() > Date.now()) return;
      const drop = () =>
        sql.exec("DELETE FROM notices WHERE id = ?", notice.id);
      const offer = notice.team && notice.id.startsWith("offer:");
      // An offer carried by an earlier notice of this pass is gone.
      if (
        offer &&
        !sql.exec("SELECT 1 FROM notices WHERE id = ?", notice.id).toArray()
          .length
      )
        continue;
      if (offer) {
        // Due together with the game-day DM of the same game: the offer rides in that DM.
        if (ridesGameDay(this.ctx.storage, notice.id)) continue;
        const ready = offerNoticeReady(this.ctx.storage, notice.id);
        if (ready === "wait") continue;
        if (ready === "drop") {
          drop();
          continue;
        }
      }
      // An offer DM that cannot be delivered ends, so the sweep can pass its slot on.
      const done = () =>
        notice.module.noticeDone?.({ storage: this.ctx.storage }, notice.id);
      const undeliverable = () => {
        drop();
        done();
        if (offer) offerUndelivered(this.ctx.storage, notice.id);
      };
      let cached = false;
      try {
        // A queued DM is re-checked by its module from stored state first; a throw retries it with its backoff.
        if (!offer) {
          if (
            notice.module.noticeReady?.(
              { storage: this.ctx.storage },
              notice.id,
            ) === "drop"
          ) {
            drop();
            continue;
          }
          // The check may have rebuilt the message from the stored game.
          notice.message =
            sql
              .exec<{ message: string }>(
                "SELECT message FROM notices WHERE id = ?",
                notice.id,
              )
              .toArray()[0]?.message ?? notice.message;
        }
        // A notice that edits a sent DM goes to that message, never as a new one.
        const target = notice.module.noticeEdit?.(
          { storage: this.ctx.storage },
          notice.id,
        );
        if (target === "drop") {
          drop();
          continue;
        }
        if (target) {
          await discordRequest(
            "PATCH",
            `/channels/${target.channelId}/messages/${target.messageId}`,
            JSON.parse(notice.message),
            this.env.DISCORD_BOT_TOKEN,
          );
          drop();
          notice.module.noticeSent?.(
            { storage: this.ctx.storage },
            notice.id,
            notice.user_id,
            target,
          );
          continue;
        }
        const clock = this.clubClock(notice.starts_at);
        const morning = notice.attempts
          ? undefined
          : waitsUntil(notice.ring, clock);
        if (morning) {
          sql.exec(
            "UPDATE notices SET next_attempt = ? WHERE id = ?",
            morning,
            notice.id,
          );
          continue;
        }
        let channelId: string | undefined;
        if (notice.team) {
          const row = sql
            .exec<{ channel_id: string | null; blocked_at: number | null }>(
              "SELECT channel_id, blocked_at FROM dm_channels WHERE user_id = ?",
              notice.user_id,
            )
            .toArray()[0];
          // A test DM tries a blocked person on purpose: its delivery is what proves the block is gone.
          if (row?.blocked_at && !notice.id.startsWith("test:")) {
            undeliverable();
            continue;
          }
          channelId = row?.channel_id ?? undefined;
          cached = channelId !== undefined;
        }
        if (!channelId) {
          const channel = await discordRequest<{ id: string }>(
            "POST",
            "/users/@me/channels",
            { recipient_id: notice.user_id },
            this.env.DISCORD_BOT_TOKEN,
          );
          channelId = channel?.id;
          if (notice.team && channelId)
            sql.exec(
              "INSERT INTO dm_channels (user_id, channel_id, checked_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET channel_id = excluded.channel_id, checked_at = excluded.checked_at",
              notice.user_id,
              channelId,
              Date.now(),
            );
        }
        const nonce = notice.team
          ? await postNonce(
              notice.id,
              offer ? offerGeneration(this.ctx.storage, notice.id) : 0,
            )
          : notice.id.slice(-25);
        // During channel creation a sender can be blocked, a player can leave
        // the team or the rink can post an official locker room.
        if (
          notice.team &&
          (notice.id.startsWith("sub:") ||
            notice.id.startsWith("ca:") ||
            notice.id.includes(":nudge:") ||
            notice.id.includes(":gameday:"))
        ) {
          if (!notice.module.enabled({ storage: this.ctx.storage })) continue;
          if (
            notice.module.noticeReady?.(
              { storage: this.ctx.storage },
              notice.id,
            ) === "drop"
          ) {
            drop();
            continue;
          }
          const pending = sql
            .exec<{ message: string }>(
              "SELECT message FROM notices WHERE id=? AND user_id=?",
              notice.id,
              notice.user_id,
            )
            .toArray()[0];
          if (!pending) continue;
          notice.message = pending.message;
        }
        const carried = notice.team
          ? gameDayWithOffer(this.ctx.storage, notice.id, notice.message)
          : undefined;
        if (carried) notice.message = carried.message;
        // Counted before the send: a restart in the middle of it must not read as never tried.
        sql.exec(
          "UPDATE notices SET attempts = ? WHERE id = ?",
          notice.attempts + 1,
          notice.id,
        );
        const sent = await discordRequest<{ id?: string; channel_id?: string }>(
          "POST",
          `/channels/${channelId}/messages`,
          rung(notice.ring, {
            ...JSON.parse(notice.message),
            nonce,
            enforce_nonce: true,
          }),
          this.env.DISCORD_BOT_TOKEN,
        );
        drop();
        done();
        if (sent?.id && channelId)
          notice.module.noticeSent?.(
            { storage: this.ctx.storage },
            notice.id,
            notice.user_id,
            { channelId, messageId: sent.id },
          );
        // Discord accepted a DM: the person can be reached, whatever was marked before.
        if (notice.team)
          sql.exec(
            "UPDATE dm_channels SET blocked_at = NULL WHERE user_id = ? AND blocked_at IS NOT NULL",
            notice.user_id,
          );
        if (offer)
          offerDelivered(this.ctx.storage, notice.id, Date.now(), sent);
        if (carried) {
          sql.exec("DELETE FROM notices WHERE id = ?", carried.offerNotice);
          offerDelivered(
            this.ctx.storage,
            carried.offerNotice,
            Date.now(),
            sent,
          );
        }
      } catch (error) {
        // An edit that Discord refuses says nothing about whether new DMs reach the person.
        if (
          error instanceof DiscordError &&
          error.status === 403 &&
          !/:gdedit:|^undone:/.test(notice.id)
        )
          sql.exec(
            "INSERT INTO dm_channels (user_id, blocked_at, checked_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET blocked_at = excluded.blocked_at, checked_at = excluded.checked_at",
            notice.user_id,
            Date.now(),
            Date.now(),
          );
        // A cached channel Discord no longer knows is forgotten and tried again.
        if (cached && error instanceof DiscordError && error.status === 404) {
          sql.exec(
            "UPDATE dm_channels SET channel_id = NULL WHERE user_id = ?",
            notice.user_id,
          );
          sql.exec(
            "UPDATE notices SET next_attempt = ?, attempts = ? WHERE id = ?",
            Date.now(),
            notice.attempts,
            notice.id,
          );
        } else if (
          (error instanceof DiscordError &&
            [400, 403, 404].includes(error.status)) ||
          notice.attempts >= 8
        )
          undeliverable();
        else
          sql.exec(
            "UPDATE notices SET next_attempt = ?, attempts = ? WHERE id = ?",
            Date.now() + this.retry(error, notice.attempts),
            notice.attempts + 1,
            notice.id,
          );
      }
    }
  }
  /** Managers own team links (4.3); a sharpener without Manager only reads them. */
  private teamReader(actor: Actor): void {
    const access = computeAccess(actor, this.settings(), this.sharpeningOn());
    if (!access.manager && !access.sharpener)
      throw new InputError(
        "Only server managers and the operator role can do that.",
      );
  }
  private operator(actor: Actor): void {
    if (!isOperator(actor, this.settings(), this.sharpeningOn()))
      throw new InputError(
        "Only server managers and the operator role can do that.",
      );
  }
  private manager(actor: Actor, config: SessionConfig): void {
    if (actor.id !== config.creatorId) this.operator(actor);
  }
  private record(
    kind: string,
    config: SessionConfig,
    userId: string,
    hollowId: string,
  ): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO events (kind, session_id, user_id, hollow_id, created_at) VALUES (?, ?, ?, ?, ?)",
      kind,
      config.id,
      userId,
      hollowId,
      Date.now(),
    );
  }

  /** The private answer to an old equipment pool control: connecting and leaving the pool is on the dashboard. */
  private equipmentOnDashboard(member?: Interaction["member"]) {
    return privateMessage(
      movedToDashboard(
        EQUIPMENT_ON_DASHBOARD,
        !!member &&
          isAdmin(
            {
              id: member.user.id,
              name: "",
              roles: member.roles,
              permissions: member.permissions ?? "0",
            },
            this.settings(),
          ),
        OPEN_EQUIPMENT,
        "/settings",
      ),
    );
  }
  // Channels the member can see, set just before a route lists or opens sessions.
  private viewable?: Set<string>;
  private visibleChannels(i: Interaction, actor: Actor): Promise<Set<string>> {
    return this.visibleChannelsIn(i.guild_id ?? "", actor, i.channel_id);
  }
  /** The channels of a server this member can view, from Discord; only `current` when Discord cannot be asked. */
  private async visibleChannelsIn(
    guildId: string,
    actor: Actor,
    current?: string,
  ): Promise<Set<string>> {
    const visible = new Set<string>(current ? [current] : []);
    if (this.review) return visible;
    const token = this.env.DISCORD_BOT_TOKEN;
    try {
      const [roles, channels] = await Promise.all([
        discordRequest<{ id: string; permissions: string }[]>(
          "GET",
          `/guilds/${guildId}/roles`,
          undefined,
          token,
        ),
        discordRequest<
          { id: string; permission_overwrites?: ChannelOverwrite[] }[]
        >("GET", `/guilds/${guildId}/channels`, undefined, token),
      ]);
      for (const channel of channels ?? [])
        if (
          canViewChannel(
            channelPermissions(
              guildId,
              actor.id,
              actor.roles,
              roles ?? [],
              channel.permission_overwrites ?? [],
            ),
          )
        )
          visible.add(channel.id);
    } catch {
      // Without the guild's channels, only the current channel is known to be visible.
    }
    return visible;
  }
  async handle(interaction: Interaction, origin?: string) {
    todaysInteraction(interaction);
    if (this.suspended()) return this.pausedReply(interaction, origin);
    const member = interaction.member;
    if (!member || !interaction.guild_id || !interaction.channel_id)
      return privateMessage(
        refuse(outsideServer(interaction.data), {}, { rows: errorControls() }),
      );
    if (!canInteract(member))
      return interaction.type === 4
        ? { type: 8, data: { choices: [] } }
        : privateReply("Discord server access required", errorControls());
    const actor: Actor = {
      id: member.user.id,
      name:
        member.nick ||
        member.user.global_name ||
        member.user.username ||
        member.user.id,
      roles: member.roles,
      avatar: member.user.avatar,
      permissions: member.permissions ?? "0",
    };
    const form = heldForm(interaction);
    if (form)
      return (
        reopen(this.ctx.storage.sql, actor.id, form, Date.now()) ??
        privateMessage(refuse("form_gone", {}, { rows: errorControls() }))
      );
    const off = this.moduleRefusal(interaction, actor);
    // Typing in an option: answered at once from stored state, with no pool sync, ledger or profile write.
    if (interaction.type === 4) {
      if (off) return off;
      const owner = this.moduleFor(interaction);
      return owner
        ? owner.route(
            { storage: this.ctx.storage },
            interaction,
            actor,
            computeAccess(actor, this.settings(), this.sharpeningOn()),
          )
        : { type: 8, data: { choices: [] } };
    }
    const lastSeen = this.ctx.storage.kv.get<number>("last-interaction") ?? 0;
    if (Date.now() - lastSeen >= 5 * 60 * 1000)
      this.ctx.storage.kv.put("last-interaction", Date.now());
    // A verified interaction shows the bot is back before the next directory pass does.
    if (this.ctx.storage.kv.delete("absent-since")) {
      this.ctx.storage.kv.delete("logos-retry");
      await this.schedule();
      // Not awaited: it calls other objects, and Discord is waiting.
      this.tellRinks();
    }
    // The pool is another object, so nothing waits for it before acknowledging;
    // routing uses the local equipment state and the alarm retries a failed sync.
    this.syncEquipment(interaction.guild_id).catch(async (error) => {
      console.error(
        JSON.stringify({
          event: "equipment_sync_failed",
          error: error instanceof Error ? error.message : "unknown",
        }),
      );
      this.ctx.storage.kv.put("equipment-retry", Date.now() + 5000);
      await this.schedule();
    });
    // A control of a module that is off answers before any channel check or route; the pool still syncs.
    if (off) return off;
    // Checking another channel is a Discord call: acknowledge now, then check
    // and route from the alarm. A /sharpen form opens at once; its submission is checked.
    const checks = channelChecks(interaction);
    const destination = checks[0]?.[1] ?? channelTarget(interaction);
    if (
      checks.length &&
      !(
        interaction.type === 2 &&
        interaction.data?.name === "sharpen" &&
        !interaction.data.options?.some((option) => option.name !== "channel")
      )
    ) {
      if (checks.some(([, id]) => !isSnowflake(id)))
        return privateReply(
          "Choose a text channel in this server.",
          this.errorControlsFor(interaction.data?.custom_id, actor),
        );
      this.ctx.storage.sql.exec(
        "INSERT OR IGNORE INTO replies (id,application_id,token,response,expires_at,next_attempt) VALUES (?,?,?,?,?,?)",
        interaction.id,
        interaction.application_id,
        interaction.token,
        JSON.stringify({
          channelCheck: destination,
          channelChecks: checks,
          interaction,
          actor,
          origin,
        }),
        Date.now() + TOKEN_MS,
        Date.now(),
      );
      await this.schedule();
      return onPrivate(interaction) ? { type: 6 } : deferredPrivate;
    }
    // The channel Discord delivered this interaction from is in this server.
    if (destination === interaction.channel_id)
      recordVerified(this.ctx.storage, [destination]);
    this.viewable = undefined;
    const custom = interaction.data?.custom_id ?? "";
    // A session post opened from another channel is checked against the member's view of its channel.
    const target = SESSION_ACTION.exec(custom);
    if (
      (interaction.type === 3 &&
        ["sharpen:upcoming", "sharpen:choose-session"].includes(custom)) ||
      (target &&
        this.config(target[2] ?? "")?.channelId !== interaction.channel_id)
    )
      this.viewable = await this.visibleChannels(interaction, actor);
    // Sync Now from a button needs the day's league counts, read before the synchronous route.
    this.syncStatus = await this.syncStatusFor(custom);
    let response: object;
    try {
      response = this.ctx.storage.transactionSync(() => {
        this.profiles.ensure(actor);
        const prior = this.ctx.storage.sql
          .exec<{ in_place: number }>(
            "SELECT in_place FROM replies WHERE id = ?",
            interaction.id,
          )
          .toArray()[0];
        if (prior) return prior.in_place ? { type: 6 } : deferredPrivate;
        // Checked again here: a switch may have landed while this press awaited.
        const late = this.moduleRefusal(interaction, actor);
        if (late) return late;
        const answer = withWebOrigin(origin, interaction.guild_id, () =>
          this.withEquipmentReply(interaction.id, () =>
            this.route(interaction, actor),
          ),
        );
        this.keepForm(interaction, actor, answer);
        return answer;
      });
    } catch (error) {
      response = privateMessage(
        error instanceof InputError
          ? this.refusedPress(interaction, actor, error)
          : this.rolledBack(
              this.errorControlsFor(interaction.data?.custom_id, actor),
            ),
      );
    }
    await this.schedule();
    return response;
  }
  /**
   * A team component pressed in a direct message (design 8.9). The member is
   * fetched live, then the press runs through the replies ledger and the team
   * router in one transaction, as in handle().
   */
  async handleDm(interaction: Interaction, origin?: string) {
    const guildId = dmGuild(todaysInteraction(interaction));
    const user = interaction.user;
    // The last button's league counts belong to that interaction, never to this one.
    this.syncStatus = null;
    // A refusal never names a server: the person may not belong to the one the button carries.
    const reply = (title: string, body?: string) =>
      withWebOrigin(origin, "", () => privateReply(title, dmRows(), body));
    const refuse = (reason: string, title: string, body?: string) => {
      console.warn(JSON.stringify({ event: "dm_interaction_refused", reason }));
      return reply(title, body);
    };
    if (!guildId || !user || user.bot)
      return refuse("shape", "Use Sharpen in a server channel");
    if (this.ctx.storage.kv.get("guild-id") !== guildId)
      return refuse("guild", "Use Sharpen in a server channel");
    if (this.suspended()) return reply(SERVER_PAUSED);
    const prior = () =>
      this.ctx.storage.sql
        .exec<{ in_place: number }>(
          "SELECT in_place FROM replies WHERE id = ?",
          interaction.id,
        )
        .toArray()[0];
    const seen = prior();
    if (seen) return seen.in_place ? { type: 6 } : deferredPrivate;
    let member:
      | (MemberStatus & { nick?: string | null; roles?: string[] })
      | null;
    try {
      member = await discordRequest(
        "GET",
        `/guilds/${guildId}/members/${user.id}`,
        undefined,
        this.env.DISCORD_BOT_TOKEN,
        1500,
      );
    } catch (error) {
      if (error instanceof DiscordError && error.status === 404)
        return refuse("member", "Not in this server");
      return refuse("unavailable", "Couldn’t check your team");
    }
    if (!member) return refuse("member", "Not in this server");
    if (!canInteract(member))
      return refuse("member", "Discord server access required");
    const actor: Actor = {
      id: user.id,
      name: member.nick || user.global_name || user.username || user.id,
      roles: Array.isArray(member.roles) ? member.roles : [],
      avatar: user.avatar,
      // Direct-message actions never need administrator bits.
      permissions: "0",
    };
    const form = heldForm(interaction);
    if (form)
      return (
        reopen(this.ctx.storage.sql, actor.id, form, Date.now()) ??
        reply(says("form_gone", {}))
      );
    let response: object;
    try {
      response = this.ctx.storage.transactionSync(() => {
        this.profiles.ensure(actor);
        const again = prior();
        if (again) return again.in_place ? { type: 6 } : deferredPrivate;
        const off = refusingModule(
          modulesOf(this.ctx.storage),
          interactionAction(interaction),
        );
        if (off) return reply(says("module_off", { what: MODULE_OFF[off] }));
        const owner = this.moduleFor(interaction);
        if (!owner) return reply(TEAMS_UNAVAILABLE);
        const answer =
          this.dmReserve(interaction, actor, guildId) ??
          withWebOrigin(origin, guildId, () =>
            owner.route(
              { storage: this.ctx.storage },
              interaction,
              actor,
              computeAccess(actor, this.settings(), this.sharpeningOn()),
            ),
          );
        this.keepForm(interaction, actor, answer);
        return answer;
      });
    } catch (error) {
      response = withWebOrigin(origin, "", () =>
        privateMessage(
          error instanceof InputError
            ? this.refusedPress(interaction, actor, error, dmRows())
            : this.rolledBack(dmRows()),
        ),
      );
    }
    await this.schedule();
    return response;
  }
  // Runs a deferred channel interaction once Discord confirms the channel.
  // Routing and its queued reply commit together, so a retry or a duplicate never routes twice.
  private async checkedChannel(
    reply: PendingReply,
    pending: {
      channelCheck: string;
      /** Each channel to check and its slot; absent on replies queued before settings groups. */
      channelChecks?: [SlotId, string][];
      interaction: Interaction;
      actor: Actor;
      origin?: string;
    },
  ): Promise<Message> {
    const { channelCheck, interaction, actor, origin } = pending;
    const checks = pending.channelChecks ?? [
      [
        /stick-puck$/.test(interaction.data?.custom_id ?? "")
          ? "stick-puck.schedule"
          : "sharpening.sessions",
        channelCheck,
      ],
    ];
    let fits = true;
    let open = true;
    for (const [slot, id] of checks) {
      let channel: { guild_id?: string; type: number } | null = null;
      try {
        channel = await discordRequest<{ guild_id?: string; type: number }>(
          "GET",
          `/channels/${id}`,
          undefined,
          this.env.DISCORD_BOT_TOKEN,
        );
      } catch (error) {
        // Anything but a refusal is retried with the reply.
        if (
          !(error instanceof DiscordError) ||
          ![403, 404].includes(error.status)
        )
          throw error;
      }
      // The same rule as every slot save (`validateSlotChannel`): a post channel in this server.
      fits &&= channelFits(channel, interaction.guild_id ?? "", slot);
      open &&=
        !fits ||
        (await this.mayChoose(
          actor,
          interaction.guild_id ?? "",
          slot,
          id,
          channel,
        ));
    }
    let message: Message | undefined;
    try {
      if (!fits) throw new InputError(SLOT_CHANNEL_REFUSED);
      if (!open) throw new InputError(CHANNEL_MEMBER_REFUSED);
      message = this.ctx.storage.transactionSync(() => {
        this.ctx.storage.sql.exec("DELETE FROM replies WHERE id=?", reply.id);
        recordVerified(
          this.ctx.storage,
          checks.map(([, id]) => id),
        );
        this.profiles.ensure(actor);
        // A switch may have landed while the channel was checked.
        const result = (this.moduleRefusal(interaction, actor) ??
          withWebOrigin(origin, interaction.guild_id, () =>
            this.withEquipmentReply(interaction.id, () =>
              this.route(interaction, actor),
            ),
          )) as { type?: number; data?: Message };
        const queued = this.ctx.storage.sql
          .exec<{ response: string }>(
            "SELECT response FROM replies WHERE id=?",
            reply.id,
          )
          .toArray()[0];
        if (queued) return JSON.parse(queued.response) as Message;
        const answer =
          (result.type === 4 || result.type === 7) && result.data
            ? result.data
            : refuse(
                "broke_after",
                {},
                {
                  rows: this.errorControlsFor(
                    interaction.data?.custom_id,
                    actor,
                  ),
                },
              );
        this.keepForm(interaction, actor, result);
        this.queue(interaction, answer);
        return answer;
      });
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      message = this.refusedPress(interaction, actor, error);
    }
    // The interaction token keeps its original lifetime.
    this.ctx.storage.sql.exec(
      "UPDATE replies SET response=?, expires_at=? WHERE id=?",
      JSON.stringify(message),
      reply.expires_at,
      reply.id,
    );
    return message;
  }

  private syncStatus: FeedStatus | null = null;
  /** The feed's counts for a `tm:alert:<team>:sync` or `tm:game:<game>:sync` button; none for anything else. */
  private async syncStatusFor(custom: string): Promise<FeedStatus | null> {
    const match = /^tm:(alert|game):([0-9a-z._-]{1,40}):sync$/.exec(custom);
    if (!match || this.teamOff()) return null;
    const subject = match[2] as string;
    const teamId =
      match[1] === "game"
        ? this.ctx.storage.sql
            .exec<{ team_id: string }>(
              "SELECT team_id FROM games WHERE id = ?",
              subject,
            )
            .toArray()[0]?.team_id
        : subject;
    if (!teamId) return null;
    try {
      return await syncNowStatus(this.leagueCore(), teamId);
    } catch {
      return null;
    }
  }

  private route(i: Interaction, actor: Actor): object {
    const owner = this.moduleFor(i);
    if (owner)
      return owner.route(
        {
          storage: this.ctx.storage,
          syncStatus: this.syncStatus,
          env: this.env,
        },
        i,
        actor,
        computeAccess(actor, this.settings(), this.sharpeningOn()),
      );
    const createForm = /^sharpen:create(?::(\d{17,20}))?$/.exec(
      i.data?.custom_id ?? "",
    );
    if (i.type === 5 && createForm) {
      const value = (id: string) => modalValue(i, id);
      return this.route(
        {
          ...i,
          type: 2,
          data: {
            name: "sharpen",
            options: [
              ...(createForm[1]
                ? [{ name: "channel", type: 7, value: createForm[1] }]
                : []),
              { name: "date", type: 3, value: value("date")?.value ?? "" },
              { name: "time", type: 3, value: value("time")?.value ?? "" },
              {
                name: "description",
                type: 3,
                value: value("description")?.value ?? "",
              },
              {
                name: "slots",
                type: 4,
                value: Number(value("slots")?.values?.[0]),
              },
              {
                name: "post_days_before",
                type: 4,
                value: Number(value("post_days_before")?.values?.[0]),
              },
            ],
          },
        },
        actor,
      );
    }
    const name = i.data?.name;
    const options = new Map(
      (i.data?.options ?? []).map((o) => [o.name, o.value]),
    );
    const custom = i.data?.custom_id ?? "";
    const finishAction =
      /^sharpen:finish-(confirm|back|cancel):(\d{17,20})$/.exec(custom);
    if (i.type === 3 && finishAction) {
      this.operator(actor);
      const pending = this.ctx.storage.sql
        .exec<{
          user_id: string;
          session_id: string;
          slot: number;
          hollow_id: string;
          cycles: number;
          pairs: number;
          note: string;
          expires_at: number;
          equipment_epoch: number;
          player_id: string | null;
        }>("SELECT * FROM pending_completions WHERE id=?", finishAction[2])
        .toArray()[0];
      const config = pending && this.config(pending.session_id);
      if (
        !pending ||
        !config ||
        pending.user_id !== actor.id ||
        pending.expires_at <= Date.now() ||
        config.guildId !== i.guild_id ||
        config.channelId !== i.channel_id
      )
        throw new InputError(
          "That confirmation expired. Open the reservation again.",
        );
      if (
        pending.equipment_epoch !==
        (this.ctx.storage.kv.get<number>("equipment-epoch") ?? 0)
      )
        throw new InputError(
          "The equipment pool changed. Open the form again.",
        );
      this.ctx.storage.sql.exec(
        "DELETE FROM pending_completions WHERE id=?",
        finishAction[2],
      );
      // One without a player named only a place.
      const playerId = pending.player_id ?? "";
      if (finishAction[1] === "back")
        return this.completionForm(config, {
          ...this.pair(config.id, playerId),
          confirmation_note: pending.note,
        });
      if (finishAction[1] === "cancel")
        return privateMessage(
          richMessage(
            "Confirmation cancelled",
            [this.escape(config.description)],
            [
              {
                type: 1,
                components: [
                  {
                    type: 2,
                    style: 2,
                    label: "Manage session",
                    custom_id: `sharpen:manage:${config.id}`,
                  },
                ],
              },
            ],
          ),
        );
      return this.queue(
        i,
        this.finishPair(config, playerId, actor.id, {
          hollow: pending.hollow_id,
          cycles: pending.cycles,
          pairs: pending.pairs ? 1 : 0,
          note: pending.note,
          confirmed: true,
        }),
      );
    }
    const undo =
      /^sharpen:undo:([a-zA-Z0-9-]{1,40}):(\d{17,20}):(\d{13})$/.exec(custom);
    if (i.type === 3 && undo) {
      this.operator(actor);
      const config = this.config(undo[1] ?? "");
      if (
        !config ||
        config.guildId !== i.guild_id ||
        config.channelId !== i.channel_id
      )
        throw new InputError("This session is no longer available.");
      this.undoSettled(config.id, undo[2] ?? "", Number(undo[3]));
      return this.respond(i, this.jobCard(config, actor));
    }
    const pendingAction =
      /^sharpen:(confirm-hollow|revise-hollow):(\d{17,20})$/.exec(custom);
    if (i.type === 3 && pendingAction) {
      const pending = this.ctx.storage.sql
        .exec<{
          user_id: string;
          session_id: string;
          hollow_id: string;
          current_confirmation: string | null;
          expires_at: number;
        }>("SELECT * FROM pending_bookings WHERE id=?", pendingAction[2])
        .toArray()[0];
      if (
        !pending ||
        pending.user_id !== actor.id ||
        pending.expires_at <= Date.now()
      )
        throw new InputError(
          "That confirmation expired. Reserve again.",
          undefined,
          "Confirmation expired",
        );
      const config = this.config(pending.session_id);
      if (!config || config.guildId !== i.guild_id)
        throw new InputError("Session not found.");
      this.canBook(config, actor, true);
      const profile = this.profiles.read(actor.id);
      if (pendingAction[1] === "revise-hollow") {
        this.ctx.storage.sql.exec(
          "DELETE FROM pending_bookings WHERE id=?",
          pendingAction[2],
        );
        return hollowModal(
          `sharpen:book:${config.id}`,
          "Reserve slot",
          this.stock(),
          "book",
          profile.current_hollow ?? pending.hollow_id,
          profile.current_hollow,
        );
      }
      const message = this.reserve(
        config,
        actor,
        pending.hollow_id,
        pending.current_confirmation ?? undefined,
        true,
        true,
      );
      this.ctx.storage.sql.exec(
        "DELETE FROM pending_bookings WHERE id=?",
        pendingAction[2],
      );
      return this.respond(i, message);
    }
    const registration =
      /^profile:register(?::(request|reserve:[a-zA-Z0-9-]{1,40}))?$/.exec(
        custom,
      );
    if (i.type === 5 && registration) {
      const teamId = modalValue(i, "team")?.values?.[0];
      const override = modalValue(i, "team_override")?.value?.trim();
      const team =
        override ||
        (teamId === "custom"
          ? "Independent"
          : this.profiles.teams().find((t) => t.id === teamId)?.name) ||
        modalValue(i, "team")?.value ||
        "";
      this.profiles.register(
        actor.id,
        {
          name: modalValue(i, "name")?.value ?? "",
          number: modalValue(i, "number")?.value ?? "",
          team,
          preferredHollow:
            modalValue(i, "preferred_hollow")?.values?.[0] ?? null,
        },
        this.registrationTeams(actor),
      );
      return this.queue(
        i,
        profileMessage(
          this.profiles.read(actor.id),
          registration[1] ?? "",
          i.guild_id,
          isOperator(actor, this.settings(), this.sharpeningOn()),
          this.profileSection(actor),
        ),
      );
    }
    if (i.type === 3 && custom === "profile:edit")
      return registrationModal(
        this.profiles.read(actor.id),
        "",
        this.profiles.teams(),
        this.registrationTeams(actor),
      );
    if (
      (i.type === 2 && name === "profile") ||
      (i.type === 3 && custom === "profile:view")
    )
      return privateMessage(
        profileMessage(
          this.profiles.read(actor.id),
          "",
          i.guild_id,
          isOperator(actor, this.settings(), this.sharpeningOn()),
          this.profileSection(actor),
        ),
      );
    if (i.type === 3 && custom === "profile:reservation") {
      const config = this.config(i.data?.values?.[0] ?? "");
      const own = config
        ? this.bookings(config.id).find((r) => r.user_id === actor.id)
        : undefined;
      if (!config || config.guildId !== i.guild_id || !own)
        throw new InputError(
          "You don’t have a reservation for this session.",
          undefined,
          "No reservation for this session",
        );
      const card = reservationCard(config, own, this.postUrl(config));
      return privateMessage(card, i);
    }
    const history = /^profile:history:(\d{1,3})$/.exec(custom);
    if (i.type === 3 && history) {
      const message = historyMessage(
        this.profiles.read(actor.id),
        Number(history[1]),
      );
      return privateMessage(message, i);
    }
    // Old team controls on posted profile cards: teams are on the dashboard.
    if (
      (i.type === 3 || i.type === 5) &&
      /^teams:(?:list|new|edit|save(?::.*)?)$/.test(custom)
    )
      return privateMessage(
        movedToDashboard(
          TEAMS_ON_DASHBOARD,
          computeAccess(actor, this.settings()).manager,
          OPEN_TEAMS,
          "/teams",
        ),
      );
    // Old equipment pool controls on posted messages: sharing is on the dashboard.
    if (
      (i.type === 3 || i.type === 5) &&
      /^sharpen:equipment(?::\d{1,3}|-select|-leave:\d+)?$/.test(custom)
    )
      return this.equipmentOnDashboard(i.member);
    const requestStart = i.type === 3 && custom === "hollows:request";
    if (requestStart && !this.profiles.read(actor.id).registered_at)
      return registrationModal(
        this.profiles.read(actor.id),
        "request",
        this.profiles.teams(),
        this.registrationTeams(actor),
      );
    if (i.type === 3 && custom === "profile:activity") return { type: 12 };
    if (i.type === 3 && custom === "sharpen:activity") {
      this.operator(actor);
      return { type: 12 };
    }
    if (
      i.type === 3 &&
      (custom === "sharpen:new" ||
        ["hollows:manage", "hollows:configure", "hollows:requests"].includes(
          custom,
        ))
    )
      return this.route(
        {
          ...i,
          type: 2,
          data:
            custom === "sharpen:new"
              ? { name: "sharpen" }
              : {
                  name: "hollows",
                  options: [{ name: custom.slice(8), type: 1 }],
                },
        },
        actor,
      );
    if (
      i.type === 3 &&
      ["hollows:my-request", "hollows:review"].includes(custom)
    ) {
      const review = custom === "hollows:review";
      if (review) this.operator(actor);
      const message = requestsMessage(
        this.requestRows(review ? undefined : actor.id),
        review,
        i.data?.values?.[0],
      );
      return privateMessage(message, i);
    }
    const requestPage = /^hollows:review-page:([a-z0-9_-]+):(\d{1,3})$/.exec(
      custom,
    );
    if (i.type === 3 && requestPage) {
      this.operator(actor);
      const message = requestsMessage(
        this.requestRows(),
        true,
        requestPage[1],
        Number(requestPage[2]),
      );
      return privateMessage(message, i);
    }
    const withdraw = /^hollows:withdraw:([a-z0-9_-]+)$/.exec(custom);
    if (i.type === 3 && withdraw) {
      this.withdrawRequest(actor.id, withdraw[1] ?? "");
      return this.queue(i, requestsMessage(this.requestRows(actor.id)));
    }
    const stats = /^sharpen:stats:(overview|hollows|people|member)$/.exec(
      custom,
    );
    if (i.type === 3 && stats) {
      this.operator(actor);
      const message = statisticsMessage(
        this.snapshot(actor),
        (stats?.[1] === "member" ? "people" : (stats?.[1] ?? "overview")) as
          | "overview"
          | "hollows"
          | "people",
        stats?.[1] === "member" ? i.data?.values?.[0] : undefined,
      );
      return privateMessage(message, i);
    }
    if (i.type === 3 && custom === "sharpen:upcoming") {
      const sessions = this.ctx.storage.sql
        .exec<{ config: string; message_id: string | null; active: number }>(
          "SELECT config, message_id, posts.active FROM sessions JOIN posts ON sessions.id = posts.id WHERE posts.active = 1 AND json_extract(config, '$.startsAt') > ? AND COALESCE(json_extract(config, '$.cancelled'), 0) = 0 ORDER BY json_extract(config, '$.startsAt')",
          Math.floor(Date.now() / 1000),
        )
        .toArray()
        .filter((s) => this.viewable?.has(JSON.parse(s.config).channelId))
        .slice(0, 10);
      const choices = sessions.filter((s) =>
        sessionListed(
          s,
          JSON.parse(s.config).channelId,
          this.viewable ?? new Set(),
        ),
      );
      const components: import("./protocol").MessageRows = [];
      if (choices.length)
        components.push({
          type: 1,
          components: [
            {
              type: 3,
              custom_id: "sharpen:choose-session",
              placeholder: "Choose a session",
              options: choices.map((s) => {
                const config: SessionConfig = JSON.parse(s.config);
                return {
                  label: config.description.slice(0, 100),
                  value: config.id,
                  description: new Date(config.startsAt * 1000).toLocaleString(
                    "en-US",
                    {
                      timeZone: this.settings().timeZone,
                      dateStyle: "short",
                      timeStyle: "short",
                    },
                  ),
                };
              }),
            },
          ],
        });
      components.push({
        type: 1,
        components: canSchedule(actor, this.settings(), this.sharpeningOn())
          ? [
              {
                type: 2,
                style: 1,
                label: "Create session",
                custom_id: "sharpen:new",
              },
            ]
          : [
              {
                type: 2,
                style: 2,
                label: "My profile",
                custom_id: "profile:view",
              },
            ],
      });
      return privateMessage(
        richMessage(
          "Upcoming sessions",
          sessions.length
            ? sessions.map((s) => {
                const config: SessionConfig = JSON.parse(s.config);
                return `${s.message_id ? `[${this.escape(config.description)}](https://discord.com/channels/${config.guildId}/${config.channelId}/${s.message_id})` : this.escape(config.description)} · Starts <t:${config.startsAt}:f>${s.message_id ? ` · ${counted(config.capacity - this.bookings(config.id).length, "slot")} left` : config.publishAt ? ` · Posts <t:${config.publishAt}:R>` : ""}`;
              })
            : ["No upcoming sessions"],
          components,
        ),
      );
    }
    if (i.type === 3 && custom === "sharpen:choose-session") {
      const id = i.data?.values?.[0];
      const post = this.ctx.storage.sql
        .exec<Post>(
          "SELECT * FROM posts WHERE id = ? AND message_id IS NOT NULL AND active = 1",
          id ?? "",
        )
        .toArray()[0];
      const listed = post && this.config(post.id);
      if (
        !post ||
        !listed ||
        !sessionListed(post, listed.channelId, this.viewable ?? new Set())
      )
        throw new InputError("This session is no longer available.");
      return this.route(
        { ...i, data: { custom_id: `sharpen:view:${post.id}` } },
        actor,
      );
    }
    // Old settings and module controls on posted messages: settings are on the dashboard.
    if (
      (i.type === 3 || i.type === 5) &&
      /^sharpen:settings(?:-submit)?(?::|$)/.test(custom)
    )
      return privateMessage(
        settingsOnDashboard(
          // Whoever may edit at least one section gets the link.
          SECTIONS.some((section) =>
            section.fields.some((field) =>
              mayEdit(field.editor, computeAccess(actor, this.settings())),
            ),
          ),
        ),
      );
    const inventoryForm = /^hollows:(usage|configure)-submit(?::e(\d+))?$/.exec(
      custom,
    );
    if (i.type === 5 && inventoryForm) {
      this.operator(actor);
      const epoch = Number(inventoryForm[2] ?? 0);
      this.checkEquipmentEpoch(epoch);
      if (inventoryForm[1] === "configure") {
        this.setInventory(modalValue(i, "hollow")?.values ?? []);
        return this.queue(i, renderPanel(this.stock()));
      }
      const hollow = modalValue(i, "hollow")?.values?.[0] ?? "";
      const uses = Number(modalValue(i, "uses")?.value);
      const cycles = Number(modalValue(i, "cycles")?.values?.[0]);
      this.logUsage(i.id, hollow, uses, actor.id, cycles);
      return this.queue(
        i,
        this.hollowConfirmation(
          `${textEmoji("complete")} Sharpening logged`,
          hollow,
          [
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 2,
                  label: "View ring",
                  custom_id: `hollows:ring:${hollow}`,
                },
                {
                  type: 2,
                  style: 2,
                  label: "Log sharpening",
                  custom_id: equipmentTarget(`hollows:usage:${hollow}`, epoch),
                },
              ],
            },
          ],
          [
            `${pairs(uses)} · ${cyclesCount(ringCycles(cycles, uses)).replace("cycle", "ring cycle")}`,
          ],
        ),
      );
    }
    const ringAction =
      /^hollows:(ring|usage|replace|replace-confirm|remaining|remaining-submit|toggle)(?::([a-z0-9_-]+))?(?::(\d+))?(?::e(\d+))?$/.exec(
        custom,
      );
    if (ringAction && (i.type === 3 || i.type === 5)) {
      this.operator(actor);
      const action = ringAction[1];
      const stock = this.stock();
      const ring = stock.find(
        (h) => h.id === (ringAction[2] ?? i.data?.values?.[0]),
      );
      if (!ring) throw new InputError("Choose a valid ring.");
      if (i.type === 3 && action === "ring") {
        const message = this.ringDetails(stock, ring);
        return privateMessage(message, i);
      }
      if (
        [
          "replace",
          "replace-confirm",
          "remaining",
          "remaining-submit",
        ].includes(action ?? "") &&
        Number(ringAction[3]) !== ring.generation
      )
        throw new InputError(
          "This ring was replaced. Open the rings list again.",
        );
      const epoch = Number(ringAction[4] ?? 0);
      if (i.type === 3) this.checkEquipmentEpoch(epoch);
      if (i.type === 3 && action === "usage")
        return usageModal(
          stock,
          this.settings().cyclesPerBlade,
          ring.id,
          epoch,
        );
      if (i.type === 3 && (action === "replace" || action === "remaining")) {
        if (action === "remaining") return remainingModal(ring, epoch);
        return privateMessage(
          richMessage(
            "Replace this ring?",
            [hollowWords(ring.id), "Ring life resets. Lifetime usage is kept."],
            [
              {
                type: 1,
                components: [
                  {
                    type: 2,
                    style: 4,
                    label: "Confirm new ring",
                    custom_id: `hollows:replace-confirm:${ringTarget(ring, epoch)}`,
                  },
                ],
              },
            ],
            [{ url: hollowImage(ring.id), description: hollowLabel(ring.id) }],
          ),
        );
      }
      if (i.type === 5 && action === "remaining-submit") {
        this.adjustRing(
          ring.id,
          Number(modalValue(i, "remaining")?.value),
          actor.id,
          i.id,
          Number(ringAction[3]),
          epoch,
        );
      } else if (i.type === 3 && action === "replace-confirm") {
        this.replaceRing(ring.id, actor.id, ring.generation, epoch);
      } else if (i.type === 3 && action === "toggle") {
        this.setInventory(
          stock
            .filter((h) => (h.id === ring.id ? !h.enabled : h.enabled))
            .map((h) => h.id),
        );
      } else {
        throw new InputError(
          "This control is no longer available.",
          undefined,
          says("outdated_button", {}),
        );
      }
      const updated = this.stock();
      return this.queue(
        i,
        this.ringDetails(
          updated,
          updated.find((h) => h.id === ring.id) ?? ring,
        ),
      );
    }
    if (i.type === 2 && name === "sharpen") {
      const settings = this.settings();
      if (!canSchedule(actor, settings, this.sharpeningOn()))
        throw new InputError(SCHEDULE_REFUSED);
      if (!i.data?.options?.some((option) => option.name !== "channel"))
        return sessionModal(
          settings,
          options.get("channel") ? String(options.get("channel")) : undefined,
        );
      if (this.config(i.id)) return { type: 5 };
      const prepared = structuredClone(i);
      if (
        options.has("public_at") &&
        !options.has("priority_role") &&
        settings.priorityRoleId
      )
        prepared.data?.options?.push({
          name: "priority_role",
          type: 8,
          value: settings.priorityRoleId,
        });
      const config = this.withSettings(
        parseSession(
          prepared,
          Math.floor(Date.now() / 1000),
          this.settings().timeZone,
        ),
        settings,
      );
      config.channelId = String(
        options.get("channel") ||
          channelOf(
            resolveChannel(
              this.slotCore(),
              "sharpening.sessions",
              undefined,
              config.channelId,
            ),
          ),
      );
      if (!isSnowflake(config.channelId))
        throw new InputError("Choose a Discord channel.");
      // Posting where the command ran needs no Discord check: the interaction says what the person may do there.
      if (
        config.channelId === i.channel_id &&
        config.channelId !==
          channelOf(resolveChannel(this.slotCore(), "sharpening.sessions")) &&
        !computeAccess(actor, settings, this.sharpeningOn()).manager &&
        !hasPostPermissions(BigInt(i.member?.permissions ?? "0"))
      )
        throw new InputError(CHANNEL_MEMBER_REFUSED);
      const days = options.get("post_days_before");
      if (days !== undefined) leadDays(days);
      config.publishAt =
        days === undefined || days === 0
          ? Math.floor(Date.now() / 1000)
          : Math.max(
              Math.floor(Date.now() / 1000),
              config.startsAt - Number(days) * 86400,
            );
      this.save(config);
      this.addPost(
        config.id,
        "session",
        config.channelId,
        config.publishAt,
        days === undefined && config.channelId === i.channel_id ? i : undefined,
      );
      if (days === undefined && config.channelId === i.channel_id)
        return { type: 5 };
      return this.queue(
        i,
        richMessage(
          "Session scheduled",
          [
            this.escape(config.description),
            `Starts <t:${config.startsAt}:F> · ${counted(config.capacity, "slot")}`,
            `Posts <t:${config.publishAt}:F> in <#${config.channelId}>`,
          ],
          [
            {
              type: 1,
              components: [
                {
                  type: 2,
                  ...(config.channelId === i.channel_id
                    ? {
                        style: 2 as const,
                        label: "Manage session",
                        custom_id: `sharpen:manage:${config.id}`,
                      }
                    : {
                        style: 5 as const,
                        label: "Open channel",
                        url: `https://discord.com/channels/${config.guildId}/${config.channelId}`,
                      }),
                },
              ],
            },
          ],
        ),
      );
    }
    if (i.data?.custom_id === "hollows:request")
      return hollowModal(
        "hollows:request-submit",
        "Request a hollow",
        this.stock(),
        "request",
      );
    if (i.type === 2 && name === "hollows") {
      const sub = i.data?.options?.[0];
      this.operator(actor);
      if (sub?.name === "manage") {
        const stock = this.stock();
        const ring = stock.find((h) => h.enabled) ?? stock[0];
        if (!ring) throw new InputError("No rings configured.");
        return privateMessage(this.ringDetails(stock, ring));
      }
      if (sub?.name === "configure")
        return hollowModal(
          equipmentTarget("hollows:configure-submit", this.equipmentEpoch()),
          "Available hollows",
          this.stock(),
          "configure",
        );
      if (sub?.name === "requests")
        return privateMessage(requestsMessage(this.requestRows(), true));
    }
    const catalogue =
      /^hollows:catalog:(common|radius|fire|radius-more|radius-last)$/.exec(
        custom,
      );
    if (i.type === 3 && catalogue) {
      const message = catalogueMessage(
        this.stock(),
        catalogue[1] as
          | "common"
          | "radius"
          | "fire"
          | "radius-more"
          | "radius-last",
      );
      return privateMessage(message, i);
    }
    if (i.type === 3 && custom === "hollows:list")
      return privateMessage(renderPanel(this.stock()));
    if (i.type === 3 && custom === "hollows:mine")
      return privateMessage(requestsMessage(this.requestRows(actor.id)));
    if (i.type === 5 && custom === "hollows:request-submit") {
      if (!this.profiles.read(actor.id).registered_at)
        return privateMessage(
          profileMessage(this.profiles.read(actor.id), "request"),
        );
      const hollow = this.requestHollow(
        actor.id,
        modalValue(i, "hollow")?.values?.[0],
        modalValue(i, "note")?.value ?? "",
      );
      return this.queue(
        i,
        requestsMessage(this.requestRows(actor.id), false, hollow),
      );
    }
    const match =
      /^sharpen:(view|reserve|change|book|cancel|manage|complete|finish|close|confirm-close|walkin|drop|confirm-drop):([a-zA-Z0-9-]{1,40})(?::(\d{17,20}|\d{1,2}))?(?::e(\d{1,9}))?(?::(w|\d{1,2}))?$/.exec(
        custom,
      );
    if (!match)
      throw new InputError(
        "This control is no longer available.",
        undefined,
        says("outdated_button", {}),
      );
    const config = this.config(match[2] ?? "");
    const action = match[1];
    if (
      !config ||
      config.guildId !== i.guild_id ||
      (config.channelId !== i.channel_id &&
        !["view", "reserve", "change", "book", "cancel"].includes(action ?? ""))
    )
      throw new InputError("This session is no longer available.");
    if (
      config.channelId !== i.channel_id &&
      ["view", "reserve", "change", "book", "cancel"].includes(action ?? "") &&
      !this.viewable?.has(config.channelId)
    )
      throw new InputError("This session is no longer available.");
    if (i.type === 3 && action === "view") {
      const view = renderSession(
        config,
        this.bookings(config.id),
        Math.floor(Date.now() / 1000),
        this.stock(),
        config.channelId === i.channel_id &&
          (actor.id === config.creatorId ||
            isOperator(actor, this.settings(), this.sharpeningOn())),
      );
      return privateMessage(view, i);
    }
    const own = this.bookings(config.id).find((r) => r.user_id === actor.id);
    if (i.type === 3 && action === "reserve" && own)
      return privateMessage(reservationCard(config, own, this.postUrl(config)));
    if (i.type === 3 && (action === "reserve" || action === "change")) {
      this.canBook(config, actor, action === "change");
      if (!this.profiles.read(actor.id).registered_at)
        return registrationModal(
          this.profiles.read(actor.id),
          `reserve:${config.id}`,
          this.profiles.teams(),
          this.registrationTeams(actor),
        );
      return hollowModal(
        `sharpen:book:${config.id}`,
        "Reserve slot",
        this.stock(),
        "book",
        this.profiles.read(actor.id).preferred_hollow ?? undefined,
        this.profiles.read(actor.id).current_hollow,
      );
    }
    if (i.type === 5 && action === "book") {
      try {
        this.canBook(config, actor, true);
        if (!this.profiles.read(actor.id).registered_at)
          return privateMessage(
            profileMessage(
              this.profiles.read(actor.id),
              `reserve:${config.id}`,
            ),
          );
        const hollow = modalValue(i, "hollow")?.values?.[0] ?? "";
        const current = modalValue(i, "current_hollow")?.values?.[0];
        const profile = this.profiles.read(actor.id);
        if (!this.stock().some((h) => h.id === hollow && bookable(h)))
          throw new InputError("Choose an available hollow.");
        const baseline = profile.current_hollow ?? reportedCut(current, hollow);
        if (baseline !== hollow) {
          this.ctx.storage.sql.exec(
            "INSERT INTO pending_bookings VALUES (?, ?, ?, ?, ?, ?)",
            i.id,
            actor.id,
            config.id,
            hollow,
            current ?? null,
            Date.now() + TOKEN_MS,
          );
          return this.respond(
            i,
            richMessage(
              "Confirm hollow change",
              [
                `${baseline ? hollowWords(baseline) : "Hollow on skates unknown"} ${textEmoji("next")} ${hollowWords(hollow)}`,
                HOLLOW_CHANGE_DETAIL,
              ],
              [
                {
                  type: 1,
                  components: [
                    {
                      type: 2,
                      style: 1,
                      label: "Confirm reservation",
                      custom_id: `sharpen:confirm-hollow:${i.id}`,
                    },
                    {
                      type: 2,
                      style: 2,
                      label: "Go back",
                      custom_id: `sharpen:revise-hollow:${i.id}`,
                    },
                  ],
                },
              ],
            ),
          );
        }
        const message = this.reserve(
          config,
          actor,
          hollow,
          current,
          false,
          true,
        );
        return this.respond(
          i,
          this.inOffer(i, config.id, actor.id, message, false),
        );
      } catch (error) {
        const full = this.fullOffer(i, actor, config.id, error, false);
        if (!full) throw error;
        return this.respond(i, full);
      }
    }
    if (i.type === 3 && action === "cancel")
      return this.respond(i, this.cancel(config, actor.id));
    this.manager(actor, config);
    if (i.type === 3 && action === "manage")
      return privateMessage(this.jobCard(config, actor));
    if (i.type === 3 && action === "complete") {
      this.operator(actor);
      const pair = this.pair(config.id, i.data?.values?.[0] ?? "");
      if (pair.completed_at)
        throw new InputError("Choose an active reservation.");
      return this.completionForm(config, pair);
    }
    if (i.type === 3 && action === "walkin") {
      this.operator(actor);
      this.openSession(config);
      return walkInModal(config.id);
    }
    if (i.type === 5 && action === "walkin") {
      this.operator(actor);
      const chosen = modalValue(i, "player")?.values?.[0] ?? "";
      const user = i.data?.resolved?.users?.[chosen];
      const member = i.data?.resolved?.members?.[chosen];
      if (!user || !member || user.bot)
        throw new InputError("Choose a player from this server.");
      this.profiles.importMembers([{ ...member, user }]);
      this.addWalkIn(
        config,
        chosen,
        actor.id,
        modalValue(i, "hollow")?.values?.[0],
        modalValue(i, "note")?.value,
      );
      return this.respond(i, this.jobCard(config, actor));
    }
    if (i.type === 3 && (action === "drop" || action === "confirm-drop")) {
      this.operator(actor);
      const player = action === "drop" ? i.data?.values?.[0] : match[3];
      const pair = [
        ...this.bookings(config.id),
        ...this.walkIns(config.id),
      ].find((r) => r.user_id === player && !r.completed_at);
      if (!pair) throw new InputError("This pair is no longer on the list.");
      const reserved = "slot" in pair;
      // The place the question names; the player may have booked, left or moved since it was asked.
      const place = reserved ? String(pair.slot) : "w";
      if (action === "confirm-drop" && match[5] === place) {
        if (reserved) this.cancelFor(config, pair.user_id, pair.slot);
        else this.removeWalkIn(config, pair.user_id);
        return this.respond(i, this.jobCard(config, actor));
      }
      return this.respond(
        i,
        richMessage(
          `${textEmoji("cancel")} ${reserved ? "Cancel this reservation?" : "Cancel this Walk-in?"}`,
          [
            ...(action === "confirm-drop"
              ? ["This changed while you had it open."]
              : []),
            `<@${pair.user_id}> · ${this.escape(config.description)}`,
            hollowWords(pair.hollow_id ?? ""),
          ],
          [
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 4,
                  label: reserved ? "Cancel reservation" : "Cancel Walk-in",
                  custom_id: `sharpen:confirm-drop:${config.id}:${pair.user_id}:${place}`,
                },
                {
                  type: 2,
                  style: 2,
                  label: reserved ? "Keep reservation" : "Keep Walk-in",
                  custom_id: `sharpen:manage:${config.id}`,
                },
              ],
            },
          ],
        ),
      );
    }
    if (i.type === 5 && action === "finish") {
      this.operator(actor);
      if (
        match[4] !== undefined &&
        Number(match[4]) !==
          (this.ctx.storage.kv.get<number>("equipment-epoch") ?? 0)
      )
        throw new InputError(
          "The equipment pool changed. Open the form again.",
        );
      const booking = this.pair(config.id, match[3] ?? "");
      const actual =
        modalValue(i, "actual_hollow")?.values?.[0] ?? booking.hollow_id ?? "";
      const cycles = Number(modalValue(i, "cycles")?.values?.[0]);
      const result = modalValue(i, "pairs");
      const pairs = Number(result?.values?.[0] ?? result?.value ?? 1);
      const note = modalValue(i, "note")?.value ?? "";
      if (
        !Number.isInteger(pairs) ||
        pairs < 0 ||
        pairs > 20 ||
        !HOLLOW_CATALOG.some((h) => h.id === actual) ||
        !Number.isInteger(cycles) ||
        cycles < 1 ||
        cycles > 20 ||
        note.length > 200
      )
        throw new InputError("Enter a valid sharpening result.");
      // A Walk-in agreed to no change beforehand, so what is on the skates decides.
      const from =
        "slot" in booking
          ? booking.hollow_id
          : this.profiles.read(booking.user_id).current_hollow;
      if (pairs && actual !== from && !booking.completed_at) {
        const passes = Math.max(HOLLOW_CHANGE_PASSES, cycles);
        this.ctx.storage.sql.exec(
          "INSERT INTO pending_completions(id,user_id,session_id,slot,player_id,hollow_id,cycles,pairs,note,expires_at,equipment_epoch) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          i.id,
          actor.id,
          config.id,
          "slot" in booking ? booking.slot : 0,
          booking.user_id,
          actual,
          passes,
          pairs,
          note,
          Date.now() + TOKEN_MS,
          this.ctx.storage.kv.get<number>("equipment-epoch") ?? 0,
        );
        return this.queue(
          i,
          richMessage(
            `${textEmoji("complete")} Hollow changed`,
            [
              `${from ? `From ${hollowWords(from)}` : "Hollow on skates unknown"} ${textEmoji("next")} ${hollowWords(actual)}`,
              passes === HOLLOW_CHANGE_PASSES
                ? HOLLOW_CHANGE_RULE
                : passesPerBlade(passes),
            ],
            [
              {
                type: 1,
                components: [
                  {
                    type: 2,
                    style: 1,
                    label: confirmPasses(passes),
                    custom_id: `sharpen:finish-confirm:${i.id}`,
                  },
                  {
                    type: 2,
                    style: 2,
                    label: "Go back",
                    custom_id: `sharpen:finish-back:${i.id}`,
                  },
                  {
                    type: 2,
                    style: 2,
                    label: "Cancel",
                    custom_id: `sharpen:finish-cancel:${i.id}`,
                  },
                ],
              },
            ],
          ),
        );
      }
      return this.queue(
        i,
        this.finishPair(config, booking.user_id, actor.id, {
          hollow: actual,
          cycles,
          pairs: pairs ? 1 : 0,
          note,
          confirmed: false,
        }),
      );
    }
    if (
      i.type === 3 &&
      action === "close" &&
      sessionStatus(config) === "complete"
    )
      throw new InputError("This session is complete.");
    if (i.type === 3 && action === "close")
      return privateMessage(
        richMessage(
          `${textEmoji("cancel")} Cancel this session?`,
          [this.escape(config.description), `Starts <t:${config.startsAt}:F>`],
          [
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 2,
                  label: "Cancel session",
                  custom_id: `sharpen:confirm-close:${config.id}`,
                },
                {
                  type: 2,
                  style: 2,
                  label: "Keep session",
                  custom_id: `sharpen:manage:${config.id}`,
                },
              ],
            },
          ],
        ),
      );
    if (i.type === 3 && action === "confirm-close") {
      this.close(config);
      return this.queue(
        i,
        richMessage(
          `${textEmoji("cancel")} Session cancelled`,
          [this.escape(config.description), `Was <t:${config.startsAt}:F>`],
          [
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 2,
                  label: "View sessions",
                  custom_id: "sharpen:upcoming",
                },
              ],
            },
          ],
        ),
      );
    }
    throw new InputError(
      "This control is no longer available.",
      undefined,
      says("outdated_button", {}),
    );
  }

  private values(options?: CommandOption[]) {
    return new Map((options ?? []).map((o) => [o.name, o.value]));
  }
  private escape(value: string) {
    return escapeMarkdown(value);
  }
  private withSettings(
    config: SessionConfig,
    settings: Settings,
    checkDeadline = true,
  ): SessionConfig {
    if (config.capacity > settings.maxSlots)
      throw new InputError(
        `This server allows at most ${settings.maxSlots} slots.`,
      );
    if (
      checkDeadline &&
      config.startsAt - settings.bookingCloseMinutes * 60 <=
        Math.floor(Date.now() / 1000)
    )
      throw new InputError(
        "Choose a session whose booking deadline is still in the future.",
      );
    return {
      ...config,
      bookingRoleId: config.bookingRoleId ?? (settings.bookingRoleId || null),
      slotMinutes: settings.slotMinutes,
      bookingCloseAt: config.startsAt - settings.bookingCloseMinutes * 60,
      cancellationCloseAt:
        config.startsAt - settings.cancellationCloseMinutes * 60,
    };
  }
  /** A Reserve Slot answer inside an offer message keeps the rest of that message and swaps only the offer for the reservation. */
  private inOffer(
    i: Interaction,
    sessionId: string,
    userId: string,
    message: Message,
    dm: boolean,
  ): Message {
    const components = i.message?.components;
    if (!components || !hasOffer(components, sessionId)) return message;
    return {
      ...message,
      flags: (message.flags ?? i.message?.flags ?? 0) & ~64,
      components: swapOffer(
        components,
        this.ctx.storage.sql,
        sessionId,
        userId,
        "reserved",
        dm,
      ),
    } as Message;
  }
  /**
   * Reserve Slot from an offer DM: the same hollow modal and `reserve()` as the
   * server, closing the offer as reserved in this transaction. Undefined for
   * any other press.
   */
  private dmReserve(
    i: Interaction,
    actor: Actor,
    guildId: string,
  ): object | undefined {
    const match = DM_ID.exec(i.data?.custom_id ?? "");
    // Go Back on the confirmation reopens the form, as Reserve does; it has its own action so its emoji is its own.
    const action =
      match?.[3] === "revise-hollow" ? "reserve" : (match?.[3] ?? "");
    if (
      !["reserve", "reserve-submit", "reserve-confirm", "cancel"].includes(
        action,
      )
    )
      return undefined;
    const core = { storage: this.ctx.storage };
    if (teamBroken(core) || !teamOn(core)) return undefined;
    // An offer's Reserve is a booking: refused while Sharpening is off, with the web app as its control.
    if (!this.sharpeningOn()) return privateReply(SHARPENING_OFF, dmRows());
    const sql = this.ctx.storage.sql;
    if (action === "cancel") {
      const config = this.config(match?.[2] ?? "");
      if (!config || config.guildId !== guildId)
        throw new InputError("This session is no longer available.");
      return runMutation(
        this.ctx.storage,
        "mutations",
        `tm-int:${i.id}`,
        () => {
          this.cancel(config, actor.id);
          return {
            type: 7,
            data: {
              flags: ((i.message?.flags ?? 0) & ~64) | COMPONENTS_V2,
              components: cancelledInDm(
                i.message?.components ?? [],
                sql,
                config.id,
              ),
            },
          };
        },
      );
    }
    // A redelivered submit replays its first answer, even once the offer it closed is over.
    const replay = sql
      .exec<{ result: string }>(
        "SELECT result FROM mutations WHERE id = ?",
        `tm-int:${i.id}`,
      )
      .toArray()[0];
    if (replay) return JSON.parse(replay.result);
    const confirming = action === "reserve-confirm";
    const pending = confirming
      ? sql
          .exec<{
            user_id: string;
            session_id: string;
            hollow_id: string;
            current_confirmation: string | null;
            expires_at: number;
          }>("SELECT * FROM pending_bookings WHERE id = ?", match?.[2] ?? "")
          .toArray()[0]
      : undefined;
    if (
      confirming &&
      (!pending ||
        pending.user_id !== actor.id ||
        pending.expires_at <= Date.now())
    )
      throw new InputError(
        "That confirmation expired. Reserve again.",
        undefined,
        "Confirmation expired",
      );
    const sessionId = pending?.session_id ?? match?.[2] ?? "";
    const config = this.config(sessionId);
    // The offer is the presser's own: a forwarded or guessed id finds none of theirs.
    if (
      !config ||
      config.guildId !== guildId ||
      !sql
        .exec(
          "SELECT 1 FROM sharpen_offers WHERE session_id = ? AND user_id = ? AND outcome IS NULL",
          sessionId,
          actor.id,
        )
        .toArray().length
    )
      return offerEnded(sql, sessionId, actor.id, true);
    // Only a press on the offer message itself says where the offer is; a confirmation or Go Back is another message.
    const onOffer = hasOffer(i.message?.components ?? [], sessionId);
    if (onOffer && i.message?.id && i.channel_id)
      recordOfferMessage(sql, sessionId, actor.id, i.channel_id, i.message.id);
    try {
      return this.dmReserveOpen(
        i,
        actor,
        guildId,
        config,
        sessionId,
        action,
        match?.[2] ?? "",
        pending,
        confirming,
        onOffer,
      );
    } catch (error) {
      const full = this.fullOffer(i, actor, sessionId, error, true);
      if (!full) throw error;
      return { type: 7, data: full };
    }
  }
  private dmReserveOpen(
    i: Interaction,
    actor: Actor,
    guildId: string,
    config: SessionConfig,
    sessionId: string,
    action: string,
    pendingId: string,
    pending:
      | { hollow_id: string; current_confirmation: string | null }
      | undefined,
    confirming: boolean,
    onOffer: boolean,
  ): object {
    const sql = this.ctx.storage.sql;
    const here = `tm:dm:${guildId}:${sessionId}`;
    const profile = this.profiles.read(actor.id);
    this.canBook(config, actor, false);
    if (!profile.registered_at)
      throw new InputError("Open Sharpen to finish your profile.");
    if (action === "reserve")
      return hollowModal(
        `${here}:reserve-submit`,
        "Reserve slot",
        this.stock(),
        "book",
        profile.preferred_hollow ?? undefined,
        profile.current_hollow,
      );
    return runMutation(this.ctx.storage, "mutations", `tm-int:${i.id}`, () => {
      const finish = (message: Message) => {
        // The offer message itself was replaced; otherwise the tick edits it.
        if (onOffer)
          sql.exec(
            "UPDATE offer_messages SET edited_at = ? WHERE session_id = ? AND user_id = ?",
            Math.floor(Date.now() / 1000),
            sessionId,
            actor.id,
          );
        return {
          type: 7,
          data: confirming
            ? message
            : this.inOffer(i, sessionId, actor.id, message, true),
        };
      };
      if (pending) {
        this.reserve(
          config,
          actor,
          pending.hollow_id,
          pending.current_confirmation ?? undefined,
          true,
          false,
        );
        sql.exec("DELETE FROM pending_bookings WHERE id = ?", pendingId);
        return finish(reservedMessage(sql, sessionId, actor.id, true));
      }
      const hollow = modalValue(i, "hollow")?.values?.[0] ?? "";
      const current = modalValue(i, "current_hollow")?.values?.[0];
      if (!this.stock().some((h) => h.id === hollow && bookable(h)))
        throw new InputError("Choose an available hollow.");
      const baseline = profile.current_hollow ?? reportedCut(current, hollow);
      if (baseline !== hollow) {
        sql.exec(
          "INSERT INTO pending_bookings VALUES (?, ?, ?, ?, ?, ?)",
          i.id,
          actor.id,
          sessionId,
          hollow,
          current ?? null,
          Date.now() + TOKEN_MS,
        );
        return {
          type: 4,
          data: richMessage(
            "Confirm hollow change",
            [
              `${baseline ? hollowWords(baseline) : "Hollow on skates unknown"} ${textEmoji("next")} ${hollowWords(hollow)}`,
              HOLLOW_CHANGE_DETAIL,
            ],
            [
              {
                type: 1,
                components: [
                  {
                    type: 2,
                    style: 1,
                    label: "Confirm reservation",
                    custom_id: `tm:dm:${guildId}:${i.id}:reserve-confirm`,
                  },
                  {
                    type: 2,
                    style: 2,
                    label: "Go back",
                    custom_id: `${here}:revise-hollow`,
                  },
                ],
              },
            ],
          ),
        };
      }
      this.reserve(config, actor, hollow, current, false, false);
      return finish(reservedMessage(sql, sessionId, actor.id, true));
    });
  }
  /**
   * A Reserve Slot submit that finds the session full ends the member's own
   * offer as expired (8.10) and answers with the offer swapped for Session full.
   * Undefined when the refusal is anything else.
   */
  private fullOffer(
    i: Interaction,
    actor: Actor,
    sessionId: string,
    error: unknown,
    dm: boolean,
  ): Message | undefined {
    if (
      !(error instanceof InputError) ||
      error.message !== "This session is full."
    )
      return undefined;
    const sql = this.ctx.storage.sql;
    const open = sql
      .exec<{ session_id: string; user_id: string }>(
        "SELECT session_id, user_id FROM sharpen_offers WHERE session_id = ? AND user_id = ? AND outcome IS NULL",
        sessionId,
        actor.id,
      )
      .toArray();
    if (!open.length) return undefined;
    endOffers(sql, open, "expired");
    const components = i.message?.components ?? [];
    if (hasOffer(components, sessionId))
      sql.exec(
        "UPDATE offer_messages SET edited_at = ? WHERE session_id = ? AND user_id = ?",
        Math.floor(Date.now() / 1000),
        sessionId,
        actor.id,
      );
    return {
      flags: ((i.message?.flags ?? 0) & ~64) | COMPONENTS_V2,
      components: swapOffer(components, sql, sessionId, actor.id, "full", dm),
    } as Message;
  }
  private canBook(
    config: SessionConfig,
    actor: Actor,
    replacing = false,
  ): void {
    if (sessionStatus(config) === "complete")
      throw new InputError(
        "Session complete. Reservations are closed.",
        undefined,
        "Session over",
      );
    const everyone = this.serverIdOrNull() ?? "";
    if (
      config.bookingRoleId &&
      config.bookingRoleId !== everyone &&
      !actor.roles.includes(config.bookingRoleId)
    )
      throw new InputError(
        `Booking is restricted to <@&${config.bookingRoleId}>.`,
        undefined,
        says("role_only", { role: config.bookingRoleId }),
      );
    const now = Math.floor(Date.now() / 1000);
    if (phase(config, now) === "closed")
      throw new InputError(
        "Bookings are closed for this session.",
        undefined,
        says("reserve_late", {}),
      );
    if (
      this.ctx.storage.sql
        .exec(
          "SELECT id FROM usage_log WHERE id=?",
          `event:${config.id}:${actor.id}`,
        )
        .toArray().length
    )
      throw new InputError(
        "Your sharpening for this event is already recorded.",
        undefined,
        "Already sharpened this session",
      );
    const existing = this.bookings(config.id).find(
      (r) => r.user_id === actor.id,
    );
    if (existing && !replacing)
      throw new InputError(
        `You already have slot ${existing.slot + 1}.`,
        undefined,
        `You already have slot ${existing.slot + 1}`,
      );
    if (
      phase(config, now) === "priority" &&
      config.priorityRoleId &&
      config.priorityRoleId !== everyone &&
      !actor.roles.includes(config.priorityRoleId)
    )
      throw new InputError(
        `Booking is open to <@&${config.priorityRoleId}> first. Everyone can book <t:${config.publicAt}:R>.`,
        undefined,
        `<@&${config.priorityRoleId}> reserves first · everyone <t:${config.publicAt}:R>`,
      );
    if (
      this.bookings(config.id).filter((r) => r.user_id !== actor.id).length >=
      config.capacity
    )
      throw new InputError(
        "This session is full.",
        undefined,
        says("session_full", { slots: config.capacity }),
      );
  }
  private reserve(
    config: SessionConfig,
    actor: Actor,
    hollow: string,
    currentConfirmation?: string,
    changeConfirmed = false,
    replacing = false,
  ): Message {
    this.canBook(config, actor, replacing);
    const previous = this.bookings(config.id).find(
      (r) => r.user_id === actor.id,
    );
    if (previous?.completed_at)
      throw new InputError("This sharpening is already complete.");
    const profile = this.profiles.read(actor.id);
    const baseline =
      profile.current_hollow ?? reportedCut(currentConfirmation, hollow);
    const change = baseline !== hollow;
    if (change && !changeConfirmed)
      throw new InputError("Confirm the hollow change first.");
    if (!profile.current_hollow && baseline)
      this.ctx.storage.sql.exec(
        "UPDATE profiles SET current_hollow=? WHERE discord_id=?",
        baseline,
        actor.id,
      );
    if (!this.stock().some((h) => h.id === hollow && bookable(h)))
      throw new InputError(
        "That hollow is no longer available. Reserve again.",
        undefined,
        "Hollow no longer available",
      );
    if (previous)
      this.ctx.storage.sql.exec(
        "DELETE FROM reservations WHERE session_id = ? AND user_id = ?",
        config.id,
        actor.id,
      );
    // Someone who waited as a Walk-in now has a place of their own, with one outcome to come.
    this.ctx.storage.sql.exec(
      "DELETE FROM walkins WHERE session_id = ? AND user_id = ? AND outcome IS NOT 'sharpened'",
      config.id,
      actor.id,
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM events WHERE kind = 'not-sharpened' AND session_id = ? AND user_id = ?",
      config.id,
      actor.id,
    );
    const bookings = this.bookings(config.id);
    const freeSlots = Array.from(
      { length: config.capacity },
      (_, index) => index,
    ).filter((index) => !bookings.some((r) => r.slot === index));
    const slot = change ? freeSlots.at(-1) : freeSlots[0];
    if (slot === undefined)
      throw new InputError(
        "This session is full.",
        undefined,
        says("session_full", { slots: config.capacity }),
      );
    this.ctx.storage.sql.exec(
      "INSERT INTO reservations (session_id, slot, user_id, hollow_id, hollow_change) VALUES (?, ?, ?, ?, ?)",
      config.id,
      slot,
      actor.id,
      hollow,
      Number(change),
    );
    // A change replaces the booking's event, so statistics count it once.
    if (previous)
      this.ctx.storage.sql.exec(
        "DELETE FROM events WHERE id = (SELECT MAX(id) FROM events WHERE kind = 'reserved' AND session_id = ? AND user_id = ?)",
        config.id,
        actor.id,
      );
    this.record("reserved", config, actor.id, hollow);
    closeOfferOnReservation(
      this.ctx.storage.sql,
      config,
      actor.id,
      this.settings().sharpening.offerExtra,
    );
    this.dirty(config.id);
    const time = config.startsAt + slot * (config.slotMinutes ?? 5) * 60;
    return this.hollowConfirmation(
      change
        ? this.escape(config.description)
        : `Slot ${slot + 1} · ${this.escape(config.description)}`,
      hollow,
      cancelButton(config.id),
      [
        ...(change
          ? [
              `${textEmoji("hollow_change")} ${HOLLOW_CHANGE_RULE} · ${HOLLOW_CHANGE_ORDER}`,
            ]
          : [`Starts <t:${time}:F> · <t:${time}:R>`]),
      ],
    );
  }
  private postUrl(config: SessionConfig): string | undefined {
    const post = this.ctx.storage.sql
      .exec<{ message_id: string | null }>(
        "SELECT message_id FROM posts WHERE id = ? AND active = 1",
        config.id,
      )
      .toArray()[0];
    return post?.message_id
      ? `https://discord.com/channels/${config.guildId}/${config.channelId}/${post.message_id}`
      : undefined;
  }
  private hollowConfirmation(
    title: string,
    hollow: string,
    rows: import("./protocol").MessageRows = [],
    lines: string[] = [],
  ): Message {
    return richMessage(
      title,
      [...lines, `Hollow · ${hollowWords(hollow)}`],
      rows,
      [{ url: hollowImage(hollow), description: hollowLabel(hollow) }],
    );
  }
  /** Gives a reservation's place back. */
  private release(config: SessionConfig, booking: Reservation) {
    if (booking.completed_at)
      throw new InputError("This sharpening is already complete.");
    this.ctx.storage.sql.exec(
      "DELETE FROM reservations WHERE session_id = ? AND user_id = ?",
      config.id,
      booking.user_id,
    );
    this.record("cancelled", config, booking.user_id, booking.hollow_id ?? "");
    requestOfferSweep(this.ctx.storage);
    this.dirty(config.id);
  }
  /** A sharpener or manager cancels for a player, also after the player's own cutoff. The player is told. */
  private cancelFor(config: SessionConfig, userId: string, slot: unknown) {
    this.openSession(config);
    const booking = this.reservationOf(config, userId, slot);
    this.release(config, booking);
    const at = booking.hollow_change
      ? config.startsAt
      : config.startsAt + booking.slot * (config.slotMinutes ?? 5) * 60;
    this.notify(
      `cancelled:${config.id}:${userId}:${Date.now()}`,
      userId,
      richMessage(
        `${textEmoji("cancel")} Reservation cancelled`,
        [this.escape(config.description), `Was <t:${at}:F>`],
        this.sessionLink(config),
      ),
      "dm.cancelled",
      { startsAt: at },
    );
  }
  private cancel(config: SessionConfig, userId: string): Message {
    if (
      config.cancelled ||
      Math.floor(Date.now() / 1000) >=
        (config.cancellationCloseAt ?? config.startsAt)
    )
      throw new InputError(
        "Cancellations are closed for this session.",
        undefined,
        says("cancel_late", {}),
      );
    const booking = this.bookings(config.id).find((r) => r.user_id === userId);
    if (!booking)
      throw new InputError(
        NO_RESERVATION,
        undefined,
        "No reservation for this session",
      );
    this.release(config, booking);
    return richMessage(
      `${textEmoji("cancel")} Reservation cancelled`,
      [
        this.escape(config.description),
        `Slot ${booking.slot + 1} is open again`,
      ],
      [
        {
          type: 1,
          components: [
            ...(phase(config, Math.floor(Date.now() / 1000)) === "closed"
              ? []
              : [
                  {
                    type: 2 as const,
                    style: 1 as const,
                    label: "Reserve again",
                    custom_id: `sharpen:reserve:${config.id}`,
                  },
                ]),
            {
              type: 2,
              style: 2,
              label: "View session",
              custom_id: `sharpen:view:${config.id}`,
            },
          ],
        },
      ],
    );
  }
  /** The pairs of a session with what sharpeners wrote before, for a sharpener. */
  private pairs(sessionId: string) {
    const notes = this.lastNotes(sessionId);
    const noted = <T extends Reservation | WalkIn>(pair: T): T => ({
      ...pair,
      last_note: notes.get(pair.user_id) ?? "",
    });
    return {
      bookings: this.bookings(sessionId).map(noted),
      walkIns: this.walkIns(sessionId).map(noted),
    };
  }
  /** A player's pair. Work names the player: a place can change hands while a form is open. */
  private pair(sessionId: string, playerId: string): Reservation | WalkIn {
    const { bookings, walkIns } = this.pairs(sessionId);
    const pair = [...bookings, ...walkIns].find((p) => p.user_id === playerId);
    if (!pair) throw new InputError(RESERVATION_CHANGED);
    return pair;
  }
  /** The reservation a player holds at that place. */
  private reservationOf(
    config: SessionConfig,
    playerId: unknown,
    slot: unknown,
  ): Reservation {
    const booking = this.bookings(config.id).find(
      (r) => r.user_id === playerId && r.slot === slot,
    );
    if (!booking) throw new InputError(RESERVATION_CHANGED);
    return booking;
  }
  private jobCard(config: SessionConfig, actor: Actor): Message {
    const { bookings, walkIns } = this.pairs(config.id);
    return managementMessage(
      config,
      bookings,
      isOperator(actor, this.settings(), this.sharpeningOn()),
      undefined,
      walkIns,
    );
  }
  private completionForm(config: SessionConfig, pair: Reservation | WalkIn) {
    return completionModal(
      config.id,
      pair.user_id,
      pair.hollow_change
        ? HOLLOW_CHANGE_PASSES
        : this.settings().cyclesPerBlade,
      pair.hollow_id,
      this.ctx.storage.kv.get<number>("equipment-epoch") ?? 0,
      pair,
    );
  }
  /** Settles one pair from Discord, reservation or Walk-in, and shows its receipt. */
  private finishPair(
    config: SessionConfig,
    playerId: string,
    actorId: string,
    work: Parameters<Workshop["settleWalkIn"]>[3],
  ): Message {
    const pair = this.pair(config.id, playerId);
    if (!("slot" in pair)) {
      if (pair.completed_at)
        throw new InputError("This Walk-in is already recorded.");
      this.settleWalkIn(config, pair.user_id, actorId, work);
    } else
      this.complete(
        config,
        pair,
        actorId,
        work.cycles,
        work.hollow,
        work.pairs,
        work.note,
        work.confirmed,
      );
    return this.completionResult(config, playerId);
  }
  private completionResult(config: SessionConfig, playerId: string): Message {
    const booking = this.pair(config.id, playerId);
    const skipped = booking.outcome === "not-sharpened";
    const requested = booking.hollow_id ?? "";
    const actual = booking.actual_hollow_id ?? requested;
    return richMessage(
      `${textEmoji(skipped ? "skipped" : "complete")} ${skipped ? "Not sharpened" : "Sharpening confirmed"}`,
      [
        `<@${booking.user_id}> · ${this.escape(config.description)}`,
        actual === requested
          ? hollowWords(actual)
          : `From ${hollowSize(requested)} ${textEmoji("next")} ${hollowWords(actual)}`,
        skipped
          ? "No ring life used."
          : passesPerBlade(booking.actual_cycles_per_blade ?? 0),
        ...(booking
          ? sharpenerNotes({ confirmation_note: booking.confirmation_note })
          : []),
      ],
      [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 2,
              label: "Manage session",
              custom_id: `sharpen:manage:${config.id}`,
            },
            {
              type: 2,
              style: 2,
              label: "View ring",
              custom_id: `hollows:ring:${actual}`,
            },
            ...(booking.completed_at
              ? [
                  {
                    type: 2 as const,
                    style: 2 as const,
                    label: "Undo",
                    custom_id: `sharpen:undo:${config.id}:${booking.user_id}:${booking.completed_at}`,
                  },
                ]
              : []),
          ],
        },
      ],
      [{ url: hollowImage(actual), description: hollowLabel(actual) }],
    );
  }
  private complete(
    config: SessionConfig,
    pair: Pick<Reservation, "user_id" | "slot">,
    actorId: string,
    cyclesPerBlade = this.settings().cyclesPerBlade,
    actualHollow?: string,
    reportedPairs = 1,
    note?: unknown,
    hollowChangeConfirmed = false,
  ): number {
    if (config.cancelled) throw new InputError("Choose an active reservation.");
    const booking = this.reservationOf(config, pair.user_id, pair.slot);
    if (booking.completed_at)
      throw new InputError("This reservation is already recorded.");
    const hollow = actualHollow ?? booking.hollow_id ?? "";
    if (
      !Number.isInteger(reportedPairs) ||
      reportedPairs < 0 ||
      reportedPairs > 20
    )
      throw new InputError("Choose sharpened or not sharpened.");
    // Previously issued forms and pending confirmations can report multiple pairs.
    const pairs = reportedPairs === 0 ? 0 : 1;
    const saved = this.shiftNote(note) ?? booking.confirmation_note ?? "";
    if (
      pairs &&
      (!HOLLOW_CATALOG.some((entry) => entry.id === hollow) ||
        !Number.isInteger(cyclesPerBlade) ||
        cyclesPerBlade < 1 ||
        cyclesPerBlade > 20)
    )
      throw new InputError(
        `Choose an actual hollow and 1–20 ${PASSES} per blade.`,
      );
    if (pairs) {
      if (booking.hollow_change && cyclesPerBlade < 10)
        throw new InputError(HOLLOW_CHANGE_NEEDS);
      this.hollowChange(
        booking.hollow_id ?? null,
        hollow,
        cyclesPerBlade,
        hollowChangeConfirmed,
      );
    }
    const completedAt = Date.now();
    this.ctx.storage.sql.exec(
      "UPDATE reservations SET completed_at = ?, actual_hollow_id = ?, actual_pairs = ?, actual_cycles_per_blade = ?, confirmed_by = ?, confirmation_note = ?, outcome = ?, prior_hollow = ?, prior_known = ? WHERE session_id = ? AND slot = ?",
      completedAt,
      pairs ? hollow : null,
      pairs,
      pairs ? cyclesPerBlade : 0,
      actorId,
      saved,
      pairs ? "sharpened" : "not-sharpened",
      pairs ? this.profiles.read(booking.user_id).current_hollow : null,
      pairs ? 1 : 0,
      config.id,
      booking.slot,
    );
    if (pairs)
      this.logUsage(
        `booking:${config.id}:${booking.user_id}`,
        hollow,
        pairs,
        actorId,
        cyclesPerBlade,
        undefined,
        booking.first_completed_at ?? undefined,
      );
    this.record(
      pairs ? "completed" : "not-sharpened",
      config,
      booking.user_id,
      pairs ? hollow : (booking.hollow_id ?? ""),
    );
    if (pairs) this.recordCut(booking.user_id, hollow);
    this.dirty(config.id);
    withdrawSettledNotices(this.ctx.storage, config.id, booking.user_id);
    this.notify(
      settledNoticeId(config.id, booking.user_id, completedAt),
      booking.user_id,
      richMessage(
        pairs
          ? `${textEmoji("complete")} Skates sharpened`
          : `${textEmoji("skipped")} Not sharpened`,
        [
          `${this.escape(config.description)} · Held <t:${config.startsAt}:f>`,
          ...(pairs ? [`Hollow · ${hollowWords(hollow)}`] : []),
        ],
        this.sessionLink(config),
        pairs
          ? [{ url: hollowImage(hollow), description: hollowLabel(hollow) }]
          : [],
      ),
      "dm.sharpened",
      { at: completedAt + SETTLED_NOTICE_DELAY_MS, startsAt: null },
    );
    return completedAt;
  }
  /** What a sharpener wrote for the next one; undefined when the request carries no note. */
  private shiftNote(note: unknown): string | undefined {
    if (note === undefined) return undefined;
    if (typeof note !== "string" || note.length > 200)
      throw new InputError("Keep the note under 200 characters.");
    return note.trim();
  }
  private sessionLink(config: SessionConfig): MessageRows {
    return this.noticeLink(
      "Open session",
      this.postUrl(config) ??
        `https://discord.com/channels/${config.guildId}/${config.channelId}`,
      "calendar",
    );
  }
  private hollowChange(
    original: string | null,
    hollow: string,
    cycles: number,
    confirmed: boolean,
  ) {
    if ((!original || original !== hollow) && (!confirmed || cycles < 10))
      throw new InputError(HOLLOW_CHANGE_NEEDS);
  }
  private close(config: SessionConfig): void {
    if (config.cancelled) return;
    if (sessionStatus(config) === "complete")
      throw new InputError("This session is complete.");
    for (const booking of this.bookings(config.id).filter(
      (r) => !r.completed_at,
    ))
      this.record(
        "cancelled",
        config,
        booking.user_id,
        booking.hollow_id ?? "",
      );
    this.ctx.storage.sql.exec(
      "DELETE FROM reservations WHERE session_id = ? AND completed_at IS NULL",
      config.id,
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM walkins WHERE session_id = ? AND completed_at IS NULL",
      config.id,
    );
    config.cancelled = true;
    this.save(config);
    withdrawSessionOffers(this.ctx.storage.sql, config.id);
    requestOfferSweep(this.ctx.storage);
    this.dirty(config.id);
    this.ctx.storage.sql.exec(
      "UPDATE posts SET active = 0 WHERE id = ? AND message_id IS NULL",
      config.id,
    );
  }
  private setInventory(ids: unknown): void {
    this.changeEquipment("inventory", { ids });
    this.dirtyPanels();
  }
  private logUsage(
    id: string,
    hollow: string,
    uses: number,
    actorId: string,
    cyclesPerBlade = this.settings().cyclesPerBlade,
    expectedGeneration?: unknown,
    /** When a corrected pair was first recorded; new work has none. */
    firstAt?: number,
  ): void {
    if (
      !HOLLOW_CATALOG.some((h) => h.id === hollow) ||
      !Number.isInteger(uses) ||
      uses < 1 ||
      uses > 10000 ||
      !Number.isInteger(cyclesPerBlade) ||
      cyclesPerBlade < 1 ||
      cyclesPerBlade > 20
    )
      throw new InputError("Choose a hollow and 1–10000 pairs.");
    const currentRing = this.stock().find((h) => h.id === hollow);
    if (!currentRing) throw new InputError("Unknown hollow.");
    if (
      expectedGeneration !== undefined &&
      currentRing.generation !== expectedGeneration
    )
      throw new InputError("This ring was replaced.", "generation");
    const cycles = ringCycles(cyclesPerBlade, uses);
    const at = firstAt ?? Date.now();
    const generation =
      firstAt === undefined
        ? currentRing.generation
        : this.ringGenerationAt(currentRing, firstAt);
    const inserted = this.ctx.storage.sql
      .exec(
        "INSERT OR IGNORE INTO usage_log (id, hollow_id, uses, actor_id, created_at, cycles, generation, pool_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
        id,
        hollow,
        uses,
        actorId,
        at,
        cycles,
        generation,
        this.equipmentId(),
      )
      .toArray();
    if (inserted.length) {
      this.changeEquipment(
        "usage",
        {
          hollow,
          uses,
          cycles:
            firstAt !== undefined &&
            this.ringReadSince(hollow, generation, firstAt)
              ? 0
              : cycles,
          generation,
          at: firstAt,
        },
        `usage:${id}:${crypto.randomUUID()}`,
      );
    }
    this.dirtyPanels();
  }
  private requestRows(userId?: string): RequestRow[] {
    return this.ctx.storage.sql
      .exec<RequestRow>(
        "SELECT requests.*, COALESCE(members.name, requests.user_id) AS name FROM requests LEFT JOIN members ON members.id = requests.user_id WHERE (? IS NULL OR requests.user_id = ?) ORDER BY created_at DESC LIMIT 200",
        userId ?? null,
        userId ?? null,
      )
      .toArray();
  }
  /**
   * The number each Discord account wears, and C or A where any team of the server makes it one.
   * Someone with no profile has neither. For operator reads only.
   */
  private plates(userIds: string[]) {
    const sql = this.ctx.storage.sql;
    const { captainRoleId, alternateRoleId } = this.settings();
    // No team ranks anyone while Team management is off. The team tables are
    // absent while that module could not migrate.
    const teams =
      teamOn({ storage: this.ctx.storage }) &&
      sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'teams'").toArray()
        .length
        ? sql
            .exec<{ id: string }>(
              "SELECT id FROM teams WHERE archived_at IS NULL",
            )
            .toArray()
        : [];
    // Only a rank role or a set rank can make a letter. Both are read once
    // here, so everybody else costs no rank read.
    const set = new Set(
      teams.length &&
        sql
          .exec(
            "SELECT 1 FROM sqlite_master WHERE name = 'team_rank_overrides'",
          )
          .toArray().length
        ? sql
            .exec<{ person_id: string }>(
              "SELECT person_id FROM team_rank_overrides WHERE rank <> 'player'",
            )
            .toArray()
            .map((row) => row.person_id)
        : [],
    );
    const leading = [captainRoleId, alternateRoleId].filter(Boolean);
    const onRoster = leagueRoster(sql);
    return new Map(
      [...new Set(userIds)].map((userId) => {
        const worn = sql
          .exec<{ person_id: string; number: string; roles: string }>(
            "SELECT p.id AS person_id, p.number, f.roles FROM profiles f JOIN people p ON p.id = f.person_id WHERE f.discord_id = ?",
            userId,
          )
          .toArray()[0];
        const held = worn ? (JSON.parse(worn.roles) as string[]) : [];
        const ranks =
          worn &&
          (set.has(worn.person_id) || leading.some((id) => held.includes(id)))
            ? teams.map((team) =>
                effectiveRank(
                  sql,
                  { captainRoleId, alternateRoleId },
                  worn.person_id,
                  team.id,
                  held,
                  onRoster,
                ),
              )
            : [];
        const letter: "C" | "A" | undefined = ranks.includes("captain")
          ? "C"
          : ranks.includes("alternate")
            ? "A"
            : undefined;
        return [userId, { number: worn?.number ?? "", letter }];
      }),
    );
  }
  private replaceRing(
    hollow: string,
    actorId: string,
    expectedGeneration: number,
    equipmentEpoch: unknown,
  ): void {
    this.checkEquipmentEpoch(equipmentEpoch);
    const ring = this.stock().find((h) => h.id === hollow);
    if (!ring) throw new InputError("Unknown hollow.");
    if (ring.generation !== expectedGeneration)
      throw new InputError("This ring was replaced.", "generation");
    this.changeEquipment(
      "replace",
      { hollow, generation: ring.generation, actorId, at: Date.now() },
      `replace:${this.equipmentId()}:${hollow}:${ring.generation}`,
    );
    this.dirtyPanels();
  }
  private checkEquipmentEpoch(epoch: unknown = 0) {
    // An earlier form with no epoch can only belong to the original equipment.
    if (epoch !== this.equipmentEpoch())
      throw new InputError(
        "The equipment pool changed.",
        "equipmentEpoch",
        "The equipment pool changed. Open the rings list again.",
      );
  }
  private adjustRing(
    hollow: string,
    remaining: number,
    actorId: string,
    requestId: string,
    generation: unknown,
    equipmentEpoch: unknown,
  ): void {
    this.checkEquipmentEpoch(equipmentEpoch);
    const ring = this.stock().find((h) => h.id === hollow);
    if (ring && generation !== ring.generation)
      throw new InputError("This ring was replaced.", "generation");
    if (
      !ring ||
      !Number.isInteger(remaining) ||
      remaining < 0 ||
      remaining > ring.cycle_capacity
    )
      throw new InputError("Enter a valid number of cycles left.");
    this.changeEquipment(
      "remaining",
      { hollow, remaining, generation: ring.generation, actorId },
      `remaining:${requestId}`,
    );
    this.ctx.storage.sql.exec(
      "INSERT INTO ring_adjustments VALUES (?, ?, ?, ?, ?, ?)",
      requestId,
      hollow,
      ring.generation,
      remaining,
      actorId,
      Date.now(),
    );
    this.dirtyPanels();
  }
  // Private cards update where they stand; anything else opens a new private message.
  private respond(i: Interaction, response: Message): object {
    this.queue(i, response);
    if (!onPrivate(i)) return deferredPrivate;
    this.ctx.storage.sql.exec(
      "UPDATE replies SET in_place = 1 WHERE id = ?",
      i.id,
    );
    return { type: 6 };
  }
  private queue(i: Interaction, response: Message): object {
    this.ctx.storage.sql.exec(
      "INSERT INTO replies (id, application_id, token, response, expires_at, next_attempt) VALUES (?, ?, ?, ?, ?, ?)",
      i.id,
      i.application_id,
      i.token,
      JSON.stringify(response),
      Date.now() + TOKEN_MS,
      Date.now() + 1000,
    );
    return deferredPrivate;
  }
  private addPost(
    id: string,
    kind: string,
    channel: string,
    publishAt: number,
    original?: Interaction,
    pin = false,
  ): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO posts (id, kind, channel_id, original, expires_at, publish_at, next_attempt, pin) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET channel_id = excluded.channel_id, message_id = CASE WHEN posts.active = 0 THEN NULL ELSE posts.message_id END, original = excluded.original, expires_at = excluded.expires_at, publish_at = excluded.publish_at, next_attempt = excluded.next_attempt, active = 1, pin = excluded.pin, revision = posts.revision + 1",
      id,
      kind,
      channel,
      original
        ? JSON.stringify({
            applicationId: original.application_id,
            token: original.token,
          })
        : null,
      Date.now() + TOKEN_MS,
      publishAt * 1000,
      Math.max(Date.now() + 1000, publishAt * 1000),
      Number(pin),
    );
  }

  async authorized(actor: Actor): Promise<boolean> {
    const operator = isOperator(actor, this.settings(), this.sharpeningOn());
    if (!operator) this.rosterOperators.delete(actor.id);
    return operator;
  }
  // "organizer": may schedule without running equipment.
  async access(actor: Actor) {
    const settings = this.settings();
    if (isOperator(actor, settings, this.sharpeningOn())) return "operator";
    this.rosterOperators.delete(actor.id);
    if (!canSchedule(actor, settings, this.sharpeningOn())) return null;
    return "organizer";
  }
  async accessTiers(actor: Actor): Promise<Access> {
    const access = computeAccess(actor, this.settings(), this.sharpeningOn());
    // A server list refresh must still stop live roster polling on role loss.
    if (!access.sharpener) this.rosterOperators.delete(actor.id);
    return access;
  }
  /** Derive the product, role and private progress key from the same live
   * membership on reads and writes. A step cannot supply its own storage key. */
  private tourAccess(
    actor: Actor,
    list: readonly TourDescriptor[],
    {
      surface,
      team,
      game,
    }: { surface?: unknown; team?: unknown; game?: unknown },
  ) {
    const settings = this.settings();
    const modules = this.enabledModules();
    const access = computeAccess(actor, settings, modules.has("sharpening"));
    const ranks = new Set<TourRank>(["member"]);
    if (access.administrator) ranks.add("administrator");
    if (access.manager) ranks.add("manager");
    if (access.sharpener) ranks.add("sharpener");
    if (access.organizer) ranks.add("scheduler");
    const sql = this.ctx.storage.sql;
    let rally = false;
    let scope: string | undefined;
    let gameScope: string | undefined;
    if (surface === "player") {
      const personId = savedRegistration(sql, actor.id)?.person_id;
      scope = JSON.stringify(["player", personId ?? null]);
      if (
        personId &&
        modules.has("team") &&
        typeof game === "string" &&
        list.some((tour) => tour.gameTeam)
      ) {
        // Apply the same roster and guest rules as the player's game view.
        // An invitation is valid only during its current reply window.
        const ctx = {
          core: this.leagueCore(),
          sql,
          actorId: actor.id,
          actorName: actor.name,
          personId,
          rank: this.teamGamesWho(actor).rank,
          now: Math.floor(Date.now() / 1000),
          zone: settings.timeZone,
        };
        const selected = gamesOf(
          ctx,
          { teams: playerTeams(ctx), includeSubAsks: true },
          "games.id = ? AND games.status = 'scheduled' AND games.starts_at > ?",
          game,
          ctx.now,
        )[0];
        if (
          selected &&
          (!selected.guest ||
            (selected.guest.state === "asked" &&
              selected.guest.until > ctx.now))
        )
          gameScope = JSON.stringify(["player", personId, selected.team_id]);
      }
    }
    if (
      (surface === "gameday" || surface === undefined) &&
      modules.has("team")
    ) {
      const who = this.teamGamesWho(actor);
      const available = gamedayTeams(
        sql,
        { rank: who.rank, manager: who.access.manager },
        "all",
      );
      if (surface === "gameday") {
        if (typeof team === "string" && available.includes(team)) {
          scope = JSON.stringify(["gameday", team]);
          rally = true;
          const rank = who.rank(team);
          if (rank === "captain" || rank === "alternate") ranks.add(rank);
        }
      } else {
        // Earlier callers have no product or selected team. Their original
        // overview IDs keep their progress and their original access rules.
        rally = available.length > 0;
        if (access.captain) ranks.add("captain");
        if (access.alternate) ranks.add("alternate");
        for (const id of available) {
          const rank = who.rank(id);
          if (rank === "captain" || rank === "alternate") ranks.add(rank);
        }
      }
    }
    const eligible = toursFor(list, { modules, ranks }).filter((tour) => {
      if (tour.gameTeam && !gameScope) return false;
      if (tour.surface === "gameday" && !rally) return false;
      if (tour.surface === "sharpening" && !access.sharpener) return false;
      if (surface === undefined)
        return !tour.surface || (tour.surface === "gameday" && tour.overview);
      return (tour.surface ?? "dashboard") === surface;
    });
    return { eligible, scope, gameScope };
  }
  /** The caller's progress on just the tours they can still open. */
  async tours(
    actor: Actor,
    list: readonly TourDescriptor[] = KNOWN_TOURS,
    context: { surface?: string; team?: string; game?: string } = {},
  ) {
    const { eligible, scope, gameScope } = this.tourAccess(
      actor,
      list,
      context,
    );
    return {
      progress: readTourProgress(
        this.ctx.storage.sql,
        actor.id,
        eligible,
        (tour) => (tour.gameTeam ? gameScope : scope),
      ),
      available: eligible
        .filter((tour) => tour.id !== DEMO_TOUR.id)
        .map((tour) => tour.id),
      ...(scope && eligible.length ? { scope } : {}),
      ...(gameScope && eligible.some((tour) => tour.gameTeam)
        ? { gameScope }
        : {}),
    };
  }
  /** A repeat changes nothing. Check the current grant inside the transaction before saving. */
  async submitTour(
    actor: Actor,
    payload: Record<string, unknown>,
  ): Promise<{ error: string } | { result: object }> {
    if (!isMutationId(payload.requestId)) return { error: REQUEST_OUT_OF_DATE };
    try {
      return {
        result: this.ctx.storage.transactionSync(() => {
          const tour = tourById(payload.tour);
          if (!tour) throw new InputError("That tour isn’t available.");
          const access = this.tourAccess(actor, [tour], payload);
          const { eligible } = access;
          const scope = tour.gameTeam ? access.gameScope : access.scope;
          if (!eligible.length && tour.surface === "gameday")
            throw new InputError(`${CA_ONLY}.`);
          if (scope !== payload.scope || !eligible.length)
            throw new InputError("That tour isn’t available.");
          return writeTourProgress(
            this.ctx.storage.sql,
            actor.id,
            payload,
            Date.now(),
            eligible,
            scope,
          );
        }),
      };
    } catch (error) {
      if (error instanceof InputError) return { error: error.message };
      throw error;
    }
  }
  /** The apps this person may open here and the line the launcher shows for each; from the live actor. */
  async apps(actor: Actor, lines = false): Promise<AppGrants> {
    const toFix = lines ? await this.toFix(actor) : 0;
    return { apps: this.appAccess(actor, { brief: !lines, toFix }).apps };
  }
  /** A live member's own sweater. A visit must never create a profile. */
  signInIdentity(actor: Pick<Actor, "id" | "name"> & { roles?: string[] }) {
    return ownPlayerIdentity(
      this.ctx.storage.sql,
      actor,
      this.enabledModules().has("team"),
    );
  }
  private appAccess(actor: Actor, lines: { brief: boolean; toFix?: number }) {
    const settings = this.settings();
    const modules = this.enabledModules();
    const access = computeAccess(actor, settings, this.sharpeningOn());
    const { apps } = this.ctx.storage.transactionSync(() => {
      // A rank is read from the person's profile, so a Captain who has none yet gets one.
      if (modules.has("team")) this.profiles.ensure(actor);
      return appGrants({
        sql: this.ctx.storage.sql,
        settings,
        actor,
        access,
        modules,
        now: Math.floor(Date.now() / 1000),
        ...lines,
      });
    });
    return { apps, access, modules };
  }
  // What the schedule form needs, and nothing else an operator sees.
  async schedulingView(actor: Actor) {
    const settings = this.settings();
    if (!canSchedule(actor, settings, this.sharpeningOn()))
      throw new InputError(SCHEDULE_REFUSED);
    return {
      schedulingOnly: true,
      settings: {
        timeZone: settings.timeZone,
        maxSlots: settings.maxSlots,
        slotMinutes: settings.slotMinutes,
        bookingCloseMinutes: settings.bookingCloseMinutes,
        announcementChannelId: settings.announcementChannelId,
        announcementDaysBefore: settings.announcementDaysBefore,
        priorityRoleId: settings.priorityRoleId,
      },
      actor: { id: actor.id, name: actor.name, avatar: actor.avatar },
      hollows: [],
      sessions: [],
      requests: [],
      panels: [],
      people: [],
      ringHistory: [],
      stats: {
        reservations: 0,
        cancellations: 0,
        completed: 0,
        ringUses: 0,
        lowRings: 0,
      },
    };
  }
  // Session directory instance only: see SignIns.
  // Share overlapping reads in this session shard. Never retain completed
  // checks: the next read must see a removed role or revoked membership.
  private readonly memberReads = new Map<
    string,
    ReturnType<typeof guildStanding>
  >();
  async readGuildActor(
    userId: string,
    guildId: string,
    audience?: "activity" | "review",
  ) {
    const key = `${guildId}:${userId}:${audience ?? ""}`;
    const pending = this.memberReads.get(key);
    if (pending) return pending;
    const lookup = guildStanding({ id: userId, audience }, guildId, this.env);
    this.memberReads.set(key, lookup);
    try {
      return await lookup;
    } finally {
      this.memberReads.delete(key);
    }
  }
  // Reject a misrouted approval before even creating the sign-in table
  // in a server or another session directory.
  private nativeDirectory(key: string) {
    if (
      !/^[0-9a-f]{64}$/.test(key) ||
      this.ctx.id.name !== sessionDirectory(key)
    )
      throw new InputError("Unknown action.");
    return new SignIns(this.ctx.storage.sql);
  }
  saveNativeApproval(key: string, sealed: string) {
    this.nativeDirectory(key).saveNative(key, sealed);
  }
  takeNativeApproval(key: string) {
    return this.nativeDirectory(key).takeNative(key);
  }
  saveLinkTicket(key: string, value: string, expiresAt: number) {
    this.nativeDirectory(key).saveLink(key, value, expiresAt);
  }
  takeLinkTicket(key: string) {
    return this.nativeDirectory(key).takeLink(key);
  }
  claimSignInHandoff(key: string, expires: number) {
    return new SignIns(this.ctx.storage.sql).claimHandoff(key, expires);
  }
  async sessionServers(key: string, scope: string) {
    return new SignIns(this.ctx.storage.sql).servers(key, scope);
  }
  // Lookup budget instance only: see lookupBudget.
  claimListing(person: string) {
    return new SignIns(this.ctx.storage.sql).claimListing(person);
  }
  takeLookup(person: string, guild: string | null, units: number) {
    return new SignIns(this.ctx.storage.sql).takeLookup(person, guild, units);
  }
  settleLookup(
    person: string,
    guild: string,
    outcome: "member" | "refused" | "unknown",
  ) {
    new SignIns(this.ctx.storage.sql).settleLookup(person, guild, outcome);
  }
  lookupAbsent(person: string, guilds: string[]) {
    return new SignIns(this.ctx.storage.sql).absent(person, guilds);
  }
  rememberAbsent(person: string, guilds: string[]) {
    new SignIns(this.ctx.storage.sql).rememberAbsent(person, guilds);
  }
  async rememberSessionServers(
    key: string,
    scope: string,
    servers: KeptServers,
  ) {
    new SignIns(this.ctx.storage.sql).remember(key, scope, servers);
  }
  async forgetSessionServers(key: string) {
    new SignIns(this.ctx.storage.sql).forget(key);
  }

  private officeScope(actor: Actor) {
    const settings = this.settings();
    const active = this.enabledModules();
    const on = enabledModules(modulesOf(this.ctx.storage));
    const available = {
      enabledModules: on.filter((id) => active.has(id)),
    };
    const access = computeAccess(
      actor,
      settings,
      moduleOn(available, "sharpening"),
    );
    const allowed = officeAccess({ ...staffGrants(access), ...available });
    return { settings, access, on, available, allowed };
  }
  private lowRingCount(settings: Settings) {
    return this.stock().filter(
      (h) =>
        h.enabled &&
        ringStatus(
          h.cycle_capacity - h.cycles_used,
          h.cycle_capacity,
          settings.lowRingPercent,
        ),
    ).length;
  }
  /** What the office's home and its count are both read from: low rings only after a fresh read of the pool. */
  private async officeRead(actor: Actor) {
    let scope = this.officeScope(actor);
    let lowRings: number | null = null;
    if (scope.allowed.sharpening && !this.suspended()) {
      // A shared pool can change elsewhere. A failed refresh must not turn
      // the last cached measurement into an all-clear, or hide other totals.
      const refreshed = await this.syncEquipment().then(
        () => true,
        () => false,
      );
      scope = this.officeScope(actor);
      if (refreshed && scope.allowed.sharpening && !this.suspended())
        lowRings = this.lowRingCount(scope.settings);
    }
    return { scope, lowRings };
  }
  /** How many things the office's home lists under Needs attention. */
  private async toFix(actor: Actor) {
    try {
      // Without a dashboard there is no home, and nothing to read for one.
      if (!this.officeScope(actor).allowed.home) return 0;
      const { scope, lowRings } = await this.officeRead(actor);
      if (!scope.allowed.home) return 0;
      const counts = officeCounts(this.slotCore(), scope, lowRings);
      return Object.values(officeAttention(counts)).reduce((a, b) => a + b, 0);
    } catch (error) {
      // A count that cannot be read never takes the app away.
      console.error(
        JSON.stringify({ event: "office_count_failed", error: String(error) }),
      );
      return 0;
    }
  }
  async officeHome(actor: Actor) {
    const { scope, lowRings } = await this.officeRead(actor);
    return officeSummary(this.slotCore(), scope, lowRings);
  }
  async syncHistory(actor: Actor) {
    this.requireManager(actor);
    const enabled = this.enabledModules();
    const sources = await syncHistory(
      this.ctx.storage,
      this.env,
      enabled.has("team"),
      enabled.has("stick-puck"),
    );
    // A feed read can yield to a role change or module shutdown.
    this.requireManager(actor);
    const current = this.enabledModules();
    if (
      ["team", "stick-puck"].some((id) => enabled.has(id) !== current.has(id))
    )
      throw new InputError(ACCESS_ERRORS.stale);
    return sources;
  }
  /**
   * What the Settings page reads (settings design 4.2): a manager, an administrator or a sharpener
   * may ask, with no module work and no equipment sync, so it loads with every module off.
   */
  async settingsRead(actor: Actor, guildId?: string) {
    const settings = this.settings();
    const access = computeAccess(actor, settings, this.sharpeningOn());
    if (!access.manager && !access.sharpener)
      throw new InputError("Operator access required.");
    if (access.manager) {
      const storage = this.ctx.storage;
      const setup = readOnboarding(storage);
      const modules = modulesOf(storage);
      // Only an unfinished module enabled after initial setup has a next step here.
      const unfinished =
        access.administrator && setup.finished_at
          ? MODULE_IDS.filter((id) => moduleOffered(setup, id, modules, true))
          : [];
      const steps = unfinished.length ? this.setupState().steps : [];
      return {
        scope: "manager" as const,
        paused: this.suspended(),
        access,
        panelChannelId: access.sharpener
          ? channelOf(resolveChannel(this.slotCore(), "sharpening.panel")) ||
            null
          : null,
        setupModules: unfinished,
        setupLeft: Object.fromEntries(
          unfinished.map((id) => [
            id,
            steps.filter((step) => step.module === id && step.status === "todo")
              .length,
          ]),
        ) as Partial<Record<ModuleId, number>>,
        ...(await this.managerFields(actor, guildId, settings)),
      };
    }
    // A sharpener who is not a manager sees what `viewableFields` gives that rank: Sharpening › Posts.
    return {
      scope: "posts" as const,
      paused: this.suspended(),
      access,
      settings: Object.fromEntries(
        viewableFields(access).map(({ field }) => [
          field.id,
          // Only the effective channel is useful on this read-only row.
          field.id === "announcementChannelId"
            ? channelOf(
                resolveChannel(this.slotCore(), "sharpening.sessions"),
              ) || ""
            : valueAt(settings, field.path ?? field.id),
        ]),
      ) as Pick<
        Settings,
        "timeZone" | "announcementChannelId" | "announcementDaysBefore"
      >,
      enabledModules: enabledModules(modulesOf(this.ctx.storage)),
      actor: this.settingsActor(actor),
      panels: this.panelPosts(),
    };
  }
  /** Profile follows the launcher's available modules. Settings keeps the saved switches through failures. */
  async profileModules(actor: Actor) {
    const {
      apps: held,
      access,
      modules,
    } = this.appAccess(actor, {
      brief: true,
    });
    return {
      enabledModules: MODULE_IDS.filter((id) => modules.has(id)),
      settings: access.manager || access.sharpener,
      ...staffGrants(access),
      // Holds Game Day: a Captain or Alternate with no dashboard tier is sent there from a dashboard link.
      gameday: held.some((app) => app.id === "gameday"),
      // Holds the Player app, where the member's own profile now lives.
      player: held.some((app) => app.id === "player"),
    };
  }
  /** Writes `guild-id` the first time a guild-scoped request reaches a server the Worker has not seen (settings design 6.1). */
  async ensureBootstrapped(guildId: string) {
    if (this.ctx.storage.kv.get<string>("guild-id")) return;
    await this.bootstrap(guildId);
  }
  /** `POST` I'm going from the web: one member marks one session; duplicate delivery of a request id replays the stored answer. */
  async icePick(
    actor: Actor,
    payload: {
      requestId: string;
      kind: SessionKind;
      monday: string;
      rinkId: string;
      key: string;
      going: boolean;
      as?: "skater" | "goalie";
    },
  ): Promise<
    | { error: string }
    | {
        result: {
          going: string[];
          goalies: string[];
          mine: boolean;
          as: "skater" | "goalie" | null;
        };
      }
  > {
    // A paused server refuses before it reads the request.
    if (this.suspended()) return { error: `${SERVER_PAUSED}.` };
    if (!isMutationId(payload?.requestId))
      return { error: REQUEST_OUT_OF_DATE };
    const sent = [
      payload.kind,
      payload.monday,
      payload.rinkId,
      payload.key,
      payload.going === true,
      ...(payload.kind === "drop-in" && payload.going === true
        ? [payload.as]
        : []),
    ].join("|");
    try {
      const stored = runMutation(
        this.ctx.storage,
        "mutations",
        `ice-pick:${actor.id}:${payload.requestId}`,
        () => {
          this.writeRefusal("ice-pick");
          if (!this.enabledModules().has("stick-puck"))
            throw new InputError(STICK_PUCK_UNAVAILABLE);
          return {
            sent,
            ...pickIce(
              this.leagueCore(),
              actor.id,
              { ...payload, going: payload.going === true },
              Date.now(),
            ),
          };
        },
      );
      // The same request id with other values is not the request that was answered.
      if (stored.sent !== sent) return { error: REQUEST_OUT_OF_DATE };
      await this.schedule();
      return {
        result: {
          going: stored.going,
          goalies: stored.goalies,
          mine: stored.mine,
          as: stored.as,
        },
      };
    } catch (error) {
      if (error instanceof InputError) return { error: error.message };
      throw error;
    }
  }
  /** Only the open manager editor may read this. A person can always replace their own refusal. */
  async personPhone(
    actor: Actor,
    personId: string,
  ): Promise<{ phone: string | null; refused?: true } | null> {
    if (typeof personId !== "string" || !this.managerReads(actor)) return null;
    const sql = this.ctx.storage.sql;
    const person = sql
      .exec<{ phone: string | null }>(
        "SELECT h.phone FROM people p LEFT JOIN person_phones h ON h.person_id = p.id WHERE p.id = ?",
        personId,
      )
      .toArray()[0];
    if (!person) return null;
    if (
      (personOf(sql, actor.id) ?? actor.id) !== personId &&
      phoneSource(sql, personId).refused
    )
      return { phone: null, refused: true };
    return person;
  }
  /** A manager or administrator sets or, with an empty number, clears a person's phone; a repeated request id replays. */
  async savePlayerPhone(
    actor: Actor,
    payload: { requestId: string; personId: string; phone: string },
  ): Promise<{ error: string } | { result: { saved: true } }> {
    // A paused server refuses before it reads the request.
    if (this.suspended()) return { error: `${SERVER_PAUSED}.` };
    if (!isMutationId(payload?.requestId))
      return { error: REQUEST_OUT_OF_DATE };
    try {
      const digest = await phoneDigest(
        this.env.SESSION_SECRET,
        payload.requestId,
        typeof payload.phone === "string" ? payload.phone : "",
      );
      const stored = runMutation(
        this.ctx.storage,
        "mutations",
        `phone-save:${actor.id}:${payload.requestId}`,
        () => {
          this.writeRefusal("phone-save");
          const settings = this.settings();
          if (!computeAccess(actor, settings, this.sharpeningOn()).manager)
            throw new InputError(EDITOR_REFUSED.manager);
          const sql = this.ctx.storage.sql;
          if (
            typeof payload.personId !== "string" ||
            !sql
              .exec("SELECT 1 FROM people WHERE id = ?", payload.personId)
              .toArray().length
          )
            throw new InputError("Player not found.");
          if (typeof payload.phone !== "string")
            throw new InputError("Enter a valid phone number.");
          setPhone(
            sql,
            personOf(sql, actor.id) ?? actor.id,
            payload.personId,
            payload.phone,
            Math.floor(Date.now() / 1000),
            {
              roles: settings,
              manager: true,
              guildId: this.ctx.storage.kv.get<string>("guild-id"),
              guildName: this.serverBrand()?.name,
            },
          );
          // The number is never kept in the ledger: a replay compares a digest of it.
          return { personId: payload.personId, digest, saved: true as const };
        },
      );
      if (stored.personId !== payload.personId || stored.digest !== digest)
        return { error: REQUEST_OUT_OF_DATE };
      // The notice that tells the person goes out now, not at the next unrelated alarm.
      await this.schedule();
      return { result: { saved: true } };
    } catch (error) {
      if (error instanceof InputError) return { error: error.message };
      throw error;
    }
  }
  /** The stored settings, so a save checks in Discord only the values it changes. */
  async storedSettings(): Promise<Record<string, unknown>> {
    return { ...this.settings(), own: this.ownValues() };
  }
  /** `POST /api/settings`: the module switch or a section save, one mutation through `runMutation`'s transaction. */
  async submitSettings(
    actor: Actor,
    guildId: string,
    payload: Record<string, unknown>,
    verified: readonly string[] = [],
  ): Promise<
    | { error: string; field?: string }
    | { result: Awaited<ReturnType<Workshop["mutate"]>> | { saved: true } }
  > {
    // Pausing stops operational changes. Ordinary settings are still editable
    // and any waitlist changes settle on resume in platformSuspend.
    if (payload.action === "module-state")
      return this.submit(actor, guildId, payload);
    if (payload.action !== "settings-section")
      return { error: "Unknown action." };
    if (!isMutationId(payload.requestId)) return { error: REQUEST_OUT_OF_DATE };
    try {
      const result = runMutation(
        this.ctx.storage,
        "mutations",
        `section:${actor.id}:${payload.requestId}`,
        () => {
          recordVerified(this.ctx.storage, verified);
          this.saveSections(
            actor,
            guildId,
            [[payload.section, payload.values]],
            payload.base &&
              typeof payload.base === "object" &&
              !Array.isArray(payload.base)
              ? (payload.base as Record<string, unknown>)
              : undefined,
          );
          return { saved: true as const };
        },
      );
      // The posts a save created are sent when they are due.
      await this.schedule();
      return { result };
    } catch (error) {
      if (error instanceof InputError)
        return { error: error.message, field: error.field };
      throw error;
    }
  }
  /** Team setup and server setup both require a manager or administrator. */
  private requireManager(actor: Actor) {
    if (computeAccess(actor, this.settings(), this.sharpeningOn()).manager)
      return;
    throw new InputError(EDITOR_REFUSED.manager);
  }
  /** `GET /api/setup`: each step's state, derived from the data, and the initialise steps. */
  async setupRead(actor: Actor): Promise<SetupView> {
    // Like the settings read, a paused server is still read.
    this.requireManager(actor);
    return this.setupState();
  }
  private setupState(): SetupView {
    const storage = this.ctx.storage;
    const teams = teamBroken({ storage })
      ? { total: 0, withRole: 0 }
      : (storage.sql
          .exec<{ total: number; withRole: number }>(
            "SELECT COUNT(*) AS total, COUNT(CASE WHEN id IN (SELECT team_id FROM team_roles) THEN 1 END) AS withRole FROM teams WHERE archived_at IS NULL",
          )
          .toArray()[0] ?? { total: 0, withRole: 0 });
    return setupView({
      paused: this.suspended(),
      panelChannelId: this.sharpeningOn()
        ? channelOf(resolveChannel(this.slotCore(), "sharpening.panel")) || null
        : null,
      state: readOnboarding(storage),
      hasSettings: storage.kv.get("settings") !== undefined,
      modules: modulesOf(storage),
      settings: this.settings(),
      own: this.ownValues(),
      teams,
      pooled: this.equipmentPolicy().shared,
      equipment: {
        ...this.equipmentPolicy(),
        id: this.equipmentId(),
        members: this.ctx.storage.kv.get<string[]>("equipment-members") ?? [],
      },
      init: Object.fromEntries(
        INIT_STEPS.flatMap((step) => {
          const state = readInit(storage, step);
          return state ? [[step, state]] : [];
        }),
      ),
    });
  }
  /**
   * `POST /api/setup`: save or skip one step, or initialise. A manager or an administrator only,
   * on a server that is not paused. Each is one mutation keyed by the request id, so delivering
   * it twice answers the first result; saving a step again changes nothing.
   */
  async submitSetup(
    actor: Actor,
    guildId: string,
    payload: Record<string, unknown>,
    verified: readonly string[] = [],
  ): Promise<
    | { error: string; field?: string }
    | { result: { saved: true; failed?: string[] } & { setup: SetupView } }
  > {
    try {
      this.pauseRefusal();
      this.requireManager(actor);
      if (!isMutationId(payload.requestId))
        return { error: "This request is out of date." };
      let result: { saved: true; failed?: string[] };
      if (payload.action === "setup-step")
        result = await this.saveSetupStep(
          actor,
          guildId,
          payload,
          payload.requestId,
          verified,
        );
      else if (payload.action === "setup-init")
        result = await this.initialise(
          actor,
          guildId,
          payload.panel,
          payload.panelChannelId,
          payload.requestId,
        );
      else if (payload.action === "setup-finish")
        result = this.finishSetupRun(actor, payload.requestId);
      else return { error: "Unknown action." };
      // The posts a save created are sent when they are due.
      await this.schedule();
      return { result: { ...result, setup: this.setupState() } };
    } catch (error) {
      if (error instanceof InputError)
        return { error: error.message, field: error.field };
      throw error;
    }
  }
  /** One step: its values go through `validateSection` like a Settings save, or it is skipped. */
  private async saveSetupStep(
    actor: Actor,
    guildId: string,
    payload: Record<string, unknown>,
    requestId: string,
    verified: readonly string[],
  ) {
    const entry = stepOf(payload.module, payload.step);
    if (!entry) throw new InputError(SETTINGS_UNKNOWN);
    const result = runMutation(
      this.ctx.storage,
      "mutations",
      `setup-step:${actor.id}:${requestId}`,
      () => {
        if (
          isModuleId(entry.module) &&
          !moduleOn(modulesOf(this.ctx.storage), entry.module)
        )
          throw new InputError(MODULE_OFF[entry.module]);
        // A step setup no longer offers (a server set up before onboarding) is not reopened by a save.
        if (
          !this.offeredSteps().some(
            (one) => one.module === entry.module && one.id === entry.id,
          )
        )
          throw new InputError(SETTINGS_UNKNOWN);
        recordVerified(this.ctx.storage, verified);
        let switched = false;
        if (payload.skip === true)
          markStep(this.ctx.storage, entry, "skipped", Date.now());
        else {
          if (switchesModules(entry)) {
            for (const [module, on] of moduleChoices(payload.values ?? {})) {
              const before = moduleOn(modulesOf(this.ctx.storage), module);
              this.submitModuleState(actor, this.settings(), { module, on });
              switched ||= before !== on;
            }
          } else {
            const entries = stepEntries(entry, payload.values ?? {});
            // The values the page opened with, as a Settings save sends them: a change made
            // elsewhere meanwhile is refused as stale.
            const base =
              payload.base &&
              typeof payload.base === "object" &&
              !Array.isArray(payload.base)
                ? (payload.base as Record<string, unknown>)
                : undefined;
            if (entries.length)
              this.saveSections(actor, guildId, entries, base);
          }
          markStep(this.ctx.storage, entry, "saved", Date.now());
        }
        return { saved: true as const, switched };
      },
    );
    if (result.switched) await this.afterModuleSwitch(guildId);
    return { saved: true as const };
  }
  /** The steps setup offers now. */
  private offeredSteps() {
    return this.setupState().steps;
  }
  /**
   * The panel post of a channel: queued again unless it is active with a message, when it is
   * refreshed and pinned. The panel action and initialise both ask here.
   */
  private queuePanel(channelId: string) {
    const id = `panel:${channelId}`;
    const existing = this.ctx.storage.sql
      .exec<Post>("SELECT * FROM posts WHERE id = ?", id)
      .toArray()[0];
    if (existing?.message_id && existing.active)
      this.ctx.storage.sql.exec(
        "UPDATE posts SET revision = revision + 1, pin = 1 WHERE id = ?",
        id,
      );
    else
      this.addPost(
        id,
        "panel",
        channelId,
        Math.floor(Date.now() / 1000),
        undefined,
        true,
      );
  }
  /**
   * Initialise (settings design 6.3). The Discord reads come first, outside any transaction;
   * then one transaction records each step in kv `init:<step>`. A step that is done is never
   * run again, so a retry resumes at the one that failed. Finishing setup is its own action.
   */
  private async initialise(
    actor: Actor,
    guildId: string,
    panel: unknown,
    consentedChannel: unknown,
    requestId: string,
  ) {
    const key = `setup-init:${actor.id}:${requestId}`;
    const sql = this.ctx.storage.sql;
    const replay =
      sql.exec("SELECT 1 FROM mutations WHERE id = ?", key).toArray().length >
      0;
    if (!replay && !this.offeredSteps().length)
      throw new InputError(SETTINGS_UNKNOWN);
    const modules = modulesOf(this.ctx.storage);
    const slotCore = this.slotCore();
    const panelChannel = channelOf(
      resolveChannel(slotCore, "sharpening.panel"),
    );
    const wantsPanel =
      panel === true && readInit(this.ctx.storage, "panel")?.status !== "done";
    // A click approves the channel that was displayed. A different fallback
    // must be shown again before any permission check or attempt to post.
    if (
      !replay &&
      wantsPanel &&
      (!moduleOn(modules, "sharpening") ||
        !isSnowflake(panelChannel) ||
        panelChannel !== consentedChannel)
    )
      throw new InputError(SETUP_PANEL_CHANGED);
    let panelError: string | undefined;
    const health: Record<string, string> = {};
    const roles: Record<string, string> = {};
    const destinations: Record<string, string> = {};
    if (!replay) {
      if (wantsPanel)
        await this.assertPanelPermissions(guildId, String(panelChannel)).catch(
          (error) => {
            if (!(error instanceof InputError)) throw error;
            panelError = error.message;
          },
        );
      const reads = healthReads();
      for (const slot of CHANNEL_SLOTS) {
        if (
          slot.scope !== "server" ||
          (slot.module !== "core" && !moduleOn(modules, slot.module))
        )
          continue;
        // A slot nothing resolves is missing; a set one is as healthy as Discord says.
        const channel = channelOf(resolveChannel(slotCore, slot.id));
        health[slot.id] = channel
          ? await slotHealth(slotCore, slot.id, undefined, reads)
          : "missing";
        if (channel && health[slot.id] === "cant-post")
          destinations[slot.id] = channel;
      }
      for (const slot of ROLE_SLOTS) {
        if (
          slot.scope !== "server" ||
          (slot.module !== "core" && !moduleOn(modules, slot.module))
        )
          continue;
        roles[slot.id] = resolveRole(slotCore, slot.id).length
          ? "ok"
          : "missing";
      }
    }
    return runMutation(this.ctx.storage, "mutations", key, () => {
      this.pauseRefusal();
      this.requireManager(actor);
      const { kv } = this.ctx.storage;
      const now = Date.now();
      const seconds = Math.floor(now / 1000);
      const failed: InitStep[] = [];
      const members = readInit(this.ctx.storage, "members");
      const job = kv.get<{
        after: string;
        count: number;
        next: number;
        completedAt: number | null;
        error: string | null;
      }>("member-sync") ?? {
        after: "0",
        count: 0,
        next: now,
        completedAt: null,
        error: null,
      };
      if (members?.status !== "done") {
        if (job.completedAt)
          writeInit(this.ctx.storage, "members", { status: "done", at: now });
        else {
          // A queued job runs as it is; a failed one starts again at once.
          if (members?.status !== "queued" || job.error)
            kv.put("member-sync", { ...job, next: now, error: null });
          writeInit(this.ctx.storage, "members", {
            status: "queued",
            at: members?.status === "queued" ? members.at : now,
          });
        }
      }
      const settings = this.settings();
      if (
        moduleOn(modulesOf(this.ctx.storage), "team") &&
        !teamBroken({ storage: this.ctx.storage }) &&
        settings.team.fetchScope !== "off" &&
        readInit(this.ctx.storage, "league")?.status !== "done"
      ) {
        requestReplan(this.leagueCore(), seconds);
        writeInit(this.ctx.storage, "league", { status: "done", at: now });
      }
      const previousPanel = readInit(this.ctx.storage, "panel");
      // Explicitly declining an optional post can retire a failed attempt.
      // An unrelated recheck never discards it or reopens a successful post.
      if (panel === false && previousPanel?.status === "failed")
        kv.delete("init:panel");
      if (wantsPanel && previousPanel?.status !== "done") {
        // The channel was checked before the transaction; one chosen meanwhile is not posted to.
        const current = channelOf(
          resolveChannel(this.slotCore(), "sharpening.panel"),
        );
        const error =
          panelError ??
          (this.sharpeningOn() && current === panelChannel
            ? undefined
            : SETUP_PANEL_CHANGED);
        if (error) {
          writeInit(this.ctx.storage, "panel", {
            status: "failed",
            at: now,
            error,
          });
          failed.push("panel");
        } else {
          this.queuePanel(String(panelChannel));
          writeInit(this.ctx.storage, "panel", { status: "done", at: now });
        }
      }
      writeInit(this.ctx.storage, "check", {
        status: "done",
        at: now,
        slots: health,
        roles,
        destinations,
      });
      return { saved: true as const, failed };
    });
  }
  /**
   * Finish setup: allowed once no initialise step is waiting or failed and every step offered
   * is done or skipped. It ends the offer for the server and for each module that is on.
   */
  private finishSetupRun(actor: Actor, requestId: string) {
    return runMutation(
      this.ctx.storage,
      "mutations",
      `setup-finish:${actor.id}:${requestId}`,
      () => {
        const steps = this.offeredSteps();
        if (!steps.length) throw new InputError(SETTINGS_UNKNOWN);
        if (steps.some((one) => one.status === "todo"))
          throw new InputError(SETUP_STEPS_OPEN);
        if (
          INIT_STEPS.some((step) => {
            const status = readInit(this.ctx.storage, step)?.status;
            return status === "queued" || status === "failed";
          })
        )
          throw new InputError(SETUP_RUNNING);
        const modules = modulesOf(this.ctx.storage);
        finishSetup(
          this.ctx.storage,
          ["core", ...MODULE_IDS.filter((id) => moduleOn(modules, id))],
          Date.now(),
        );
        return { saved: true as const };
      },
    );
  }
  /**
   * Section saves (settings design 4.3) in the current transaction, from the web or a Discord
   * modal: each through `validateSection`, then the settings, the message defaults and what a
   * change starts. Several sections save together (an older modal spanned two).
   */
  private saveSections(
    actor: Actor,
    guildId: string | undefined,
    entries: readonly (readonly [unknown, unknown])[],
    base?: Record<string, unknown>,
  ) {
    const before = this.settings();
    const access = computeAccess(actor, before, this.sharpeningOn());
    if (!access.manager && !access.sharpener)
      throw new InputError(EDITOR_REFUSED.manager);
    const ctx = {
      access,
      modules: modulesOf(this.ctx.storage),
      guildId,
      linkedRoles: linkedTeamRoles(this.ctx.storage.sql),
    };
    let settings = before;
    const messages: Record<string, unknown>[] = [];
    const core = this.leagueCore();
    const owned: [SectionId, Record<string, unknown>][] = [];
    for (const [section, values] of entries) {
      const result = validateSection(
        section,
        values,
        settings,
        {
          ...ctx,
          own: isSectionId(section) ? this.ownRead(section, core) : undefined,
        },
        base,
      );
      settings = result.settings;
      if (result.messages) {
        // A Messages form edits several independent defaults. Check only
        // its changed columns, after authorization and before any write.
        const opened = base?.messages;
        if (opened && typeof opened === "object" && !Array.isArray(opened)) {
          const current = gameSettings(this.ctx.storage.sql, "*");
          for (const key of Object.keys(result.messages)) {
            if (
              Object.hasOwn(opened, key) &&
              (opened as Record<string, unknown>)[key] !==
                current[key as keyof typeof current]
            )
              throw new InputError(SETTINGS_STALE, "messages");
          }
        }
        messages.push(result.messages);
      }
      for (const [id, own] of Object.entries(result.own ?? {}))
        owned.push([id as SectionId, own]);
    }
    // Nobody removes the role that makes them an administrator.
    if (
      access.administrator &&
      !computeAccess(actor, settings, this.sharpeningOn()).administrator
    )
      throw new InputError("Keep a role you hold.", "administratorRoleIds");
    if (
      settings.team.fetchScope !== before.team.fetchScope &&
      !fetchChoiceOpen(core)
    )
      throw new InputError(LEAGUE_FETCH_NEEDS_LEAGUE, "fetchScope");
    this.saveSettings(settings);
    for (const [id, own] of owned) {
      const store = SECTION_STORES[id];
      if (!store) throw new Error(`Section ${id} has values but no store.`);
      store.save(core, own, actor.id);
    }
    for (const patch of messages)
      saveGameSettings(this.ctx.storage.sql, "*", patch);
    // A raised or cleared default maximum moves waiters in with the save, on every team that uses it.
    if (messages.some(changesSeats)) this.settleTeams();
    if (settings.team.fetchScope !== before.team.fetchScope)
      requestReplan(this.leagueCore(), Math.floor(Date.now() / 1000));
    return settings;
  }
  /** The manager's read: every section. A rank below manager reads `sharpenerDashboard`. */
  async dashboard(actor: Actor, guildId?: string) {
    this.operator(actor);
    if (!computeAccess(actor, this.settings(), this.sharpeningOn()).manager)
      throw new InputError(EDITOR_REFUSED.manager);
    await this.syncEquipment(guildId);
    return this.snapshot(actor, await this.assignableRoles(guildId));
  }
  /** What a sharpener who is not a manager reads: the viewable fields, the numbers and role the sessions and rings pages run on, and those pages' rows; no role, team or server data. */
  async sharpenerDashboard(actor: Actor, guildId?: string) {
    this.operator(actor);
    await this.syncEquipment(guildId);
    const view = this.snapshot(actor, null);
    const access = computeAccess(actor, this.settings(), this.sharpeningOn());
    return {
      settings: sharpenerSettings(view.settings, access),
      equipment: { epoch: view.equipment.epoch },
      enabledModules: view.enabledModules,
      hollows: view.hollows,
      sessions: view.sessions,
      requests: view.requests,
      ringHistory: view.ringHistory,
      people: view.people,
      stats: view.stats,
    };
  }
  /** Ids of the guild's roles a team can be linked to and given: they exist and are not managed; "failed" when Discord cannot say, null when no team has a role. */
  private async assignableRoles(guildId?: string): Promise<Assignable> {
    // Nothing to check when no team has a role.
    if (!linkedTeamRoles(this.ctx.storage.sql).size) return null;
    const id = guildId ?? this.serverId();
    try {
      const [roles] = await guildDetails(id, this.env);
      if (!roles) return "failed";
      return new Set(
        roles.filter((r) => !r.managed && r.id !== id).map((r) => r.id),
      );
    } catch {
      return "failed";
    }
  }
  /** A stale editor can outlive a team migration failure and its missing tables. */
  private ownRead(section: SectionId, core: Core) {
    if (section === "teams" && teamBroken(core))
      throw new InputError(TEAMS_UNAVAILABLE_NOTICE);
    return SECTION_STORES[section]?.read(core);
  }
  /**
   * Each section's own stored values (`SectionStore.read`), keyed by section id. With an actor,
   * only the fields that person may see and edit, and what the store says about them.
   */
  private ownValues(actor?: { access: Access }): OwnValues {
    const core = this.leagueCore();
    const modules = modulesOf(this.ctx.storage);
    return Object.fromEntries(
      Object.entries(SECTION_STORES).flatMap(([id, store]) => {
        try {
          const values = store.read(core);
          if (!actor) return [[id, values]];
          const ids = viewableFields(actor.access, modules)
            .filter(
              ({ section, field }) =>
                section === id &&
                !field.path &&
                mayEdit(field.editor, actor.access),
            )
            .map(({ field }) => field.id);
          if (!ids.length) return [];
          return [
            [
              id,
              {
                ...Object.fromEntries(
                  Object.entries(values).filter(([key]) => ids.includes(key)),
                ),
                ...store.describe?.(core, Date.now()),
              },
            ],
          ];
        } catch {
          // A module that failed to start has no store to read.
          return [];
        }
      }),
    ) as OwnValues;
  }
  private async managerFields(
    actor: Actor,
    guildId: string | undefined,
    settings: Settings,
  ) {
    const fields = this.settingsFields(
      actor,
      settings,
      await this.assignableRoles(guildId),
    );
    return {
      ...fields,
      facts: settingsFacts(
        this.ctx.storage,
        settings,
        fields.enabledModules.includes("team"),
        computeAccess(actor, settings, this.sharpeningOn()).administrator,
      ),
      equipment: {
        ...fields.equipment,
        connected: await this.equipmentServers(actor, guildId),
      },
    };
  }
  private settingsFields(
    actor: Actor,
    settings: Settings,
    assignable: Assignable,
  ) {
    const access = computeAccess(actor, settings, this.sharpeningOn());
    return {
      equipment: {
        ...this.equipmentPolicy(),
        id: this.equipmentId(),
        members: this.ctx.storage.kv.get<string[]>("equipment-members") ?? [],
        epoch: this.ctx.storage.kv.get<number>("equipment-epoch") ?? 0,
      },
      settings,
      /** The values of sections that keep their own (`SectionStore`), keyed by section id. */
      own: this.ownValues({ access }),
      enabledModules: enabledModules(modulesOf(this.ctx.storage)),
      teamModule: this.teamModuleStatus(assignable),
      /** The server's message defaults, for Settings; null while teams are off. */
      messageDefaults: this.messageDefaults(),
      actor: this.settingsActor(actor),
      panels: this.panelPosts(),
    };
  }
  private settingsActor(actor: Actor) {
    return {
      id: actor.id,
      name: actor.name,
      avatar: actor.avatar,
      admin: isAdmin(actor, this.settings()),
      manager: computeAccess(actor, this.settings(), this.sharpeningOn())
        .manager,
      canSwitchModules: canSwitchModules(computeAccess(actor, this.settings())),
    };
  }
  private panelPosts() {
    return this.ctx.storage.sql
      .exec<{
        id: string;
        channel_id: string;
        message_id: string | null;
        active: number;
        pin: number;
        last_error: string | null;
      }>(
        "SELECT id, channel_id, message_id, active, pin, last_error FROM posts WHERE kind = 'panel' AND (active = 1 OR last_error IS NOT NULL) ORDER BY publish_at DESC",
      )
      .toArray();
  }
  private snapshot(actor: Actor, assignable: Assignable = null) {
    this.operator(actor);
    const settings = this.settings();
    const requests = this.requestRows();
    const listed = this.ctx.storage.sql
      .exec<{
        config: string;
        message_id: string | null;
        attempts: number;
        active: number;
        last_error: string | null;
      }>(
        "SELECT sessions.config, posts.message_id, posts.attempts, posts.active, posts.last_error FROM sessions LEFT JOIN posts ON posts.id = sessions.id ORDER BY json_extract(config, '$.startsAt') DESC LIMIT 100",
      )
      .toArray()
      .map((row) => {
        const config = JSON.parse(row.config) as SessionConfig;
        return {
          ...config,
          status: sessionStatus(config),
          messageId: row.active ? row.message_id : null,
          deliveryAttempts: row.attempts,
          deliveryActive: row.active,
          deliveryError: row.last_error,
          reservations: this.bookings(config.id),
          unreservedWork: this.eventWalkIns(config.id),
        };
      });
    const plates = this.plates(
      [...requests, ...listed.flatMap((s) => s.reservations)].map(
        (row) => row.user_id,
      ),
    );
    const sessions = listed.map((session) => ({
      ...session,
      reservations: session.reservations.map((r) => ({
        ...r,
        name: r.user_name ?? r.user_id,
        letter: plates.get(r.user_id)?.letter,
      })),
    }));
    const eventCounts = this.ctx.storage.sql
      .exec<{ kind: string; hollow_id: string | null; n: number }>(
        "SELECT kind, hollow_id, COUNT(*) AS n FROM events GROUP BY kind, hollow_id",
      )
      .toArray();
    const eventTotal = (kind: string, hollow?: string) =>
      eventCounts
        .filter(
          (e) =>
            e.kind === kind && (hollow === undefined || e.hollow_id === hollow),
        )
        .reduce((sum, e) => sum + e.n, 0);
    const people = this.ctx.storage.sql
      .exec<{
        id: string;
        name: string;
        reservations: number;
        cancellations: number;
        completed: number;
      }>(
        "SELECT members.id, members.name, SUM(CASE WHEN events.kind = 'reserved' THEN 1 ELSE 0 END) AS reservations, SUM(CASE WHEN events.kind = 'cancelled' THEN 1 ELSE 0 END) AS cancellations, SUM(CASE WHEN events.kind = 'completed' THEN 1 ELSE 0 END) AS completed FROM members JOIN events ON events.user_id = members.id GROUP BY members.id ORDER BY completed DESC, reservations DESC",
      )
      .toArray();
    return {
      ...this.settingsFields(actor, settings, assignable),
      hollows: HOLLOW_CATALOG.map((h) => ({
        ...h,
        common: commonHollowIds(this.stock()).includes(h.id),
        image: hollowImage(h.id),
        ...this.stock().find((s) => s.id === h.id),
        reserved: eventTotal("reserved", h.id),
        completed: eventTotal("completed", h.id),
      })),
      sessions,
      requests: requests.map((r) => ({ ...r, ...plates.get(r.user_id) })),
      ringHistory: this.ctx.storage.sql
        .exec("SELECT * FROM ring_history ORDER BY replaced_at DESC LIMIT 100")
        .toArray(),
      people,
      stats: {
        reservations: eventTotal("reserved"),
        cancellations: eventTotal("cancelled"),
        completed: eventTotal("completed"),
        ringUses: this.ctx.storage.sql
          .exec<{ total: number }>(
            "SELECT COALESCE(SUM(uses),0) AS total FROM usage_log",
          )
          .one().total,
        lowRings: this.lowRingCount(settings),
      },
    };
  }

  // Browser requests call these so an expected rejection returns as a value
  // instead of throwing across the Durable Object RPC boundary.
  /** `verified`: channels the route read from Discord and found in this server. */
  async submit(
    actor: Actor,
    guildId: string,
    payload: Record<string, unknown>,
    verified: readonly string[] = [],
  ): Promise<
    | { error: string; field?: string; retry?: true }
    | { result: Awaited<ReturnType<Workshop["mutate"]>> }
  > {
    try {
      return { result: await this.mutate(actor, guildId, payload, verified) };
    } catch (error) {
      if (
        payload.action === "ring-remaining" &&
        error instanceof EquipmentPending
      )
        return { error: error.message, retry: true };
      if (error instanceof InputError)
        return { error: error.message, field: error.field };
      throw error;
    }
  }

  async submitProfile(
    actor: Actor,
    payload: Record<string, unknown>,
  ): Promise<
    | { error: string; staleLabel?: true }
    | { result: Awaited<ReturnType<Workshop["profileMutation"]>> }
  > {
    try {
      return { result: await this.profileMutation(actor, payload) };
    } catch (error) {
      if (error instanceof InputError)
        return error.field === "expectedLabelRevision"
          ? { error: error.message, staleLabel: true }
          : { error: error.message };
      throw error;
    }
  }

  async mutate(
    actor: Actor,
    guildId: string,
    payload: Record<string, unknown>,
    verified: readonly string[] = [],
  ) {
    this.pauseRefusal();
    // Scheduling uses the /sharpen organizer gate; a module switch checks canSwitchModules; everything else needs an operator.
    if (payload.action === "schedule") {
      if (!canSchedule(actor, this.settings(), this.sharpeningOn()))
        throw new InputError(SCHEDULE_REFUSED);
    } else if (
      payload.action !== "module-state" &&
      payload.action !== "settings"
    )
      // The older settings save runs the section rules, which name who may change each field.
      this.operator(actor);
    // A module switch is a write to this server alone; the pool sync must not block or fail it.
    if (payload.action !== "module-state") await this.syncEquipment(guildId);
    if (!isMutationId(payload.requestId))
      throw new InputError(REQUEST_OUT_OF_DATE);
    const replay =
      this.ctx.storage.sql
        .exec("SELECT id FROM mutations WHERE id = ?", payload.requestId)
        .toArray().length > 0;
    // A write of a module that is off is refused before any Discord check, and again in the
    // transaction; a replay still returns its first result.
    if (!replay) this.writeRefusal(payload.action);
    if (!replay && payload.action === "panel")
      await this.assertPanelPermissions(
        guildId,
        String(
          payload.channelId ||
            channelOf(resolveChannel(this.slotCore(), "sharpening.panel")),
        ),
      );
    if (!replay && payload.action === "post-channel")
      await this.assertPanelPermissions(
        guildId,
        String(payload.channelId),
        false,
      );
    // A chosen session channel is in this server; the route checked it too.
    if (
      !replay &&
      payload.action === "schedule" &&
      payload.channelId &&
      !(await validateSlotChannel(
        this.env.DISCORD_BOT_TOKEN,
        guildId,
        "sharpening.sessions",
        String(payload.channelId),
      ))
    )
      throw new InputError(SLOT_CHANNEL_REFUSED);
    if (!replay) await this.assertMemberChannel(actor, guildId, payload);
    if (!replay && payload.action === "session-edit" && payload.channelId) {
      const current = this.config(String(payload.sessionId));
      if (current && payload.channelId !== current.channelId)
        await this.assertPanelPermissions(
          guildId,
          String(payload.channelId),
          false,
        );
    }
    const result = runMutation(
      this.ctx.storage,
      "mutations",
      payload.requestId,
      () => {
        this.writeRefusal(payload.action);
        recordVerified(this.ctx.storage, verified);
        return this.withEquipmentReply(String(payload.requestId), () =>
          this.applyMutation(actor, guildId, payload),
        );
      },
    );
    // A repost leaves the old copy behind when the bot could not edit it.
    const orphan = (
      result as { orphan?: { channelId: string; messageId: string } }
    ).orphan;
    if (orphan && verifiedChannels(this.ctx.storage).has(orphan.channelId))
      await discordRequest(
        "DELETE",
        `/channels/${orphan.channelId}/messages/${orphan.messageId}`,
        undefined,
        this.env.DISCORD_BOT_TOKEN,
      ).catch(() => {});
    if (payload.action === "module-state")
      await this.afterModuleSwitch(guildId);
    return this.finishEquipmentMutation(payload.requestId, result);
  }
  /** Delivery may amend a stored mutation. Every dashboard writer returns the settled outcome, including on replay. */
  private async finishEquipmentMutation<T extends object>(
    key: string,
    result: T,
  ) {
    try {
      // An adjustment can still be refused by the shared pool. Keep its request
      // id retryable until a definitive answer arrives, even after a restart.
      if (
        !(await this.flushEquipment()) &&
        this.ctx.storage.sql
          .exec(
            "SELECT 1 FROM equipment_jobs WHERE id=? AND reply_id=?",
            `remaining:${key}`,
            key,
          )
          .toArray().length
      )
        throw new EquipmentPending();
    } finally {
      await this.schedule();
    }
    const canonical = this.ctx.storage.sql
      .exec<{ result: string }>("SELECT result FROM mutations WHERE id=?", key)
      .toArray()[0];
    const saved = canonical
      ? (JSON.parse(canonical.result) as T & { error?: string })
      : result;
    // The pool can reject a replacement or adjustment after another server
    // installed a ring between our local check and delivery. Replays agree.
    if ("error" in saved && saved.error)
      throw new InputError(String(saved.error), "generation");
    return saved;
  }
  /** Whether this person may choose this channel: managers any, others the usual one or one they can post in. */
  private async mayChoose(
    actor: Actor,
    guildId: string,
    slotId: SlotId,
    channelId: string,
    known?: Parameters<typeof memberMayPost>[4],
  ) {
    return (
      computeAccess(actor, this.settings(), this.sharpeningOn()).manager ||
      channelId === channelOf(resolveChannel(this.slotCore(), slotId)) ||
      (await memberMayPost(
        this.env.DISCORD_BOT_TOKEN,
        guildId,
        actor,
        channelId,
        known,
      ))
    );
  }
  /** A channel a web write names; a session's own channel stays open to whoever may change it. */
  private async assertMemberChannel(
    actor: Actor,
    guildId: string,
    payload: Record<string, unknown>,
  ) {
    const { action, channelId } = payload;
    if (
      !channelId ||
      !["schedule", "panel", "post-channel", "session-edit"].includes(
        String(action),
      ) ||
      (action === "session-edit" &&
        this.config(String(payload.sessionId))?.channelId === channelId)
    )
      return;
    let allowed: boolean;
    try {
      allowed = await this.mayChoose(
        actor,
        guildId,
        action === "panel" ? "sharpening.panel" : "sharpening.sessions",
        String(channelId),
      );
    } catch {
      throw new InputError("Couldn’t check that channel. Try again.");
    }
    if (!allowed) throw new InputError(CHANNEL_MEMBER_REFUSED);
  }
  private async assertPanelPermissions(
    guildId: string,
    channelId: string,
    pin = true,
  ) {
    if (!isSnowflake(channelId))
      throw new InputError("Choose a Discord channel.");
    let access: Awaited<ReturnType<typeof botChannelPermissions>>;
    try {
      access = await botChannelPermissions(this.env, guildId, channelId);
    } catch {
      throw new InputError("Couldn’t check that channel. Try again.");
    }
    if (access.channel?.guild_id !== guildId)
      throw new InputError(SLOT_CHANNEL_REFUSED);
    if (!(pin ? hasPanelPermissions : hasPostPermissions)(access.granted))
      throw new InputError(
        pin
          ? "Give the bot Send Messages and Pin Messages permissions in this channel first."
          : "Give the bot View Channel and Send Messages permissions in this channel first.",
      );
  }
  private expandSeries(
    series: SessionSeries,
    cursor: string,
    generated: number,
  ) {
    const { base, days, rule } = series;
    const now = Math.floor(Date.now() / 1000);
    const horizon = Math.max(days + 2, 30) * 86400;
    let added = 0;
    while (rule.end.kind !== "count" || generated < rule.end.count) {
      const occurrence = nextOccurrence(series, cursor);
      if (!occurrence) break;
      const { date, startsAt, publicAt } = occurrence;
      const shortSeries = rule.end.kind === "count" && rule.end.count <= 60;
      if (!shortSeries && generated > 0 && startsAt - now > horizon) {
        this.ctx.storage.sql.exec(
          "INSERT OR REPLACE INTO session_series VALUES(?,?,?,?,?)",
          base.id,
          JSON.stringify(series),
          date,
          generated,
          (startsAt - horizon) * 1000,
        );
        return added;
      }
      const shift = startsAt - base.startsAt;
      const config: SessionConfig = {
        ...base,
        id: crypto.randomUUID(),
        seriesId: base.id,
        startsAt,
        publicAt,
        bookingCloseAt: (base.bookingCloseAt ?? base.startsAt) + shift,
        cancellationCloseAt:
          (base.cancellationCloseAt ?? base.startsAt) + shift,
        publishAt: days === 0 ? now : Math.max(now, startsAt - days * 86400),
      };
      if (
        startsAt > now &&
        (config.bookingCloseAt ?? startsAt) > (config.publishAt ?? now)
      ) {
        this.save(config);
        this.addPost(
          config.id,
          "session",
          config.channelId,
          config.publishAt ?? now,
        );
        added++;
      }
      generated++;
      cursor = addCalendarDays(date, 1);
    }
    this.ctx.storage.sql.exec("DELETE FROM session_series WHERE id=?", base.id);
    return added;
  }
  private applyMutation(
    actor: Actor,
    guildId: string,
    payload: Record<string, unknown>,
  ) {
    const settings = this.settings();
    if (payload.action === "settings") {
      // The older whole-settings save runs the section rules: each section the payload names.
      const given = payload.settings;
      if (!given || typeof given !== "object" || Array.isArray(given))
        throw new InputError(SETTINGS_UNKNOWN);
      // Sharpening before Roles: a new organizer role then still turns the everyone choice off.
      const order: SectionId[] = [
        "sharpening",
        ...SECTIONS.map((section) => section.id).filter(
          (id) => id !== "sharpening",
        ),
      ];
      this.saveSections(
        actor,
        guildId,
        order.flatMap((id) => {
          const values = Object.fromEntries(
            SECTIONS.find((section) => section.id === id)
              ?.fields.filter((field) => field.kind !== "messages")
              .map((field) => [
                field.id,
                valueAt(given, field.path ?? field.id),
              ])
              .filter(([, value]) => value !== undefined) ?? [],
          );
          return Object.keys(values).length ? [[id, values] as const] : [];
        }),
      );
    } else if (payload.action === "inventory" || payload.action === "usage") {
      this.checkEquipmentEpoch(payload.equipmentEpoch);
      if (payload.action === "inventory") this.setInventory(payload.ids);
      else
        this.logUsage(
          String(payload.requestId),
          String(payload.hollow),
          Number(payload.uses),
          actor.id,
          Number(payload.cyclesPerBlade ?? settings.cyclesPerBlade),
          payload.generation,
        );
    } else if (payload.action === "replace-ring")
      this.replaceRing(
        String(payload.hollow),
        actor.id,
        Number(payload.generation),
        payload.equipmentEpoch,
      );
    else if (payload.action === "ring-remaining")
      this.adjustRing(
        String(payload.hollow),
        Number(payload.remaining),
        actor.id,
        String(payload.requestId),
        payload.generation,
        payload.equipmentEpoch,
      );
    else if (payload.action === "schedule") {
      if (
        !Array.isArray(payload.sessions) ||
        payload.sessions.length < 1 ||
        payload.sessions.length > 60
      )
        throw new InputError("Schedule between 1 and 60 sessions at once.");
      const channelId = String(
        payload.channelId ||
          channelOf(resolveChannel(this.slotCore(), "sharpening.sessions")),
      );
      if (!isSnowflake(channelId))
        throw new InputError("Choose a Discord channel.");
      const days = leadDays(
        payload.daysBefore ?? settings.announcementDaysBefore,
      );
      if (payload.repeat && payload.sessions.length !== 1)
        throw new InputError("Choose one starting session to repeat.");
      const configs = payload.sessions.map((entry: Record<string, unknown>) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry))
          throw new InputError("This session is not recognised.");
        if (Boolean(entry.priorityRoleId) !== Boolean(entry.publicAt))
          throw new InputError(
            "Choose a priority role and public opening time together.",
          );
        const id = crypto.randomUUID();
        const interaction: Interaction = {
          id,
          type: 2,
          application_id: this.env.DISCORD_APPLICATION_ID,
          token: "dashboard",
          guild_id: guildId,
          channel_id: channelId,
          member: { user: { id: actor.id }, roles: actor.roles },
          data: {
            options: [
              { name: "date", type: 3, value: String(entry.date ?? "") },
              { name: "time", type: 3, value: String(entry.time ?? "") },
              {
                name: "description",
                type: 3,
                value: String(entry.description ?? ""),
              },
              { name: "slots", type: 4, value: Number(entry.slots) },
              ...(entry.priorityRoleId && entry.publicAt
                ? [
                    {
                      name: "priority_role",
                      type: 8,
                      value: String(entry.priorityRoleId),
                    },
                    {
                      name: "public_at",
                      type: 3,
                      value: String(entry.publicAt),
                    },
                  ]
                : []),
            ],
          },
        };
        const config = this.withSettings(
          parseSession(
            interaction,
            Math.floor(Date.now() / 1000),
            settings.timeZone,
          ),
          settings,
        );
        config.publishAt =
          days === 0
            ? Math.floor(Date.now() / 1000)
            : Math.max(
                Math.floor(Date.now() / 1000),
                config.startsAt - days * 86400,
              );
        if ((config.bookingCloseAt ?? config.startsAt) <= config.publishAt)
          throw new InputError(
            "The announcement must post before bookings close.",
          );
        if (payload.repeat) {
          const anchor = String(entry.date);
          const rule = parseRepeat(payload.repeat, anchor);
          if (!nextDate(anchor, anchor, rule))
            throw new InputError(
              "No sessions fall within this repeat pattern.",
            );
          return this.expandSeries(
            {
              base: config,
              timeZone: settings.timeZone,
              anchor,
              time: String(entry.time),
              opening: String(entry.publicAt || ""),
              days,
              rule,
            },
            anchor,
            0,
          );
        }
        this.save(config);
        this.addPost(id, "session", config.channelId, config.publishAt);
        return 1;
      });
      return { created: configs.reduce((sum, count) => sum + count, 0) };
    } else if (
      payload.action === "complete" ||
      payload.action === "cancel-session"
    ) {
      const config = this.config(String(payload.sessionId));
      if (!config) throw new InputError("Session not found.");
      if (
        payload.action === "cancel-session" &&
        payload.expectedSession !== undefined
      )
        this.reviewedPost(config, settings, payload.expectedSession);
      if (payload.action === "complete") {
        // A cancellation can free a slot for another person while the form is open.
        const booking = this.reservationOf(
          config,
          payload.profileId,
          Number(payload.slot),
        );
        // Check the reviewed booking before reversing a receipt or charging a ring.
        if (
          payload.expectedBookedHollow !== undefined &&
          payload.expectedBookedHollow !== (booking.hollow_id ?? null)
        )
          throw new InputError(
            "The booked hollow changed.",
            "expectedBookedHollow",
          );
        if (
          payload.expectedCompletedAt !== undefined &&
          payload.expectedCompletedAt !== (booking.completed_at ?? null)
        )
          throw new InputError(
            "This reservation changed.",
            "expectedCompletedAt",
          );
        if (Number(payload.pairs ?? 1) !== 0) {
          if (
            (payload.equipmentEpoch !== undefined ||
              payload.ringGeneration !== undefined) &&
            Number(payload.equipmentEpoch) !== this.equipmentEpoch()
          )
            throw new InputError(
              "The equipment pool changed. Open the form again.",
              "equipmentEpoch",
            );
          if (
            payload.ringGeneration !== undefined &&
            this.stock().find(
              (ring) => ring.id === (payload.actualHollow ?? booking.hollow_id),
            )?.generation !== payload.ringGeneration
          )
            throw new InputError("This ring was replaced.", "ringGeneration");
        }
        if (payload.correct === true)
          this.reopenForCorrection(
            config,
            booking,
            true,
            Number(payload.pairs ?? 1) === 0 ? 0 : 1,
          );
        this.complete(
          config,
          booking,
          actor.id,
          Number(payload.cyclesPerBlade ?? settings.cyclesPerBlade),
          payload.actualHollow === undefined
            ? undefined
            : String(payload.actualHollow),
          Number(payload.pairs ?? 1),
          payload.note,
          payload.hollowChangeConfirmed === true,
        );
      } else if (payload.scope === "following" && config.seriesId) {
        if (sessionStatus(config) !== "scheduled")
          throw new InputError("Choose an upcoming session.");
        this.ctx.storage.sql.exec(
          "DELETE FROM session_series WHERE id=?",
          config.seriesId,
        );
        for (const row of this.ctx.storage.sql
          .exec<{ config: string }>(
            "SELECT config FROM sessions WHERE json_extract(config, '$.seriesId')=? AND json_extract(config,'$.startsAt')>=?",
            config.seriesId,
            config.startsAt,
          )
          .toArray())
          this.close(JSON.parse(row.config) as SessionConfig);
      } else this.close(config);
    } else if (payload.action === "panel") {
      const channelId = String(
        payload.channelId ||
          channelOf(resolveChannel(this.slotCore(), "sharpening.panel")),
      );
      if (!isSnowflake(channelId))
        throw new InputError("Choose a Discord channel.");
      this.queuePanel(channelId);
    } else if (payload.action === "request-resolve") {
      const outcome =
        payload.outcome === "dismissed" ? "dismissed" : "resolved";
      const hollow = String(payload.hollow);
      if (
        !isSnowflake(payload.userId) ||
        !HOLLOW_CATALOG.some((entry) => entry.id === hollow)
      )
        throw new InputError("Request not found.");
      const expected = payload.expectedCreatedAt;
      if (expected !== undefined && !Number.isSafeInteger(expected))
        throw new InputError("The request changed.", "expectedCreatedAt");
      const request = this.ctx.storage.sql
        .exec<{ created_at: number }>(
          "DELETE FROM requests WHERE user_id = ? AND hollow_id = ? AND (? IS NULL OR created_at = ?) RETURNING created_at",
          payload.userId,
          hollow,
          expected ?? null,
          expected ?? null,
        )
        .toArray()[0];
      if (!request && expected !== undefined)
        throw new InputError("The request changed.", "expectedCreatedAt");
      if (!request) throw new InputError("Request not found.");
      this.notify(
        `request-${outcome}:${hollow}:${payload.userId}:${request.created_at}`,
        payload.userId,
        richMessage(
          outcome === "resolved"
            ? `${textEmoji("complete")} Hollow request done`
            : "Hollow request dismissed",
          [hollowWords(hollow)],
          outcome === "dismissed"
            ? [
                {
                  type: 1,
                  components: [
                    {
                      type: 2 as const,
                      style: 5 as const,
                      label: "Open server",
                      url: `https://discord.com/channels/${this.serverId()}`,
                    },
                    ...[playerSharpeningLink(this.serverId())].filter(
                      (link) => !!link,
                    ),
                  ],
                },
              ]
            : this.noticeLink(
                "Open server",
                `https://discord.com/channels/${this.serverId()}`,
              ),
          [{ url: hollowImage(hollow), description: hollowLabel(hollow) }],
        ),
        "dm.hollow",
        { startsAt: null },
      );
    } else if (
      payload.action === "post-channel" ||
      payload.action === "post-repost"
    ) {
      const config = this.config(String(payload.sessionId));
      if (!config) throw new InputError("Session not found.");
      const post = this.reviewedPost(config, settings, payload.expectedSession);
      const now = Math.floor(Date.now() / 1000);
      if (
        config.cancelled ||
        config.startsAt <= now ||
        (post?.message_id && post.active)
      )
        throw new InputError("This announcement is already posted.");
      if (payload.action === "post-repost" && post?.active && post.attempts > 0)
        throw new InputError("This announcement is still retrying.");
      if (payload.action === "post-channel") {
        if (!isSnowflake(payload.channelId))
          throw new InputError("Choose a Discord channel.");
        config.channelId = payload.channelId;
        this.save(config);
      } else if (!isSnowflake(config.channelId))
        throw new InputError("Choose a Discord channel.");
      // Keep the scheduled time; only a post that is already due goes out now.
      const due = Math.max(
        now,
        Math.floor(
          (post?.publish_at ?? (config.publishAt ?? now) * 1000) / 1000,
        ),
      );
      const orphan = post?.message_id
        ? { channelId: post.channel_id, messageId: post.message_id }
        : undefined;
      this.addPost(config.id, "session", config.channelId, due);
      this.ctx.storage.sql.exec(
        "UPDATE posts SET attempts = 0, last_error = NULL, message_id = NULL WHERE id = ?",
        config.id,
      );
      return { saved: true, orphan };
    } else if (payload.action === "session-edit") {
      return this.editSession(settings, guildId, payload);
    } else if (payload.action === "module-state")
      this.submitModuleState(actor, settings, payload);
    else throw new InputError("Unknown action.");
    return { saved: true };
  }

  // Compare inside runMutation, after any asynchronous channel checks. A
  // replay returns its original result before reaching this guard.
  private reviewedPost(
    session: SessionConfig,
    settings: Settings,
    expected: unknown,
  ) {
    const post = this.ctx.storage.sql
      .exec<Post>("SELECT * FROM posts WHERE id = ?", session.id)
      .toArray()[0];
    if (
      expected !== undefined &&
      !matchesSessionEdit(
        expected,
        { ...session, messageId: post?.active ? post.message_id : null },
        settings.timeZone,
      )
    )
      throw new InputError(
        "This session changed. Review the latest details.",
        "expectedSession",
      );
    return post;
  }

  // Applies the scheduling rules to one upcoming session and queues the
  // Discord post for an update, or for a fresh send when it is not out yet.
  private editSession(
    settings: Settings,
    guildId: string,
    payload: Record<string, unknown>,
  ) {
    const old = this.config(String(payload.sessionId));
    if (!old) throw new InputError("Session not found.");
    if (sessionStatus(old) !== "scheduled")
      throw new InputError("Only upcoming sessions can be edited.");
    const post = this.reviewedPost(old, settings, payload.expectedSession);
    const posted = Boolean(post?.message_id && post.active);
    const channelId = String(payload.channelId || old.channelId);
    if (!isSnowflake(channelId))
      throw new InputError("Choose a Discord channel.");
    if (posted && channelId !== old.channelId)
      throw new InputError("This announcement is already posted.");
    const now = Math.floor(Date.now() / 1000);
    const parsed = parseSession(
      {
        id: old.id,
        type: 2,
        application_id: this.env.DISCORD_APPLICATION_ID,
        token: "dashboard",
        guild_id: guildId,
        channel_id: channelId,
        member: { user: { id: old.creatorId }, roles: [] },
        data: {
          options: [
            { name: "date", type: 3, value: String(payload.date ?? "") },
            { name: "time", type: 3, value: String(payload.time ?? "") },
            {
              name: "description",
              type: 3,
              value: String(payload.description ?? ""),
            },
            { name: "slots", type: 4, value: Number(payload.slots) },
          ],
        },
      },
      now,
      settings.timeZone,
    );
    const moved = parsed.startsAt !== old.startsAt;
    const next: SessionConfig = {
      ...old,
      ...this.withSettings(parsed, settings, moved),
      bookingRoleId: old.bookingRoleId,
      priorityRoleId: old.priorityRoleId,
      publicAt: old.publicAt,
      slotMinutes: old.slotMinutes ?? settings.slotMinutes,
      channelId,
    };
    if (next.priorityRoleId && (next.publicAt ?? 0) >= next.startsAt)
      throw new InputError(
        "The public opening must be before sharpening starts.",
      );
    const booked = Math.max(-1, ...this.bookings(old.id).map((r) => r.slot));
    if (booked >= next.capacity)
      throw new InputError(
        `Slot ${booked + 1} is booked. Choose at least ${booked + 1} slots.`,
      );
    if (!posted && moved)
      next.publishAt = Math.max(
        now,
        (old.publishAt ?? now) + (next.startsAt - old.startsAt),
      );
    if (
      !posted &&
      (next.bookingCloseAt ?? next.startsAt) <= (next.publishAt ?? now)
    )
      throw new InputError("The announcement must post before bookings close.");
    this.save(next);
    withdrawSurplus(this.ctx.storage.sql, next, settings.sharpening.offerExtra);
    withdrawMisfitOffers(this.ctx.storage.sql, next);
    requestOfferSweep(this.ctx.storage);
    if (posted) {
      this.dirty(old.id);
      return { saved: true };
    }
    const orphan = post?.message_id
      ? { channelId: post.channel_id, messageId: post.message_id }
      : undefined;
    this.addPost(
      old.id,
      "session",
      channelId,
      Math.max(now, next.publishAt ?? now),
    );
    this.ctx.storage.sql.exec(
      "UPDATE posts SET attempts = 0, last_error = NULL, message_id = NULL WHERE id = ?",
      old.id,
    );
    return { saved: true, orphan };
  }

  async alarm(): Promise<void> {
    // Finish committed deletions even after a pause or Teams switch-off.
    if (!this.review)
      await drainReplayCleanup(
        this.ctx.storage,
        this.env.HONE_FILM,
        this.serverIdOrNull(),
      );
    this.ctx.storage.sql.exec(
      "DELETE FROM held_forms WHERE until<=?",
      Date.now(),
    );
    // Paused and departed servers do no module ticks.
    if (halted(this.ctx.storage.kv)) {
      await withdrawInterest(this.leagueCore());
      await this.tellRinks();
      if (departed(this.ctx.storage.kv) && this.discordHold() <= Date.now())
        await this.moveLogos(true);
      return this.schedule();
    }
    if (!this.flushing)
      this.flushing = this.deliver().finally(() => {
        this.flushing = undefined;
      });
    await this.flushing;
    await this.heartbeat();
    if (
      !this.review &&
      !this.teamOff() &&
      (studyAlarm(this.ctx.storage.sql) ?? Infinity) <= Date.now()
    ) {
      await drainStudies(
        this.ctx.storage,
        this.env.HONE_FILM,
        this.serverIdOrNull(),
        () => !this.suspended() && !this.teamOff(),
      );
      await this.schedule();
    }
  }
  /** The sharpening tick's series step: at most 10 due series, each in its own transaction. */
  private expandDueSeries(): void {
    for (const row of this.ctx.storage.sql
      .exec<{ template: string; cursor: string; generated: number }>(
        "SELECT template,cursor,generated FROM session_series WHERE wake_at<=? ORDER BY wake_at LIMIT 10",
        Date.now(),
      )
      .toArray()) {
      this.ctx.storage.transactionSync(() =>
        this.expandSeries(JSON.parse(row.template), row.cursor, row.generated),
      );
    }
  }
  private async deliver(): Promise<void> {
    await deliverActivities(
      this.ctx.storage,
      this.env,
      async (member, session) => {
        const guild = this.serverIdOrNull();
        if (
          !guild ||
          this.review ||
          this.suspended() ||
          !(await activityMember(this.env, member, session))
        )
          return null;
        if (this.discordHold() > Date.now())
          throw new Error("Membership temporarily unavailable");
        return guildActor({ id: member }, guild, this.env);
      },
      (actor, app, game) => this.activityFor(actor, app, game),
    );
    // Checks channels stored before slot saves were checked; bounded, and never throws.
    // The sender's channel checks share its reads.
    let reads = SCRUB_READS;
    if (this.discordHold() <= Date.now())
      reads -= await scrubSlotChannels(
        this.ctx.storage,
        this.ctx.storage.kv.get<string>("guild-id"),
        this.env.DISCORD_BOT_TOKEN,
      );
    const enabled = this.enabledModules();
    // With Teams off or broken its tick does not run, and the rink feed is still let go.
    if (!enabled.has("team")) await this.tellRinks();
    if (!this.enabledModules().has("stick-puck"))
      await withdrawInterest(this.leagueCore());
    // Sharpening's tick runs first, so a session it adds publishes in this pass; while it is off, series and requests wait.
    const sharpening = this.modules.find(({ id }) => id === "sharpening");
    if (sharpening && enabled.has("sharpening"))
      await runModuleStep(this.ctx.storage, "sharpening", "tick", () =>
        sharpening.tick({ storage: this.ctx.storage }),
      );
    // A global 429 holds every Discord call, the background syncs included.
    const held = this.discordHold() > Date.now();
    if (!held) {
      await this.syncInstalledGuilds();
      await this.syncMemberPage();
      await this.moveLogos(false);
    }
    this.ctx.storage.sql.exec(
      "DELETE FROM pending_completions WHERE expires_at<=?",
      Date.now(),
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM pending_bookings WHERE expires_at<=?",
      Date.now(),
    );
    dropSettledNotices(this.ctx.storage);
    if (!held && isSnowflake(this.ctx.storage.kv.get<string>("guild-id"))) {
      try {
        await this.syncEquipment();
        this.ctx.storage.kv.delete("equipment-retry");
      } catch {
        this.ctx.storage.kv.put("equipment-retry", Date.now() + 5000);
      }
    }
    this.ctx.storage.sql.exec(
      "DELETE FROM replies WHERE expires_at <= ?",
      Date.now(),
    );
    pruneWebReceipts(this.ctx.storage, Date.now());
    const drawings = { left: DRAWINGS_PER_PASS };
    for (const reply of this.ctx.storage.sql
      .exec<PendingReply>(
        "SELECT * FROM replies WHERE token IS NOT NULL AND next_attempt <= ? LIMIT 20",
        Date.now(),
      )
      .toArray()) {
      if (this.discordHold() > Date.now()) break;
      try {
        let message = JSON.parse(reply.response);
        const deferred = message.equipmentControl as Interaction | undefined;
        // A press stored before equipment sharing moved to the dashboard.
        if (deferred) {
          message = this.equipmentOnDashboard(deferred.member);
          this.ctx.storage.sql.exec(
            "UPDATE replies SET response=? WHERE id=?",
            JSON.stringify(message),
            reply.id,
          );
        } else if (message.channelCheck)
          message = await this.checkedChannel(reply, message);
        const path = `/webhooks/${reply.application_id}/${reply.token}/messages/@original`;
        const core: Core = { storage: this.ctx.storage, env: this.env };
        const drawn = await postPicture(
          core,
          "replies",
          message.pictures?.[0],
          drawings,
          this.ctx.exports.Pictures as unknown as Painter,
        );
        if (drawn === "later") continue;
        const words = () =>
          discordRequest("PATCH", path, outgoing(message, false));
        if (drawn)
          await discordUpload("PATCH", path, outgoing(message, true), [
            drawn.file,
          ]).catch((error) => {
            if (!refusesFile(core, "replies", error)) throw error;
            return words();
          });
        else await words();
        this.ctx.storage.sql.exec(
          "UPDATE replies SET token = NULL WHERE id = ?",
          reply.id,
        );
      } catch (error) {
        if (error instanceof DiscordError && PERMANENT.includes(error.status)) {
          // Retrying a rejected payload cannot succeed; tell the user instead of leaving "thinking…".
          this.ctx.storage.sql.exec(
            "UPDATE replies SET token = NULL WHERE id = ?",
            reply.id,
          );
          console.error(
            JSON.stringify({ event: "reply_rejected", status: error.status }),
          );
          if (error.status === 400)
            await discordRequest(
              "PATCH",
              `/webhooks/${reply.application_id}/${reply.token}/messages/@original`,
              refuse("broke_after", {}, { rows: errorControls() }),
            ).catch(() => {});
        } else
          this.ctx.storage.sql.exec(
            "UPDATE replies SET next_attempt = ?, attempts = attempts + 1 WHERE id = ?",
            Date.now() + this.retry(error, reply.attempts),
            reply.id,
          );
      }
    }
    await this.sweepStrays();
    // A channel the scrub has not verified yet waits for it; the scrub ran first in this pass.
    const waiting = heldChannels(this.ctx.storage);
    this.dropExpiredChannelHolds();
    let sends = 0;
    for (const post of this.ctx.storage.sql
      .exec<Post>(
        `SELECT * FROM posts WHERE active = 1 AND publish_at <= ? AND next_attempt <= ? AND ${LIVE_POSTS} ORDER BY module = 'sharpening' DESC, publish_at, rowid`,
        Date.now(),
        Date.now(),
      )
      .toArray()
      .filter((post) => {
        if (!enabled.has(post.module) || waiting.has(post.channel_id))
          return false;
        const current = this.postPhase(post);
        if (!current.ok) {
          recordKindFailure(this.ctx.storage, post, current.error);
          return false;
        }
        return (
          post.revision !== post.published_revision ||
          post.published_phase !== current.value ||
          post.repost === 1 ||
          post.pin === 1
        );
      })) {
      if (this.discordHold() > Date.now()) break;
      // A channel Discord asked us to wait on is skipped, not waited for: the alarm returns when the hold ends.
      if (this.channelHold(post.channel_id) > Date.now()) continue;
      if (sends++ >= POSTS_PER_PASS) break;
      // A message that may have gone to a channel the post left is looked for first; the read counts as a send.
      if (post.send_channel && post.send_channel !== post.channel_id) {
        if (sends++ >= POSTS_PER_PASS) break;
        if (!(await this.reconcileSent(post))) continue;
      }
      // A channel is written to only once it is verified in this server: read it once first.
      if (!verifiedChannels(this.ctx.storage).has(post.channel_id)) {
        if (reads <= 0 || !post.channel_id) continue;
        reads--;
        try {
          const ours = await verifyPostChannel(
            this.ctx.storage,
            this.serverId(),
            this.env.DISCORD_BOT_TOKEN,
            post.channel_id,
          );
          if (!ours) continue;
        } catch (error) {
          this.ctx.storage.sql.exec(
            "UPDATE posts SET next_attempt = ? WHERE id = ?",
            Date.now() +
              Math.max(
                SCRUB_RETRY_MS,
                error instanceof DiscordError ? error.retryAfterMs : 0,
              ),
            post.id,
          );
          continue;
        }
      }
      await this.publish(post, drawings);
    }
    // Again after the pool sync and the posts, so a hollow that just opened links to a session posted in this pass.
    if (enabled.has("sharpening"))
      await runModuleStep(
        this.ctx.storage,
        "sharpening",
        "requests",
        async () =>
          this.ctx.storage.transactionSync(() => this.fulfilRequests()),
      );
    // Before delivery, so a sub ask's DM queued now goes out in this pass.
    if (enabled.has("team"))
      await runModuleStep(this.ctx.storage, "team", "sweeps", async () =>
        runTeamSweeps(this.leagueCore(), Math.floor(Date.now() / 1000)),
      );
    await this.deliverNotices();
    // Module ticks come after every sharpening step; a throwing one is isolated and backed off.
    for (const module of this.modules)
      if (module.id !== "sharpening" && enabled.has(module.id))
        await runModuleStep(this.ctx.storage, module.id, "tick", () =>
          module.tick(this.leagueCore()),
        );
    await this.schedule();
  }
  // Confirmation buttons carry an interaction id; their session comes from the stored pending state.
  /** A form that opens is remembered for its writer, and forgotten once what it asked for was done. */
  private keepForm(interaction: Interaction, actor: Actor, answer: object) {
    const { type, data } = answer as {
      type?: number;
      data?: Parameters<typeof remember>[2];
    };
    if (type === 9 && data)
      remember(this.ctx.storage.sql, actor.id, data, Date.now());
    // A reply that offers the form again keeps it.
    else if (interaction.type === 5 && !offersForm(answer))
      forget(this.ctx.storage.sql, actor.id, interaction.data?.custom_id ?? "");
  }
  /** The answer to a press that a rule refused. A field a form got wrong offers the form again, still filled in. */
  private refusedPress(
    interaction: Interaction,
    actor: Actor,
    error: InputError,
    rows = this.errorControlsFor(interaction.data?.custom_id, actor),
  ): Message {
    const wrong = modalValue(interaction, error.field ?? "");
    const reopen =
      interaction.type === 5 && wrong
        ? hold(this.ctx.storage.sql, actor.id, interaction, Date.now())
        : undefined;
    const skipped = error instanceof SkippedHour ? error.facts : undefined;
    if (!reopen)
      return refused(
        skipped
          ? says("skipped_hour", skipped)
          : (error.discord ?? error.message),
        rows,
      );
    if (skipped) return refuse("skipped_hour", skipped, { reopen });
    const typed = wrong?.value;
    if (typed && error.discord === UNREAD)
      return refuse(
        "unread",
        error.field === "time"
          ? { typed, kind: "time", like: "18:30" }
          : { typed, kind: "day", like: "2026-12-29" },
        { reopen },
      );
    return refuse("form", { why: error.discord ?? error.message }, { reopen });
  }
  /** The press's transaction threw and was rolled back: for certain, nothing was saved. */
  private rolledBack(rows: MessageRows) {
    console.error(JSON.stringify({ event: "interaction_failed" }));
    return refuse("broke", {}, { rows });
  }
  private errorControlsFor(custom = "", actor?: Actor): MessageRows {
    const pending =
      /^sharpen:(?:finish-(?:confirm|back|cancel)|(?:confirm|revise)-hollow):(\d{17,20})$/.exec(
        custom,
      );
    if (!pending) {
      const manager = actor
        ? computeAccess(actor, this.settings(), this.sharpeningOn()).manager
        : undefined;
      const alertTeam = /^tm:alert:([0-9a-z._-]{1,40}):/.exec(custom)?.[1];
      return errorControls(
        custom,
        manager,
        manager && alertTeam
          ? dashboardLink(this.leagueCore(), alertTeam)
          : undefined,
      );
    }
    const table = custom.includes("finish-")
      ? "pending_completions"
      : "pending_bookings";
    const row = this.ctx.storage.sql
      .exec<{ session_id: string }>(
        `SELECT session_id FROM ${table} WHERE id=?`,
        pending[1],
      )
      .toArray()[0];
    return errorControls(row ? `sharpen:view:${row.session_id}` : custom);
  }
  private postPhase(post: Post): KindResult<string> {
    return callKind(() =>
      this.kind(post).phase({ storage: this.ctx.storage }, post),
    );
  }
  private readonly routeFailed = new Set<string>();
  /** The module that answers this interaction; a throwing owns() leaves it to the Workshop and is logged once. */
  private moduleFor(i: Interaction): Module | undefined {
    for (const module of this.modules) {
      try {
        if (module.owns(i)) return module;
      } catch (error) {
        if (this.routeFailed.has(module.id)) continue;
        this.routeFailed.add(module.id);
        console.error(
          JSON.stringify({
            event: "module_route_failed",
            module: module.id,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }
  }
  /**
   * Turn a module on or off (settings design 2.3): server administrators only, inside the
   * caller's transaction, audited. The same state again changes nothing.
   * Sharpening is not turned off while a session is in progress; on turn-on its
   * held notices are spread out so they do not go out in one burst.
   */
  private submitModuleState(
    actor: Actor,
    settings: Settings,
    payload: Record<string, unknown>,
  ) {
    if (!canSwitchModules(computeAccess(actor, settings)))
      throw new InputError("Only a server administrator can change this.");
    const module = payload.module;
    const on = typeof payload.on === "boolean" ? payload.on : undefined;
    if (!isModuleId(module) || on === undefined)
      throw new InputError("Couldn’t change modules. Try again.");
    if (module === "team" && on && teamBroken({ storage: this.ctx.storage }))
      throw new InputError(TEAMS_UNAVAILABLE_NOTICE);
    const stored = modulesOf(this.ctx.storage);
    if (moduleOn(stored, module) === on) return;
    const now = Date.now();
    if (module === "sharpening" && !on && this.sessionInProgress(now))
      throw new InputError(SESSION_IN_PROGRESS);
    setModule(this.ctx.storage, module, on, actor.id, now);
    if (on)
      markTurnedOn(
        this.ctx.storage,
        module,
        this.ctx.storage.kv.get("settings") !== undefined,
        now,
      );
    this.ctx.storage.sql.exec(
      "INSERT INTO module_audit (subject, before, after, actor_id, at) VALUES (?, ?, ?, ?, ?)",
      `module:${module}`,
      on ? "off" : "on",
      on ? "on" : "off",
      actor.id,
      Math.floor(now / 1000),
    );
    // Published team posts stay as they are; nothing unpublished goes out. The planner rebuilds them on turn-on.
    if (module === "team" && !on) {
      this.ctx.storage.sql.exec(
        "UPDATE posts SET active = 0 WHERE module = 'team' AND message_id IS NULL AND active = 1",
      );
      this.ctx.storage.sql.exec("DELETE FROM notices WHERE module = 'team'");
    }
    if (module === "sharpening" && on) {
      const sql = this.ctx.storage.sql;
      // A session that started while off was never announced, and is not announced now.
      for (const row of sql
        .exec<{ id: string; config: string }>(
          "SELECT posts.id, sessions.config FROM posts JOIN sessions ON sessions.id = posts.id WHERE posts.module = 'sharpening' AND posts.kind = 'session' AND posts.message_id IS NULL AND posts.active = 1",
        )
        .toArray())
        if ((JSON.parse(row.config) as SessionConfig).startsAt * 1000 <= now)
          sql.exec("UPDATE posts SET active = 0 WHERE id = ?", row.id);
      // Posts that came due while off go out ten at a time, five seconds apart.
      sql
        .exec<{ id: string }>(
          "SELECT id FROM posts WHERE module = 'sharpening' AND active = 1 AND publish_at <= ? ORDER BY publish_at, rowid",
          now,
        )
        .toArray()
        .forEach(({ id }, index) => {
          sql.exec(
            "UPDATE posts SET next_attempt = MAX(next_attempt, ?) WHERE id = ?",
            now + Math.floor(index / 10) * 5000,
            id,
          );
        });
    }
    // Held notices go out ten at a time, five seconds apart, in the order they were due.
    if (module === "sharpening" && on)
      this.ctx.storage.sql
        .exec<{ id: string }>(
          "SELECT id FROM notices WHERE module = 'sharpening' ORDER BY next_attempt, id",
        )
        .toArray()
        .forEach(({ id }, index) => {
          this.ctx.storage.sql.exec(
            "UPDATE notices SET next_attempt = MAX(next_attempt, ?) WHERE id = ?",
            now + Math.floor(index / 10) * 5000,
            id,
          );
        });
  }
  /** Teams off: the league feed refuses whatever this server still has queued (5.1), and nothing new is planned. */
  private async tellRinks() {
    try {
      await settleRinks(this.leagueCore());
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: "rink_settle_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
  private async afterModuleSwitch(guildId: string) {
    if (!this.enabledModules().has("stick-puck"))
      await withdrawInterest(this.leagueCore());
    if (this.enabledModules().has("team")) return;
    this.ctx.storage.kv.delete("league-plan");
    await this.tellRinks();
    await Promise.all(
      LEAGUE_SOURCE_IDS.map((source) =>
        this.env.LEAGUE_FEEDS.getByName(source)
          .scope(guildId, "off")
          .catch(() => {}),
      ),
    );
  }
  /**
   * Whether a session is between its start and the end of its work window, or a finish is
   * still waiting for its confirm. Only sessions that started within the longest possible
   * work window (twenty slots of the longest slot length, plus the grace) are read.
   */
  private sessionInProgress(now: number): boolean {
    const seconds = Math.floor(now / 1000);
    if (
      this.ctx.storage.sql
        .exec("SELECT 1 FROM pending_completions WHERE expires_at > ?", now)
        .toArray().length
    )
      return true;
    const longest = workEndsAt({ startsAt: 0, capacity: 20, slotMinutes: 30 });
    return this.ctx.storage.sql
      .exec<{ config: string }>(
        "SELECT config FROM sessions WHERE json_extract(config, '$.startsAt') <= ? AND json_extract(config, '$.startsAt') > ?",
        seconds,
        seconds - longest,
      )
      .toArray()
      .some(
        (row) =>
          sessionLifecycle(JSON.parse(row.config) as SessionConfig, seconds) ===
          "working",
      );
  }
  /** What Settings shows on the Teams row. */
  private teamModuleStatus(assignable: Assignable) {
    const counts = this.ctx.storage.sql
      .exec<{ teams: number }>(
        "SELECT COUNT(*) AS teams FROM teams WHERE archived_at IS NULL",
      )
      .toArray()[0];
    // Only links to a role the guild still has and can give count; when Discord cannot say, none does.
    const withRole = new Set(
      this.ctx.storage.sql
        .exec<{ team_id: string; role_id: string }>(
          "SELECT team_roles.team_id, team_roles.role_id FROM team_roles JOIN teams ON teams.id = team_roles.team_id WHERE teams.archived_at IS NULL",
        )
        .toArray()
        .filter(
          (row) =>
            assignable !== "failed" &&
            (!assignable || assignable.has(row.role_id)),
        )
        .map((row) => row.team_id),
    ).size;
    const broken = teamBroken({ storage: this.ctx.storage });
    return {
      broken,
      teams: counts?.teams ?? 0,
      withRole,
      counts: broken
        ? { games: 0, teams: 0, posts: 0, channels: 0, now: 0 }
        : turnOnCounts(
            { storage: this.ctx.storage },
            Math.floor(Date.now() / 1000),
          ),
      noChannel: this.ctx.storage.sql
        .exec<{ id: string; name: string }>(
          "SELECT id, name FROM teams WHERE archived_at IS NULL AND id IN (SELECT team_id FROM team_roles) ORDER BY name",
        )
        .toArray()
        .filter(
          (row) => !teamPostChannel({ storage: this.ctx.storage }, row.id),
        )
        .map((row) => row.name),
    };
  }
  private readonly enabledFailed = new Set<string>();
  /** Modules whose posts may run; a throwing enabled() counts as disabled and is logged once. */
  /** What the enabled modules add to this member's profile card; a module that throws adds nothing. */
  private profileSection(actor: Actor): ProfileSection | null {
    const enabled = this.enabledModules();
    const sections: ProfileSection[] = [];
    for (const module of this.modules) {
      if (!module.profileSection || !enabled.has(module.id)) continue;
      try {
        const personId = personOf(this.ctx.storage.sql, actor.id);
        if (!personId) continue;
        const section = module.profileSection(
          { storage: this.ctx.storage },
          personId,
          computeAccess(actor, this.settings(), this.sharpeningOn()),
        );
        if (section) sections.push(section);
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "module_profile_failed",
            module: module.id,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }
    return sections.length
      ? {
          lines: sections.flatMap((section) => section.lines),
          buttons: sections.flatMap((section) => section.buttons),
        }
      : null;
  }
  private enabledModules(): Set<string> {
    const ids = new Set<string>();
    for (const module of this.modules) {
      try {
        if (module.enabled({ storage: this.ctx.storage })) ids.add(module.id);
      } catch (error) {
        if (this.enabledFailed.has(module.id)) continue;
        this.enabledFailed.add(module.id);
        console.error(
          JSON.stringify({
            event: "module_enabled_failed",
            module: module.id,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }
    return ids;
  }
  private kind(post: Post): PostKind {
    const kind = this.kinds.get(post.kind);
    if (!kind) throw new Error(`Unknown post kind ${post.kind}`);
    return kind;
  }
  /** A first message may have gone out to a channel the post has since left, with no id stored. The recorded intent (send_channel) names that channel: one read of its recent messages finds the bot's own by nonce or by the post's own control ids, and queues it as a stray. Nothing is ever sent to find it. send_channel is cleared only together with the outcome. Returns false while the old channel is held, so the post waits instead of losing its trail. */
  private async reconcileSent(post: Post): Promise<boolean> {
    const sentTo = post.send_channel;
    if (!sentTo || sentTo === post.channel_id || post.message_id) return true;
    const now = Date.now();
    const wait = Math.max(this.discordHold(), this.channelHold(sentTo));
    if (wait > now) {
      this.ctx.storage.sql.exec(
        "UPDATE posts SET next_attempt = ? WHERE id = ?",
        wait,
        post.id,
      );
      return false;
    }
    const sql = this.ctx.storage.sql;
    const settle = (found?: string) =>
      this.ctx.storage.transactionSync(() => {
        if (found)
          sql.exec(
            "INSERT OR IGNORE INTO post_strays (message_id, channel_id, post_id) VALUES (?, ?, ?)",
            found,
            sentTo,
            post.id,
          );
        sql.exec(
          "UPDATE posts SET send_channel = NULL WHERE id = ? AND send_channel = ?",
          post.id,
          sentTo,
        );
      });
    try {
      if (!verifiedChannels(this.ctx.storage).has(sentTo)) {
        settle();
        return true;
      }
      const nonce = await this.postNonceFor(post, sentTo);
      const marks = [
        post.id,
        sql
          .exec<{ subject: string | null }>(
            "SELECT subject FROM posts WHERE id = ?",
            post.id,
          )
          .toArray()[0]?.subject,
      ].filter((mark): mark is string => Boolean(mark));
      const recent = await discordRequest<
        {
          id: string;
          nonce?: string;
          author?: { id?: string };
          components?: unknown;
        }[]
      >(
        "GET",
        `/channels/${sentTo}/messages?limit=50`,
        undefined,
        this.env.DISCORD_BOT_TOKEN,
        undefined,
        (rate) => this.noteChannelRate(sentTo, rate),
      );
      const found = recent?.find(
        (message) =>
          message.author?.id === this.env.DISCORD_APPLICATION_ID &&
          (message.nonce === nonce ||
            [
              ...JSON.stringify(message.components ?? []).matchAll(
                /"custom_id":"([^"]*)"/g,
              ),
            ].some(([, id]) =>
              marks.some((mark) => id?.split(":").includes(mark)),
            )) &&
          // Another post's live message is never a stray.
          !sql
            .exec("SELECT 1 FROM posts WHERE message_id = ?", message.id)
            .toArray().length,
      );
      if (!found)
        console.error(JSON.stringify({ event: "post_stray_unknown" }));
      settle(found?.id);
    } catch (error) {
      if (error instanceof DiscordError && error.status === 429) {
        if (error.global)
          this.ctx.storage.kv.put(
            "discord-hold",
            Date.now() + error.retryAfterMs,
          );
        else this.holdChannel(sentTo, Date.now() + error.retryAfterMs);
        sql.exec(
          "UPDATE posts SET next_attempt = ? WHERE id = ?",
          Date.now() + Math.max(1000, error.retryAfterMs),
          post.id,
        );
        return false;
      }
      // The channel may be gone or closed to the bot: nothing more to do for it.
      console.error(JSON.stringify({ event: "post_stray_unknown" }));
      settle();
    }
    return true;
  }
  private postNonceFor(post: Post, channel: string) {
    return postNonce(post.id, post.generation, channel);
  }
  /** Takes down each message a post sent to a channel it had left. Gone already counts as done; any other failure keeps the row and tries again later. Never touches the post. */
  private async sweepStrays(): Promise<void> {
    const sql = this.ctx.storage.sql;
    for (const stray of sql
      .exec<{
        message_id: string;
        channel_id: string;
        attempts: number;
      }>(
        "SELECT message_id, channel_id, attempts FROM post_strays WHERE next_attempt <= ? ORDER BY rowid",
        Date.now(),
      )
      .toArray()) {
      try {
        await discordRequest(
          "DELETE",
          `/channels/${stray.channel_id}/messages/${stray.message_id}`,
          undefined,
          this.env.DISCORD_BOT_TOKEN,
        );
      } catch (error) {
        const gone = error instanceof DiscordError && error.status === 404;
        const permanent =
          error instanceof DiscordError && PERMANENT.includes(error.status);
        if (!gone && (permanent || stray.attempts + 1 >= STRAY_ATTEMPTS))
          console.error(
            JSON.stringify({
              event: "post_stray_dropped",
              status: error instanceof DiscordError ? error.status : 0,
            }),
          );
        else if (!gone) {
          sql.exec(
            "UPDATE post_strays SET next_attempt = ?, attempts = attempts + 1 WHERE message_id = ?",
            Date.now() + this.retry(error, stray.attempts),
            stray.message_id,
          );
          continue;
        }
      }
      sql.exec(
        "DELETE FROM post_strays WHERE message_id = ?",
        stray.message_id,
      );
    }
  }
  private async publish(
    queued: Post,
    drawings: { left: number },
  ): Promise<void> {
    let post = queued;
    const current = this.postPhase(post);
    if (!current.ok) {
      recordKindFailure(this.ctx.storage, post, current.error);
      return;
    }
    const currentPhase = current.value;
    // Nothing is sent, edited or pinned in a channel that is not verified in this server.
    if (!verifiedChannels(this.ctx.storage).has(post.channel_id)) return;
    if (
      post.revision === post.published_revision &&
      post.published_phase === currentPhase &&
      post.repost !== 1 &&
      post.pin !== 1
    )
      return;
    // Every post links into its own server, whatever its kind.
    const rendered = callKind(() =>
      forServer(this.ctx.storage, () =>
        this.kind(post).render({ storage: this.ctx.storage }, post),
      ),
    );
    if (!rendered.ok) {
      recordKindFailure(this.ctx.storage, post, rendered.error);
      return;
    }
    const message = rendered.value;
    if (!message) {
      this.ctx.storage.sql.exec(
        "UPDATE posts SET active = 0, original = NULL WHERE id = ?",
        post.id,
      );
      return;
    }
    // How a new message arrives; an edit and the answer to a press never ring and never wait.
    const kind = this.kind(post);
    const arrival = callKind(() => ({
      ring:
        typeof kind.ring === "function"
          ? kind.ring(
              { storage: this.ctx.storage },
              // A post that has its message can only be sent once more.
              post.message_id
                ? { ...post, generation: post.generation + 1 }
                : post,
            )
          : kind.ring,
      clock: this.clubClock(
        kind.startsAt?.({ storage: this.ctx.storage }, post),
      ),
    }));
    if (!arrival.ok) {
      recordKindFailure(this.ctx.storage, post, arrival.error);
      return;
    }
    const { ring, clock } = arrival.value;
    // What was already tried is never held: by morning Discord no longer knows its nonce.
    const tried = !!post.send_channel || post.attempts > 0;
    if (!post.message_id && !post.original && !tried) {
      const morning = waitsUntil(ring, clock);
      if (morning) {
        this.ctx.storage.sql.exec(
          "UPDATE posts SET next_attempt = ? WHERE id = ?",
          morning,
          post.id,
        );
        return;
      }
    }
    // The picture is made before anything is written or deleted.
    const core: Core = { storage: this.ctx.storage, env: this.env };
    let drawn: Drawn | null = null;
    if (
      message.pictures &&
      (post.repost === 1 ||
        post.revision !== post.published_revision ||
        post.published_phase !== currentPhase)
    ) {
      const made = await postPicture(
        core,
        post.channel_id,
        message.pictures[0],
        drawings,
        this.ctx.exports.Pictures as unknown as Painter,
      );
      if (made === "later") return;
      drawn = made;
      // Making it may have let other work in: a post that moved or closed waits for the next pass.
      const now = this.ctx.storage.sql
        .exec<Post>("SELECT * FROM posts WHERE id = ?", post.id)
        .toArray()[0];
      if (
        !now?.active ||
        now.channel_id !== post.channel_id ||
        now.message_id !== post.message_id
      )
        return;
    }
    // A repost is recorded before the DELETE, so a restart in between finds it and finishes.
    let reposting = post.repost === 1;
    if (
      !reposting &&
      post.message_id &&
      post.published_phase !== currentPhase
    ) {
      const decision = callKind(
        () =>
          this.kind(post).repost?.({ storage: this.ctx.storage }, post) ??
          false,
      );
      if (!decision.ok) {
        recordKindFailure(this.ctx.storage, post, decision.error);
        return;
      }
      if (decision.value) {
        reposting = true;
        this.ctx.storage.sql.exec(
          "UPDATE posts SET repost = 1 WHERE id = ?",
          post.id,
        );
      }
    }
    // A repost waits as a whole, before the DELETE: the old card stays up for the night.
    if (reposting && post.message_id && !post.attempts) {
      const morning = waitsUntil(ring, clock);
      if (morning) {
        this.ctx.storage.sql.exec(
          "UPDATE posts SET next_attempt = ? WHERE id = ?",
          morning,
          post.id,
        );
        return;
      }
    }
    // Only the first publish may mention; reposts and edits never ping.
    let mentions: AllowedMentions | undefined;
    if (!post.message_id && post.generation === 0) {
      const named = callKind(() =>
        this.kind(post).mentions?.({ storage: this.ctx.storage }, post),
      );
      if (!named.ok) {
        recordKindFailure(this.ctx.storage, post, named.error);
        return;
      }
      mentions = named.value;
    }
    // Only a message create or edit in the channel speaks for the channel's bucket.
    let writing = false;
    try {
      if (reposting && post.message_id) {
        try {
          await discordRequest(
            "DELETE",
            `/channels/${post.channel_id}/messages/${post.message_id}`,
            undefined,
            this.env.DISCORD_BOT_TOKEN,
          );
        } catch (error) {
          // Already gone counts as deleted.
          if (!(error instanceof DiscordError && error.status === 404))
            throw error;
        }
        // The send counts as begun, so a restart does not hold it; and nothing is
        // published any more, so a failed resend is tried again.
        this.ctx.storage.sql.exec(
          "UPDATE posts SET message_id = NULL, generation = generation + 1, repost = 0, attempts = 0, send_channel = channel_id, published_revision = -1 WHERE id = ?",
          post.id,
        );
        post = {
          ...post,
          message_id: null,
          generation: post.generation + 1,
          repost: 0,
          attempts: 0,
          send_channel: post.channel_id,
          published_revision: -1,
        };
      }
      let messageId = post.message_id;
      if (
        reposting ||
        post.revision !== post.published_revision ||
        post.published_phase !== currentPhase
      ) {
        const original =
          post.original && post.expires_at > Date.now()
            ? (JSON.parse(post.original) as {
                applicationId: string;
                token: string;
              })
            : null;
        if (!post.message_id && !original) {
          // Intent first: a restart between the POST and its write still knows where it went.
          this.ctx.storage.sql.exec(
            "UPDATE posts SET send_channel = ? WHERE id = ? AND channel_id = ?",
            post.channel_id,
            post.id,
            post.channel_id,
          );
        }
        const path = post.message_id
          ? `/channels/${post.channel_id}/messages/${post.message_id}`
          : original
            ? `/webhooks/${original.applicationId}/${original.token}/messages/@original`
            : `/channels/${post.channel_id}/messages`;
        writing = !original;
        const nonce =
          !post.message_id && !original
            ? await this.postNonceFor(post, post.channel_id)
            : undefined;
        const send = (file: Drawn["file"] | undefined) => {
          const method = post.message_id || original ? "PATCH" : "POST";
          const words = {
            ...outgoing(message, !!file),
            // An edit in words drops the file the message had.
            ...(!file &&
            post.message_id &&
            (post.picture_key || post.attachment_id)
              ? { attachments: [] }
              : {}),
            allowed_mentions: noMentions,
            ...(nonce ? { nonce, enforce_nonce: true } : {}),
          };
          const payload =
            method === "POST" ? rung(ring, words, mentions) : words;
          const token =
            original && !post.message_id
              ? undefined
              : this.env.DISCORD_BOT_TOKEN;
          const onRate = original
            ? undefined
            : (rate: RateInfo) => this.noteChannelRate(post.channel_id, rate);
          type Sent = {
            id: string;
            channel_id?: string;
            attachments?: { id: string }[];
          };
          return file
            ? discordUpload<Sent>(method, path, payload, [file], token, onRate)
            : discordRequest<Sent>(
                method,
                path,
                payload,
                token,
                undefined,
                onRate,
              );
        };
        let result: Awaited<ReturnType<typeof send>>;
        try {
          result = await send(drawn?.file);
        } catch (error) {
          // The words alone go once, and their answer is the card's.
          if (!drawn || !refusesFile(core, post.channel_id, error)) throw error;
          drawn = null;
          result = await send(undefined);
        }
        writing = false;
        messageId = result?.id ?? null;
        if (!messageId) throw new Error("Missing Discord message ID");
        if (
          !post.message_id &&
          !original &&
          result?.channel_id &&
          result.channel_id !== post.channel_id
        ) {
          // Not in the channel asked for: never the post. Take it down; the next tick sends again.
          this.ctx.storage.transactionSync(() => {
            this.ctx.storage.sql.exec(
              "INSERT OR IGNORE INTO post_strays (message_id, channel_id, post_id) VALUES (?, ?, ?)",
              messageId,
              result.channel_id,
              post.id,
            );
            this.ctx.storage.sql.exec(
              "UPDATE posts SET send_channel = NULL WHERE id = ?",
              post.id,
            );
          });
          return;
        }
        const wrote = this.ctx.storage.sql.exec(
          "UPDATE posts SET message_id = ?, original = NULL, published_revision = ?, published_phase = ?, picture_key = ?, attachment_id = ?, attempts = 0, next_attempt = 0, last_error = NULL, send_channel = NULL WHERE id = ? AND channel_id = ?",
          messageId,
          post.revision,
          currentPhase,
          drawn?.key ?? null,
          result?.attachments?.[0]?.id ?? null,
          post.id,
          post.channel_id,
        ).rowsWritten;
        if (wrote) this.touchGameOfPost(post);
        if (!wrote) {
          // The post moved to another channel while this message was on its way: the message
          // does not belong to it. Record it in this same step; the alarm takes it down, and
          // the next tick posts in the new channel.
          this.ctx.storage.sql.exec(
            "INSERT OR IGNORE INTO post_strays (message_id, channel_id, post_id) VALUES (?, ?, ?)",
            messageId,
            post.channel_id,
            post.id,
          );
          this.ctx.storage.sql.exec(
            "UPDATE posts SET send_channel = NULL WHERE id = ?",
            post.id,
          );
          return;
        }
      }
      if (post.pin === 1 && messageId) {
        try {
          await discordRequest(
            "PUT",
            `/channels/${post.channel_id}/messages/pins/${messageId}`,
            undefined,
            this.env.DISCORD_BOT_TOKEN,
          );
          this.ctx.storage.sql.exec(
            "UPDATE posts SET pin = 2 WHERE id = ?",
            post.id,
          );
        } catch (error) {
          // 400 is a full pin list (code 30003): the post itself is fine.
          if (
            error instanceof DiscordError &&
            PERMANENT.includes(error.status)
          ) {
            this.ctx.storage.sql.exec(
              "UPDATE posts SET pin = -1 WHERE id = ?",
              post.id,
            );
            console.error(
              JSON.stringify({
                event: "panel_pin_failed",
                status: error.status,
              }),
            );
          } else throw error;
        }
      }
    } catch (error) {
      // A definite refusal means Discord created nothing: the intent is settled with it.
      if (
        !post.message_id &&
        error instanceof DiscordError &&
        error.status >= 400 &&
        error.status < 500
      )
        this.ctx.storage.sql.exec(
          "UPDATE posts SET send_channel = NULL WHERE id = ?",
          post.id,
        );
      if (
        writing &&
        error instanceof DiscordError &&
        error.status === 429 &&
        !error.global
      )
        this.refuseChannel(post, error.retryAfterMs);
      const permanent =
        error instanceof DiscordError && PERMANENT.includes(error.status);
      // A post nobody has seen yet stops after POST_ATTEMPTS; a published one keeps retrying, slowly.
      if (
        permanent ||
        (!post.message_id && post.attempts + 1 >= POST_ATTEMPTS)
      ) {
        this.ctx.storage.sql.exec(
          "UPDATE posts SET active = 0, original = NULL, attempts = attempts + 1, last_error = ? WHERE id = ?",
          !(error instanceof DiscordError) || !permanent
            ? POST_FAILED
            : error.status === 403
              ? POST_DENIED
              : error.status === 404
                ? post.message_id
                  ? POST_DELETED
                  : POST_NO_CHANNEL
                : POST_REJECTED,
          post.id,
        );
        this.touchGameOfPost(post);
        console.error(
          JSON.stringify({
            event: "post_unavailable",
            status: error instanceof DiscordError ? error.status : 0,
          }),
        );
        if (!post.message_id && post.original && post.expires_at > Date.now()) {
          const original = JSON.parse(post.original) as {
            applicationId: string;
            token: string;
          };
          await discordRequest(
            "PATCH",
            `/webhooks/${original.applicationId}/${original.token}/messages/@original`,
            refuse(
              "channel_closed",
              {},
              {
                channel: `https://discord.com/channels/${this.ctx.storage.kv.get<string>("guild-id")}/${post.channel_id}`,
              },
            ),
          ).catch(() => {});
        }
      } else {
        this.ctx.storage.sql.exec(
          "UPDATE posts SET next_attempt = ?, attempts = attempts + 1, last_error = ? WHERE id = ?",
          Date.now() +
            Math.max(
              this.retry(error, post.attempts),
              post.attempts + 1 >= POST_ATTEMPTS ? 3_600_000 : 0,
            ),
          error instanceof DiscordError
            ? `Discord returned ${error.status}.`
            : "Discord did not respond.",
          post.id,
        );
      }
    }
  }
  /** A game's post stopped or was sent: the game's Game Day revision moves with it, in the same step as the post's own write. */
  private touchGameOfPost(post: Pick<Post, "module" | "id">) {
    if (post.module !== "team" || !post.id.startsWith("game:")) return;
    const game = this.ctx.storage.sql
      .exec<{ subject: string | null }>(
        "SELECT subject FROM posts WHERE id = ?",
        post.id,
      )
      .toArray()[0]?.subject;
    if (game) touchGame(this.ctx.storage.sql, game);
  }
  private discordHold(): number {
    return this.ctx.storage.kv.get<number>("discord-hold") ?? 0;
  }
  /** When a channel may be written to again; 0 when Discord has not asked us to wait. */
  private channelHold(channel: string): number {
    const now = Date.now();
    let until =
      this.ctx.storage.kv.get<number>(`${CHANNEL_HOLD}${channel}`) ?? 0;
    const refusal = this.ctx.storage.kv.get<{ until: number; post: string }>(
      `${CHANNEL_REFUSAL}${channel}`,
    );
    // A 429 holds the channel only while the refused post is still backing off: retrying it by hand lifts the hold.
    if (
      refusal &&
      refusal.until > until &&
      refusal.until > now &&
      this.ctx.storage.sql
        .exec(
          "SELECT 1 FROM posts WHERE id = ? AND next_attempt > ?",
          refusal.post,
          now,
        )
        .toArray().length
    )
      until = refusal.until;
    return until;
  }
  private holdChannel(channel: string, until: number): void {
    until = Math.min(until, Date.now() + CHANNEL_HOLD_MAX_MS);
    if (until > this.channelHold(channel))
      this.ctx.storage.kv.put(`${CHANNEL_HOLD}${channel}`, until);
  }
  /** A channel whose bucket is empty is held until Discord says it refills. */
  private noteChannelRate(channel: string, rate: RateInfo): void {
    if (rate.remaining <= 0)
      this.holdChannel(channel, Date.now() + rate.resetAfterMs);
  }
  /** A 429 on a post's own write holds its channel for Discord's wait alone; the post keeps its own backoff. */
  private refuseChannel(post: Pick<Post, "id" | "channel_id">, waitMs: number) {
    this.ctx.storage.kv.put(`${CHANNEL_REFUSAL}${post.channel_id}`, {
      until:
        Date.now() + Math.min(CHANNEL_HOLD_MAX_MS, waitMs > 0 ? waitMs : 1000),
      post: post.id,
    });
  }
  private dropExpiredChannelHolds(): void {
    const now = Date.now();
    for (const [key, until] of this.ctx.storage.kv.list<number>({
      prefix: CHANNEL_HOLD,
    }))
      if (until <= now) this.ctx.storage.kv.delete(key);
    for (const [key, refusal] of this.ctx.storage.kv.list<{ until: number }>({
      prefix: CHANNEL_REFUSAL,
    }))
      if (refusal.until <= now) this.ctx.storage.kv.delete(key);
  }
  private retry(error: unknown, attempts: number): number {
    if (error instanceof DiscordError && error.global)
      this.ctx.storage.kv.put("discord-hold", Date.now() + error.retryAfterMs);
    console.warn(
      JSON.stringify({
        event: "discord_delivery_retry",
        status: error instanceof DiscordError ? error.status : 0,
        attempt: attempts + 1,
      }),
    );
    return Math.max(
      Math.min(60_000, 1000 * 2 ** Math.min(attempts, 6)),
      error instanceof DiscordError ? error.retryAfterMs : 0,
    );
  }
  /** Wakes to delete the first held form to expire. */
  private heldWake(now: number): number[] {
    const { next } = this.ctx.storage.sql
      .exec<{ next: number | null }>(
        "SELECT MIN(until) AS next FROM held_forms",
      )
      .one();
    return next === null ? [] : [Math.max(now + 100, next)];
  }
  private async schedule(): Promise<void> {
    if (this.review) return;
    const cleanup = this.serverIdOrNull()
      ? replayCleanupWake(this.ctx.storage.sql)
      : undefined;
    if (halted(this.ctx.storage.kv)) {
      clearActivities(this.ctx.storage);
      const core = { storage: this.ctx.storage };
      const wake = [...rinkWake(core), ...withdrawalWake(core)];
      if (cleanup !== undefined) wake.push(cleanup);
      wake.push(...this.absenceWake(Date.now()), ...this.heldWake(Date.now()));
      if (wake.length)
        return this.ctx.storage.setAlarm(
          Math.max(Date.now() + 100, Math.min(...wake)),
        );
      return this.ctx.storage.deleteAlarm();
    }
    const now = Date.now();
    const times = [...this.absenceWake(now), ...this.heldWake(now)];
    if (cleanup !== undefined) times.push(Math.max(now + 100, cleanup));
    if (this.serverIdOrNull() && !this.teamOff()) {
      const study = studyAlarm(this.ctx.storage.sql);
      if (study !== undefined) times.push(Math.max(now + 250, study));
    }
    const activity = nextActivity(this.ctx.storage);
    if (activity !== null) times.push(Math.max(now + 100, activity));
    const sync = this.ctx.storage.kv.get<{ next: number }>("member-sync");
    if (sync) times.push(Math.max(now + 100, sync.next, this.discordHold()));
    const guildSync = this.ctx.storage.kv.get<{ next: number }>("guild-sync");
    if (guildSync)
      times.push(Math.max(now + 100, guildSync.next, this.discordHold()));
    const scrub = scrubWake(this.ctx.storage);
    if (scrub !== undefined)
      times.push(Math.max(now + 100, scrub, this.discordHold()));
    const retry = this.ctx.storage.kv.get<number>("equipment-retry");
    // An older Workshop could detach with undelivered changes. They can run only if it rejoins that pool.
    const equipment = this.serverIdOrNull()
      ? nextEquipmentAttempt(this.ctx.storage.sql, this.equipmentId())
      : undefined;
    if (retry !== undefined || equipment !== undefined)
      times.push(
        Math.max(now + 100, retry ?? 0, equipment ?? 0, this.discordHold()),
      );
    const strays = this.ctx.storage.sql
      .exec<{ next: number | null }>(
        "SELECT MIN(next_attempt) AS next FROM post_strays",
      )
      .one();
    if (strays.next !== null)
      times.push(Math.max(now + 100, strays.next, this.discordHold()));
    const enabled = this.enabledModules();
    const held = heldChannels(this.ctx.storage);
    for (const post of this.ctx.storage.sql
      .exec<Post>(`SELECT * FROM posts WHERE active = 1 AND ${LIVE_POSTS}`)
      .toArray()) {
      // The scrub's own wake covers a post held for its channel.
      if (!enabled.has(post.module) || held.has(post.channel_id)) continue;
      if (post.publish_at > now) {
        times.push(post.publish_at);
        continue;
      }
      const current = this.postPhase(post);
      if (!current.ok) {
        // Read only: the alarm records the failure when the attempt is due.
        times.push(Math.max(now + 100, post.next_attempt, this.discordHold()));
        continue;
      }
      if (
        post.revision !== post.published_revision ||
        post.published_phase !== current.value ||
        post.repost === 1 ||
        post.pin === 1
      )
        times.push(
          Math.max(
            now + 100,
            post.next_attempt,
            this.discordHold(),
            this.channelHold(post.channel_id),
          ),
        );
      // A throwing edges() only means no future wake from it; the post is not retried for that.
      const edges = callKind(() =>
        this.kind(post).edges({ storage: this.ctx.storage }, post),
      );
      if (edges.ok)
        for (const time of edges.value) if (time > now) times.push(time);
    }
    for (const module of this.modules)
      if (enabled.has(module.id))
        for (const time of moduleWake(this.ctx.storage, module))
          times.push(Math.max(now + 100, time));
    if (!enabled.has("stick-puck"))
      times.push(...withdrawalWake({ storage: this.ctx.storage }));
    // The rink feed is let go while Teams is off or broken, which no module wake covers.
    if (!enabled.has("team"))
      for (const time of rinkWake({ storage: this.ctx.storage }))
        times.push(Math.max(now + 100, time));
    // An overdue sweep runs now; one that threw waits for its backoff, not a spin.
    const sweep = enabled.has("team") ? teamWake(this.ctx.storage.sql) : null;
    if (sweep !== null)
      times.push(
        Math.max(
          now + 100,
          sweep * 1000,
          activeBackoff(this.ctx.storage, "team", "sweeps")?.until ?? 0,
        ),
      );
    const notices = this.ctx.storage.sql
      .exec<{ next: number | null }>(
        `SELECT MIN(next_attempt) AS next FROM notices WHERE module IN (${[...enabled].map(() => "?").join(",")}) AND NOT (? AND id LIKE 'offer:%')`,
        ...enabled,
        offersOn(this.ctx.storage) ? 0 : 1,
      )
      .one();
    if (notices.next !== null)
      times.push(Math.max(now + 100, notices.next, this.discordHold()));
    const settled = settledNoticesDue(this.ctx.storage);
    if (settled !== undefined) times.push(Math.max(now + 100, settled));
    const replies = this.ctx.storage.sql
      .exec<{ next_attempt: number | null; expires_at: number | null }>(
        "SELECT MIN(CASE WHEN token IS NOT NULL THEN next_attempt END) AS next_attempt, MIN(expires_at) AS expires_at FROM replies",
      )
      .one();
    if (replies.next_attempt !== null)
      times.push(Math.max(now + 100, replies.next_attempt, this.discordHold()));
    if (replies.expires_at !== null)
      times.push(Math.max(now + 100, replies.expires_at));
    if (times.length) await this.ctx.storage.setAlarm(Math.min(...times));
    else await this.ctx.storage.deleteAlarm();
  }
}
