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
  type GuildLists,
  hasPanelPermissions,
  hasPostPermissions,
  healthReads,
  type KnownLists,
  knownSlotHealth,
  memberMayPost,
  readGuildList,
  rightsOn,
  slotHealth,
  validateSlotChannel,
} from "./channel-permissions";
import {
  ACCESS_ERRORS,
  ALL_SEASONS,
  CA_ONLY,
  CAL_LINK_REFUSED,
  CAL_ZONE_REFUSED,
  CHANNEL_MEMBER_REFUSED,
  counted,
  EDITOR_REFUSED,
  EQUIPMENT_ON_DASHBOARD,
  HOLLOW_CHANGE_NEEDS,
  HOLLOW_CHANGE_PASSES,
  JOIN_ASK_REFUSAL,
  KEEP_OURS,
  LEAGUE_CHOOSE,
  LEAGUE_FETCH_NEEDS_LEAGUE,
  MODULE_OFF,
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
  RULES_SEARCH_FAILED,
  RULES_SEARCH_LIMIT,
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
  TIME_LIKE,
  teamOffRefusal,
  USE_LEAGUE,
  WALK_IN,
  WALK_IN_CHANGED,
  YES_ELSEWHERE,
} from "./copy";
import {
  type Access,
  canSwitchModules,
  computeAccess,
  linkedTeamRoles,
  staffGrants,
} from "./core/access";
import {
  APP_IDS,
  type AppId,
  correctBuild,
  isBuild,
  isDay,
  minimumRows,
  type SetMinimum,
  SYSTEM_IDS,
  seeBuild,
  seenBuilds,
  setMinimum,
} from "./core/app-versions";
import { type AppGrants, appGrants } from "./core/apps";
import {
  activeBackoff,
  callKind,
  dropSentNotice,
  enqueueNotice,
  type KindResult,
  moduleWake,
  noticeSaid,
  postNonce,
  recordKindFailure,
  runModuleStep,
} from "./core/delivery";
import {
  clock,
  dayAndTime,
  daysAway,
  gameDateTime,
  monthDay,
  monthOf,
} from "./core/game-clock";
import { isMutationId, pruneWebReceipts, runMutation } from "./core/ledger";
import { CORE_MIGRATIONS, seedOnStart } from "./core/migrations";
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
import { buildStore } from "./core/new-store";
import { newsApp } from "./core/news";
import {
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
  type SetupPlace,
  type SetupView,
  setupView,
  stepEntries,
  writeInit,
} from "./core/onboarding";
import {
  ABSENCE_GRACE_MS,
  askDeletion,
  auditRows,
  cleanSummary,
  DEPARTURE_HOLD,
  type DeletedServer,
  type DepartureHold,
  DIRECTORY_ACTIONS,
  departed,
  type FilmWorkLine,
  findServer,
  finishGeneration,
  HEARTBEAT_MS,
  halted,
  holdDeletion,
  judgeDepartures,
  knownServers,
  listServers,
  markRemoved,
  openGeneration,
  type PlatformSummary,
  pausedAt,
  ratingServers,
  recordDeletion,
  recordFilmWork,
  recordGone,
  recordOperatorAction,
  recordOperatorAdmin,
  recordPage,
  recordSummary,
  removedServers,
  serverNames,
  stopDeletion,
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
import {
  NEWS_RECORDS,
  readTourProgress,
  writeTourProgress,
} from "./core/tour-progress";
import {
  DEMO_TOUR,
  KNOWN_TOURS,
  type TourDescriptor,
  type TourRank,
  tourById,
  toursFor,
} from "./core/tours";
import { CORE_NOTICES, welcomeMessage, welcomeOffered } from "./core/welcome";
import type { CreditGrant } from "./credits/catalog";
import { checkGrant, type GrantResult, giveCredits } from "./credits/grants";
import {
  type CreditPage,
  creditBalance,
  creditKinds,
  creditStatement,
} from "./credits/ledger";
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
import {
  ACTIONS,
  type Buttons,
  name,
  only,
  press,
  row,
  rowsOfFour,
  sentence,
  name as shownName,
} from "./discord/parts";
import {
  drawn,
  outsideServer,
  refuse,
  refused,
  says,
} from "./discord/refusals";
import {
  type Clock,
  isSilent,
  type NoticeRing,
  rung,
  waitsUntil,
} from "./discord/rings";
import { readDay } from "./discord/views/calendar";
import {
  escapeMarkdown,
  forServer,
  webUrl,
  withWebOrigin,
} from "./discord-layout";
import {
  historyMessage,
  profileMessage,
  registrationModal,
  takenNumberMessage,
} from "./discord-profiles";
import {
  dismissForm,
  dismissReason,
  requestsMessage,
} from "./discord-requests";
import {
  equipmentTarget,
  hollowModal,
  modalValue,
  onPrivate,
  postWhen,
  privateMessage,
  privateReply,
  sessionModal,
} from "./discord-ui";
import { hollowSize } from "./emojis";
import type { Env } from "./env";
import {
  type EquipmentOperation,
  type EquipmentSnapshot,
  freshEquipment,
  type RingHistory,
} from "./equipment";
import { DrawnRefusal, SkippedHour, UNREAD, UnreadDay } from "./errors";
import {
  bookable,
  commonHollowIds,
  HOLLOW_CATALOG,
  type HollowStock,
  hollowImage,
} from "./hollows";
import {
  type ActivityCommand,
  clearActivities,
  deliverActivities,
  nextActivity,
  setActivity,
} from "./mobile/activities";
import { activityGame, deviceAgenda } from "./mobile/agenda";
import { type DeviceApp, ruleKey } from "./mobile/model";
import {
  InputError,
  parseSession,
  phase,
  type Reservation,
  type SessionConfig,
  type WalkIn,
} from "./model";
import { officeCounts, officeSummary } from "./office-home";
import { compareMembership } from "./people/compare";
import {
  accountNames,
  accountNumbers,
  numberKey,
  sameNumber,
} from "./people/facts";
import type { PeopleContext } from "./people/index";
import { peopleList, peoplePerson } from "./people/read";
import { isKeptAway, keepAway } from "./people/removed";
import type { Remove, Removal as Removing } from "./person-removal/api";
import { personOf as identityOf } from "./person-removal/ids";
import { findAnyone, lookAt } from "./person-removal/look";
import {
  continueRemovals,
  removalOf,
  removalWake,
} from "./person-removal/outside";
import { refusalOf, removePerson } from "./person-removal/store";
import {
  type Drawn,
  NOTICES,
  picturesKey,
  postPicture,
  postPictures,
  REPLIES,
  refusesFile,
} from "./pictures/post";
import { outgoing } from "./pictures/spec";
import { forgetOldMarks, oldMarksWake, type Painter } from "./pictures/store";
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
import type { PlayerGames, PlayerReply, PlayerView } from "./player/views";
import { type ExampleTyped, postExample } from "./post-example";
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
import { crowded } from "./replay-route";
import { ringStatus } from "./ring-status";
import {
  continueDeletion,
  type Deletion,
  deletable,
  deletionWake,
  keepAlreadyGone,
  due as recordsDue,
  storeMayGo,
} from "./server-deletion";
import { cleanServerName } from "./server-name";
import { sessionListed } from "./session-listing";
import {
  cancellable,
  matchesSessionEdit,
  reservationArrival,
  sessionLifecycle,
  sessionStatus,
  sessionsAhead,
  UNDO_MS,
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
  cancelledNotice,
  hollowHere,
  notDoneYet,
  requestAnswered,
  settledNotice,
} from "./sharpening/discord-notices";
import {
  canBook,
  cancel,
  dmReserve,
  type PlayerHost,
  playerRoute,
  type RequestRow,
  reserve,
  TOKEN_MS,
} from "./sharpening/discord-player";
import {
  allRings,
  alreadySaid,
  askCancelSession,
  askDrop,
  beforeSession,
  changedHollow,
  confirmForm,
  dropForm,
  hollowChanged,
  inTurn,
  lifeForm,
  logForm,
  logged,
  oneRing,
  passesFor,
  type Queue,
  replaceQuestion,
  type Statistics,
  sessionCancelled,
  bench as sharpenerBench,
  statistics,
  undone,
  walkInForm,
} from "./sharpening/discord-queue";
import { catalogueMessage, renderPanel } from "./sharpening/discord-slot";
import {
  drainEquipment,
  nextEquipmentAttempt,
  queueEquipmentChange,
} from "./sharpening/equipment-outbox";
import { sharpeningModule, sharpeningOn } from "./sharpening/module";
import { periodRange, type ReportPeriod } from "./sharpening/report-period";
import {
  dropSettledNotices,
  SETTLED_NOTICE_DELAY_MS,
  settledNoticeId,
  settledNoticesDue,
  withdrawSettledNotices,
} from "./sharpening/settled-notices";
import { sessionGame } from "./sharpening/words";
import { bookingOutcome, ringCycles, waitingOrder } from "./sharpening/work";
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
import {
  askSent,
  claimsWake,
  claimYes,
  countAsk,
  emptyLedgers,
  pressOver,
  releaseClaims,
  settleClaims,
} from "./team/ask-claims";
import { blockList, changeBlock } from "./team/blocks";
import { opponentLogoPath } from "./team/card";
import { autoFilmWake, runAutoFilm } from "./team/coaching/auto-film";
import { type TapsRead, tapsPress } from "./team/coaching/discord-taps";
import { feedbackNight } from "./team/coaching/feedback-ideas";
import { feedbackWake } from "./team/coaching/feedback-read";
import { forgetFilm, samePerson } from "./team/coaching/forget";
import { iceCatalog, iceChange } from "./team/coaching/ice-service";
import { suggestSweater } from "./team/coaching/ice-source";
import { askJobSheets, isReserved } from "./team/coaching/job-sheets";
import {
  commitReceipt,
  type Reply as HoneReply,
  type Ticket as HoneTicket,
  type Update as HoneUpdate,
  runner as iceRunner,
  videoJobs,
} from "./team/coaching/jobs";
import {
  findPeople,
  leaveOtherOut,
  opposedGames,
  type PersonLook,
  personLook,
  type Shown,
} from "./team/coaching/leave-out";
import { plainName } from "./team/coaching/plain-name";
import type { RatingWrite } from "./team/coaching/rating-types";
import { rate } from "./team/coaching/ratings";
import {
  type RatingsAfter,
  ratingsForOperator,
} from "./team/coaching/ratings-operator";
import { ratingsDay, ratingsWake } from "./team/coaching/ratings-send";
import {
  filmCharges,
  filmStatus,
  reconcileFilm,
} from "./team/coaching/reconciliation";
import {
  type AgainAnswer,
  type AgainUpdate,
  againWake,
  commitAgain,
} from "./team/coaching/record/again";
import type { Again } from "./team/coaching/record/again-switch";
import {
  type BodyTicket,
  type BodyUpdate,
  bodiesWake,
  commitBodies,
  dropStale,
  staleWake,
} from "./team/coaching/record/bodies";
import {
  figures,
  filmFigures,
  gamesOnFilm,
} from "./team/coaching/record/figures";
import { changeNumber, numberFixes } from "./team/coaching/record/fixes";
import { goalsWake } from "./team/coaching/record/goals";
import {
  bodyGrant,
  namesGrant,
  recordGrant,
} from "./team/coaching/record/grant";
import { OtherMaking } from "./team/coaching/record/making";
import { outdateBodies, readChanged } from "./team/coaching/record/numbers";
import { Busy, Places } from "./team/coaching/record/places";
import { ownShifts, recordResponse } from "./team/coaching/record/serve";
import type { TapPress } from "./team/coaching/record/tap-types";
import { filmTaps, pressTap } from "./team/coaching/record/taps";
import {
  drainReplayCleanup,
  replayCleanupWake,
} from "./team/coaching/replay-cleanup";
import {
  filmReady,
  mediaPermission,
  videoUsage,
} from "./team/coaching/resources";
import { savedSheetsDay, savedSheetsWake } from "./team/coaching/saved-sheets";
import { autoScoutWake, runAutoScout } from "./team/coaching/scout-run";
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
import { type CoachingActor, honeView } from "./team/coaching/view";
import { contactLimits } from "./team/contact";
import {
  applyDisciplineAction,
  disciplineView,
  isDisciplineAction,
  sittingOut,
  todayIn,
} from "./team/discipline";
import { ownDiscipline, recordOwnAppeal } from "./team/discipline-own";
import { openWarnings } from "./team/discipline-record";
import { applyWarningAction, isWarningAction } from "./team/discipline-warning";
import { teamBroken, teamOn } from "./team/discord-controls";
import { dmGuild, dmRows } from "./team/dm";
import { applyApprovalAction, isApprovalAction } from "./team/eligibility";
import { memberEvent } from "./team/event-answers";
import { ianaZone } from "./team/league/zone";
import { refusedPresses } from "./team/refused-presses";
import { levelSends } from "./team/reminders";
import { lineupSettings } from "./team/smartmatch/method";
import { currentSeason } from "./team/stats";
import { passOver } from "./team/sub-asks";
import { tellClash } from "./team/sub-messages";
import { poolWhoComes } from "./team/who-comes/directory";
import { teamMemberIds } from "./team/whos-in";
import "./team/suspension-refresh";
import {
  forgetOldHandovers,
  oldHandoversWake,
} from "./team/captain/handover-store";
import {
  forgetOldQuestions,
  oldQuestionsWake,
} from "./team/captain/question-store";
import { honePrivacy, privacyReader } from "./team/coaching/privacy";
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
import { applyAlternateOp, isAlternateAction } from "./team/gameday-alternates";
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
import * as joins from "./team/join-requests";
import {
  ACTIVE_FROM,
  activeWhere,
  fetchChoiceOpen,
} from "./team/league/active";
import { startsMissing } from "./team/league/division";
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
import {
  forgetOldMessages,
  oldMessagesWake,
  pressMessage,
  setMessages,
} from "./team/message";
import { teamMessages } from "./team/messages";
import { meView } from "./team/my-games";
import { forgetKeptFor } from "./team/nudges";
import {
  declineOffer,
  gameDayWithOffer,
  offerDelivered,
  offerGeneration,
  offerNoticeReady,
  offerUndelivered,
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
import {
  candidates,
  cardOpensAt,
  followChannels,
  forumFace,
  forumHome,
  forumMove,
  nightfall,
  quietTimes,
  turnOnCounts,
} from "./team/posts";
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
import { ruleSearchAnswer } from "./team/rules/discord";
import { gamedayRules } from "./team/rules/gameday";
import {
  asksByWords,
  findByMeaning,
  returnSearch,
  takeSearch,
} from "./team/rules/meaning";
import { rankRules } from "./team/rules/search";
import {
  boundSets,
  listRules,
  rulesReady,
  seedRules,
} from "./team/rules/store";
import {
  findSeason,
  SEASON_ACTIONS,
  seasonAction,
  seasonView,
} from "./team/season";
import { goalAction } from "./team/season-goals-store";
import { isSeasonChange, seasonRequest } from "./team/season-removal";
import {
  clearGameSettings,
  DEFAULT_TEAM_SETTINGS,
  gameSettings,
  saveGameSettings,
} from "./team/settings";
import { forget as forgetLineupRows } from "./team/smartmatch/store";
import { runTeamSweeps, teamWake } from "./team/sweeps";
import {
  closedPost,
  findPost,
  isForum,
  isForumPost,
  keepPost,
  keptPost,
  noteForums,
  opened,
  opening,
  openPost,
  reopened,
  retitle,
} from "./team/ticket/room";
import { forgetOldTrips, oldTripsWake } from "./team/time-away";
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

/** How long before a session its sharpeners get the list. */
const BENCH_SECONDS = 3600;
// Discord rejects these for good, so retrying only burns the invalid-request budget.
/** Discord's own codes: one old message was edited too often, and a message that is gone. */
const MESSAGE_EDITED_TOO_OFTEN = 30046;
const MESSAGE_GONE = 10008;
const PERMANENT = [400, 403, 404];
/** Reads of a server's channels and roles that come this close together share one answer. */
const LISTS_SHARED_MS = 3_000;
/** How old an answer may be while Discord gives no newer one. */
const LISTS_KEPT_MS = 60_000;
/** A settings save that names a seat maximum: seats settle in its transaction. */
const changesSeats = (patch: Record<string, unknown>) =>
  "max_skaters" in patch || "max_goalies" in patch;
/** Discord's type of the line "pinned a message to this channel". */
const PIN_LINE = 6;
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
/** Refuses a message save over a column someone else changed since the form
 * was opened. Only the columns being saved are compared. */
function keepColleagues(
  sql: SqlStorage,
  teamId: string,
  patch: Record<string, unknown>,
  opened: unknown,
) {
  if (!opened || typeof opened !== "object" || Array.isArray(opened)) return;
  const current = gameSettings(sql, teamId);
  for (const key of Object.keys(patch))
    if (
      Object.hasOwn(opened, key) &&
      (opened as Record<string, unknown>)[key] !==
        current[key as keyof typeof current]
    )
      throw new InputError(SETTINGS_STALE, "messages");
}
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
type PendingReply = {
  id: string;
  application_id: string;
  token: string;
  response: string;
  expires_at: number;
  next_attempt: number;
  attempts: number;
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
    /^sharpen:(?:view|reserve|change|book|cancel|manage|close|confirm-close|complete|finish|walkin|drop|confirm-drop|undo|done|ringon|skip|unskip|unadd|unring|bench-pair|bench-more):([a-zA-Z0-9-]{1,40})/.exec(
      customId,
    )?.[1];
  // A refused press on a game leads to the reader's own next game.
  const game =
    /^tm:game:([0-9a-z._-]{1,40}):(?:sync|manage|answers|game|back|for|nudge|nudge-send|(?:in|maybe|out|cant-do-it):[0-9a-z._-]+)$/.exec(
      customId,
    )?.[1];
  const components = session
    ? [button("Open the session", `sharpen:view:${session}`)]
    : /^tm:alert:/.test(customId) && manager !== undefined
      ? [
          {
            type: 2 as const,
            style: 5 as const,
            label: manager
              ? (leagueLink?.label ?? OPEN_LEAGUE)
              : ACTIONS.rally[0],
            url: manager
              ? (leagueLink?.url ?? webUrl("/league"))
              : webUrl("/apps/gameday"),
          },
        ]
      : game
        ? [button("Next", "tm:me:-:next")]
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
  /** What film figures hold at once: this server's own. */
  private readonly figurePlaces = new Places();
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
        zone: () => this.settings().timeZone,
        expandSeries: () => this.expandDueSeries(),
        fulfilRequests: () =>
          this.ctx.storage.transactionSync(() => this.fulfilRequests()),
        tellSharpeners: () =>
          this.ctx.storage.transactionSync(() => this.tellSharpeners()),
        sharpenerWake: () => this.sharpenerWake(),
        sharpenerReady: (noticeId) => this.sharpenerReady(noticeId),
      }),
      ...MODULES,
    ];
    this.kinds = postKinds(this.modules);
    ctx.blockConcurrencyWhile(async () => {
      buildStore(ctx.storage, [
        { module: "core", steps: CORE_MIGRATIONS },
        ...this.modules.map(({ id, migrations }) => ({
          module: id,
          steps: migrations,
        })),
      ]);
      keepAlreadyGone(ctx.storage.kv, Date.now());
      await this.learnPause();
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
        studyAlarm(ctx.storage.sql) !== undefined ||
        removalWake(ctx.storage) !== undefined ||
        againWake(ctx.storage.sql).length ||
        goalsWake(ctx.storage.sql).length ||
        (!teamBroken({ storage: ctx.storage }) && startsMissing(ctx.storage))
      )
        await this.schedule();
      await this.afterMigrations();
    });
  }

  /** The pause outlives a deleted store: a new one asks the directory for it before it answers anything. */
  private async learnPause() {
    const { kv } = this.ctx.storage;
    const guildId = this.ctx.id.name;
    if (
      this.review ||
      !guildId ||
      !isSnowflake(guildId) ||
      isReviewGuild(guildId) ||
      kv.get("guild-id") !== undefined
    )
      return;
    const paused =
      await this.env.WORKSHOPS.getByName("member-directory").platformPaused(
        guildId,
      );
    if (paused !== null) kv.put("suspended", paused);
  }

  private get profiles() {
    return new Profiles(this.ctx.storage.sql, () =>
      this.enabledModules().has("team"),
    );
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
  /** Label side: a deleted server's labels read as unknown codes. */
  forgetLabels(guildId: string) {
    if (this.ctx.id.name !== "label-directory" || !isSnowflake(guildId))
      throw new InputError("Unknown action.");
    this.ctx.storage.sql.exec(
      "DELETE FROM label_routes WHERE guild_id=?",
      guildId,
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
    // As the People list: only a manager is told what a team or a league knows.
    const manager = this.managerReads(actor);
    const read = () => {
      const page = this.profiles.labels(query, state, batch, offset, manager);
      const worn = accountNumbers(
        this.ctx.storage.sql,
        page.labels.map((l) => l.profile_id ?? ""),
        { teamOn: manager },
      );
      return {
        ...page,
        labels: page.labels.map((l) => ({
          ...l,
          player_number: worn.get(l.profile_id ?? "") ?? l.player_number,
        })),
      };
    };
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
      throw new InputError("This label was revoked.");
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
          profile?.person.stored_number,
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
      // One that left before its records were counted has nothing to wake it.
      if (!named && (await this.ctx.storage.getAlarm()) !== null) return;
    } else {
      const now = Date.now();
      this.ctx.storage.kv.put("absent-since", now);
      this.ctx.storage.kv.put("deletion-floor", now);
    }
    joins.endAllJoins(this.ctx.storage.sql, Math.floor(Date.now() / 1000));
    await releaseClaims(this.ctx.storage, this.ledgers);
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
  /**
   * The records of a server the bot left 90 days ago are deleted, step by step. True when the store is gone and
   * this object with it.
   */
  private async deleteDeparted(): Promise<boolean> {
    const { storage, id } = this.ctx;
    const { kv } = storage;
    if (this.review || !deletable(id.name, kv)) return false;
    if (this.discordHold() > Date.now()) return false;
    const ready = await continueDeletion({
      storage,
      env: this.env,
      serverId: id.name as string,
      freeLogos: async () => {
        await this.moveLogos(true);
        return kv.get("logos-away") === "freed";
      },
      returned: async () => {
        kv.delete("absent-since");
        kv.delete("logos-retry");
        if (!this.suspended()) await this.tellRinks();
      },
    });
    return ready && (await this.deleteStore());
  }
  /** The last step. Nothing else runs between the last question and the end of this object. */
  private deleteStore(): Promise<boolean> {
    const { storage, id } = this.ctx;
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = storeMayGo(id.name, storage.kv);
      if (this.review || !state) return false;
      try {
        // The claim ids are only here: released before the store goes.
        await releaseClaims(storage, this.env);
        await storage.deleteAll();
        await storage.sync();
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "server_deletion_waits",
            step: "store",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        storage.kv.put("deletion", { ...state, next: Date.now() + 3_600_000 });
        return false;
      }
      console.log(
        JSON.stringify({
          event: "server_records_deleted",
          server: id.name,
          leftAt: state.since,
          deletedAt: Date.now(),
          ...state.counts,
          files: state.files,
        }),
      );
      this.ctx.abort("The records of this server were deleted.");
      return true;
    });
  }
  /** When the alarm must next run because the bot left or came back. */
  private absenceWake(now: number): number[] {
    const { kv } = this.ctx.storage;
    const since = kv.get<number>("absent-since");
    const away = departed(kv);
    const logos = kv.get<"freeing" | "freed">("logos-away");
    const due = away ? logos !== "freed" : logos !== undefined;
    const deletion =
      !this.review && deletable(this.ctx.id.name, kv)
        ? deletionWake(kv)
        : undefined;
    return [
      ...(deletion === undefined
        ? []
        : [Math.max(now + 100, deletion, this.discordHold())]),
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
  /** The pass whose token was found to be ours. In memory only, so a restart, which a new token brings, asks again. */
  private checkedPass?: number;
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
      // Another application's list says nothing about our servers.
      if (this.checkedPass !== gen) {
        const application = await discordRequest<{ id?: string }>(
          "GET",
          "/applications/@me",
          undefined,
          this.env.DISCORD_BOT_TOKEN,
        );
        if (application?.id !== this.env.DISCORD_APPLICATION_ID)
          throw new Error("Not this application");
        this.checkedPass = gen;
      }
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
      else await this.finishPass(gen, new Set([...seen].filter(isSnowflake)));
      // An operator's yes given while this pass ran is taken up at once.
      const answered =
        this.ctx.storage.kv.get<DepartureHold>(DEPARTURE_HOLD)?.yes;
      this.ctx.storage.kv.put("guild-sync", {
        ...(more ? { gen } : {}),
        after: more ? last : "",
        next:
          Date.now() +
          (guilds.length === 200 ? 1000 : answered ? 0 : 6 * 60 * 60 * 1000),
        error: null,
      });
    } catch {
      this.ctx.storage.kv.put("guild-sync", {
        ...job,
        gen,
        next: Date.now() + 30 * 60 * 1000,
        error: "Server discovery failed.",
      });
    }
  }

  /** A whole pass is done: a server it did not list is one the bot has left, unless too many are missing to believe it. */
  private async finishPass(gen: number, listed: ReadonlySet<string>) {
    const { kv } = this.ctx.storage;
    const before = kv.get<DepartureHold>(DEPARTURE_HOLD);
    const confirmed = new Set(before?.yes ? before.ids : []);
    const known = knownServers(
      this.ctx.storage,
      gen,
      kv.get<string[]>("guild-known") ?? [],
    );
    const { gone, held } = judgeDepartures(
      known.filter(isSnowflake),
      listed,
      confirmed,
    );
    const hold = () => {
      if (!held.length) return kv.delete(DEPARTURE_HOLD);
      // The same servers keep the same pass, so an operator's answer is not overtaken.
      const same =
        !before?.yes &&
        before?.ids.length === held.length &&
        held.every((id) => before.ids.includes(id));
      kv.put(DEPARTURE_HOLD, { gen: same ? before.gen : gen, ids: held });
    };
    // A yes is kept until its servers are told, so a pass that fails part-way still has it.
    if (!before?.yes) hold();
    for (const id of gone) {
      // First, so that a pass that fails part-way tells this server its name again if it is listed on the retry.
      markRemoved(this.ctx.storage, id, Date.now());
      await this.env.WORKSHOPS.getByName(id).forgetServer();
    }
    if (before?.yes) hold();
    kv.put("guild-known", [...listed, ...held]);
    kv.delete("guild-seen");
    finishGeneration(this.ctx.storage, gen, Date.now(), held);
    // A list that is not believed says nothing about servers that left earlier either.
    if (listed.size && !held.length) await this.remindDepartedServers(listed);
  }

  /** Directory side: an operator says the servers the last complete pass could not account for are gone. False when that is no longer the pass waiting. */
  async platformGone(gen: number, operatorId: string) {
    this.directoryOnly();
    const { kv } = this.ctx.storage;
    const hold = kv.get<DepartureHold>(DEPARTURE_HOLD);
    if (!hold || hold.yes || hold.gen !== gen) return false;
    this.ctx.storage.transactionSync(() => {
      kv.put(DEPARTURE_HOLD, { ...hold, yes: true });
      recordGone(this.ctx.storage, operatorId, hold.ids, Date.now());
    });
    console.log(
      JSON.stringify({
        event: "platform_action",
        operator: operatorId,
        action: "gone",
        servers: hold.ids.length,
      }),
    );
    // The next pass counts them, so it runs now.
    const job = kv.get<{ after: string }>("guild-sync");
    if (job && !job.after) kv.put("guild-sync", { ...job, next: Date.now() });
    await this.schedule();
    return true;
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
  /** Directory side: a server's sums of who came, replaced; answers with the total of all other servers'. */
  platformWhoComes(guildId: string, body: unknown) {
    this.directoryOnly();
    if (!isSnowflake(guildId)) throw new InputError("Choose a Discord server.");
    return poolWhoComes(this.ctx.storage.sql, guildId, body, Date.now());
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
  /** Directory side: an operator changed what the film machine may read. */
  platformFilmWork(line: FilmWorkLine) {
    this.directoryOnly();
    if (!isSnowflake(line.operatorId)) throw new InputError("Unknown action.");
    recordFilmWork(this.ctx.storage, line);
  }
  /** Directory side: an operator's first use of administrator access on a server. Idempotent. */
  recordOperatorAdmin(operatorId: string, guildId: string) {
    this.directoryOnly();
    if (!isSnowflake(guildId) || !isSnowflake(operatorId))
      throw new InputError("Choose a Discord server.");
    recordOperatorAdmin(this.ctx.storage, { operatorId, guildId }, Date.now());
  }
  /** Directory side: the rows that kept a removed person's id keep nothing. */
  platformForgetAudit(guildId: string, ids: string[]) {
    this.directoryOnly();
    this.ctx.storage.sql.exec(
      "UPDATE platform_audit SET detail=NULL WHERE action='forget' AND guild_id=? AND detail IN (SELECT value FROM json_each(?))",
      guildId,
      JSON.stringify(ids),
    );
  }
  /** Directory side: one audit row for each removal, however often it is told. */
  platformRemovedPerson({
    operatorId,
    guildId,
    removal,
    records,
    at,
  }: {
    operatorId: string;
    guildId: string;
    removal: string;
    records: number;
    at: number;
  }) {
    this.directoryOnly();
    const detail = JSON.stringify({ removal, records });
    const told = this.ctx.storage.sql
      .exec(
        "SELECT 1 FROM platform_audit WHERE action='person-removed' AND guild_id=? AND detail=?",
        guildId,
        detail,
      )
      .toArray().length;
    if (!told)
      recordOperatorAction(
        this.ctx.storage,
        { operatorId, action: "person-removed", guildId, detail },
        at,
      );
  }
  /** Directory side: the servers an operator lists. */
  platformServers(after: string | null) {
    this.directoryOnly();
    const hold = this.ctx.storage.kv.get<DepartureHold>(DEPARTURE_HOLD);
    return {
      ...listServers(this.ctx.storage, after),
      // Nothing once an operator has answered.
      held:
        hold && !hold.yes
          ? {
              gen: hold.gen,
              missing: serverNames(this.ctx.storage, hold.ids),
            }
          : null,
    };
  }
  /** Directory side: the servers whose ratings an operator reads. */
  platformRatingServers() {
    this.directoryOnly();
    return ratingServers(this.ctx.storage);
  }
  /** Directory side: one server, or null for an id the directory does not know. */
  platformServer(guildId: string) {
    this.directoryOnly();
    return isSnowflake(guildId) ? findServer(this.ctx.storage, guildId) : null;
  }
  /** Directory side: when a server was paused, for its new store; null when it is not. */
  platformPaused(guildId: string) {
    this.directoryOnly();
    return isSnowflake(guildId) ? pausedAt(this.ctx.storage, guildId) : null;
  }
  /** Directory side: the latest operator writes. */
  platformAudit() {
    this.directoryOnly();
    return auditRows(this.ctx.storage);
  }
  /** Directory side: the oldest app builds allowed, as the gate reads them. */
  platformMinimums() {
    this.directoryOnly();
    return minimumRows(this.ctx.storage);
  }
  /** Directory side: the minimums and the iOS builds seen, for the operator's page. */
  platformAppVersions() {
    this.directoryOnly();
    return {
      minimums: minimumRows(this.ctx.storage),
      seen: seenBuilds(this.ctx.storage),
    };
  }
  /** Directory side: an operator sets or removes one app's oldest build, audited. */
  platformSetMinimum(entry: SetMinimum) {
    this.directoryOnly();
    if (
      !isSnowflake(entry.operatorId) ||
      !APP_IDS.includes(entry.app) ||
      !SYSTEM_IDS.includes(entry.system) ||
      (entry.to &&
        (!isBuild(entry.to.build) ||
          (entry.to.held != null && !isBuild(entry.to.held)) ||
          (entry.to.day !== null && !isDay(entry.to.day))))
    )
      throw new InputError("Unknown action.");
    return setMinimum(this.ctx.storage, entry, Date.now());
  }
  /** Directory side: the newest iOS build put right by hand, audited. */
  platformCorrectBuild(entry: {
    operatorId: string;
    app: AppId;
    build: number;
    seen: number | null;
  }) {
    this.directoryOnly();
    if (
      !isSnowflake(entry.operatorId) ||
      !APP_IDS.includes(entry.app) ||
      !isBuild(entry.build)
    )
      throw new InputError("Unknown action.");
    return correctBuild(this.ctx.storage, entry, Date.now());
  }
  /** Directory side: the operator was seen with an iOS build. */
  platformSeeBuild(app: string, build: number) {
    this.directoryOnly();
    const known = APP_IDS.find((id) => id === app);
    if (!known || !isBuild(build)) throw new InputError("Unknown action.");
    seeBuild(this.ctx.storage, known, build, Date.now());
  }
  /** Directory side: whether a departed server's records may go, and with `begin` one of the day's places. */
  platformDeletionAsk(guildId: string, leftAt: number, begin: boolean) {
    this.directoryOnly();
    if (!isSnowflake(guildId) || !Number.isSafeInteger(leftAt)) return false;
    return askDeletion(
      this.ctx.storage,
      guildId,
      leftAt,
      begin === true,
      Date.now(),
    );
  }
  /** Directory side: everything of this server outside its own store is gone. */
  platformDeleted(entry: DeletedServer) {
    this.directoryOnly();
    if (!isSnowflake(entry.guildId))
      throw new InputError("Choose a Discord server.");
    return recordDeletion(this.ctx.storage, entry, Date.now());
  }
  /** Directory side: the bot came back before the store went. */
  platformDeletionStopped(guildId: string, leftAt: number) {
    this.directoryOnly();
    if (!isSnowflake(guildId)) throw new InputError("Choose a Discord server.");
    stopDeletion(this.ctx.storage, guildId, leftAt, Date.now());
  }
  /** Directory side: an operator keeps a departed server's records, or with null lets go of them; audited. */
  platformHoldDeletion(entry: {
    guildId: string;
    operatorId: string;
    reason: string | null;
  }) {
    this.directoryOnly();
    if (!isSnowflake(entry.guildId) || !isSnowflake(entry.operatorId))
      throw new InputError("Choose a Discord server.");
    const reason = entry.reason?.trim() ?? null;
    if (reason !== null && (!reason || reason.length > 500))
      throw new InputError("Give a reason of at most 500 characters.");
    return holdDeletion(this.ctx.storage, { ...entry, reason }, Date.now());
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
      deletionDue: recordsDue(this.ctx.storage.kv) ?? null,
    };
  }
  /** Who is on each team, old readers against new, by person id. It reads only. */
  platformPeople() {
    return this.ctx.storage.transactionSync(() =>
      compareMembership(this.ctx.storage.sql),
    );
  }
  /** Comments and versions of the ratings here, for the operator. It reads only; a broken store throws. */
  platformRatings(after: RatingsAfter | null) {
    const { storage } = this.ctx;
    if (teamBroken({ storage })) throw new Error("Unavailable");
    return ratingsForOperator(storage, after, Math.floor(Date.now() / 1000));
  }
  platformCredits(page: ReportPage) {
    const { storage } = this.ctx;
    if (this.review || teamBroken({ storage })) return null;
    const now = Math.floor(Date.now() / 1000);
    return platformCredits(storage.sql, now, page, filmReady(this.env));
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
    await releaseClaims(this.ctx.storage, this.ledgers);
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
  /** A server whose records are going, and a sample team, have nobody to look up or leave out. */
  private leaveOutRefusal() {
    if (this.review) throw new InputError("Player not found.");
    if (this.ctx.storage.kv.get<Deletion>("deletion")?.step !== undefined)
      throw new InputError("This server’s records are being deleted.");
  }
  /** An operator's search for a person to leave out. It is recorded first, without what was typed. */
  async platformFindPeople(word: string, operatorId: string) {
    this.leaveOutRefusal();
    await this.env.WORKSHOPS.getByName("member-directory").recordPlatformAction(
      { operatorId, action: "find-player", guildId: this.serverId() },
    );
    return findPeople(this.ctx.storage.sql, String(word));
  }
  /** What leaving this person out would clear now. */
  platformForgetLook(personId: string): PersonLook {
    this.leaveOutRefusal();
    const look = personLook(this.ctx.storage.sql, String(personId));
    if (!look) throw new InputError("Player not found.");
    return look;
  }
  /** The games an operator can take an opponent's number out of. */
  platformOpposedGames() {
    this.leaveOutRefusal();
    return opposedGames(this.ctx.storage.sql);
  }
  /** An operator's removal on request of somebody of the other team, by number, from one game's film. */
  async platformForgetOther(
    teamId: string,
    gameId: string,
    number: number,
    operatorId: string,
  ) {
    this.leaveOutRefusal();
    const sql = this.ctx.storage.sql;
    const outcome = this.ctx.storage.transactionSync(() =>
      leaveOtherOut(
        sql,
        { teamId: String(teamId), gameId: String(gameId), number },
        Math.floor(Date.now() / 1000),
      ),
    );
    if (!outcome) throw new InputError("Player not found.");
    // The bodies they may be in leave in the alarm, even when the audit row fails.
    await this.schedule();
    const guildId = this.serverId();
    await this.env.WORKSHOPS.getByName("member-directory").recordPlatformAction(
      { operatorId, action: "forget-other", guildId },
    );
    console.log(
      JSON.stringify({
        event: "platform_action",
        operator: operatorId,
        action: "forget-other",
        guild: guildId,
      }),
    );
    return { done: true };
  }
  /** A deleted account: the ledgers of its Discord accounts are emptied. */
  async forgetAsks(discordIds: string[]) {
    await emptyLedgers(this.ctx.storage, this.ledgers, discordIds);
  }
  /** An operator's deletion on request: the person's lineup ratings, pair scores and film links go and they count as having no stats from now on. */
  async platformForget(personId: string, operatorId: string, shown: Shown) {
    this.leaveOutRefusal();
    if (typeof personId !== "string" || !personId)
      throw new InputError("Choose a player.");
    const sql = this.ctx.storage.sql;
    if (
      !sql.exec("SELECT 1 FROM people WHERE id = ?", personId).toArray().length
    )
      throw new InputError("Player not found.");
    const guildId = this.serverId();
    // The deletion runs first; the audit row records only one that happened.
    const outcome = this.ctx.storage.transactionSync(() => {
      // Compared and cleared in one turn: nothing can change in between.
      const look = personLook(sql, personId);
      if (!look || plainName(String(shown?.name)) !== plainName(look.name))
        return "name";
      if (JSON.stringify(shown.counts) !== JSON.stringify(look.counts))
        return "changed";
      const now = Math.floor(Date.now() / 1000);
      for (const id of samePerson(sql, personId)) {
        forgetKeptFor(this.leagueCore(), id);
        if (!forgetLineupRows(sql, id, now)) return "none";
      }
      forgetFilm(sql, personId, now);
      return "done";
    });
    if (outcome === "none") throw new InputError("Nothing to forget here.");
    if (outcome !== "done") return { refused: outcome };
    // Their files leave in the alarm, even when the audit row fails.
    await this.schedule();
    await this.env.WORKSHOPS.getByName("member-directory").recordPlatformAction(
      { operatorId, action: "forget", guildId },
    );
    console.log(
      JSON.stringify({
        event: "platform_action",
        operator: operatorId,
        action: "forget",
        guild: guildId,
      }),
    );
    return { forgotten: true, person: this.platformForgetLook(personId) };
  }
  /**
   * An operator's removal of one person's records. These calls answer a paused or departed server and one whose
   * team part did not start. The search is recorded first, without what was typed.
   */
  async platformRemoveFind(word: string, operatorId: string) {
    this.leaveOutRefusal();
    await this.env.WORKSHOPS.getByName("member-directory").recordPlatformAction(
      { operatorId, action: "find-player", guildId: this.serverId() },
    );
    return findAnyone(this.ctx.storage, String(word));
  }
  /** What a removal would clear now, and what stands in the way of the press. Changes nothing. */
  platformRemoveLook(personId: string) {
    this.leaveOutRefusal();
    const id = String(personId);
    const now = Math.floor(Date.now() / 1000);
    const person = lookAt(this.ctx.storage, id, {
      now,
      roles: this.settings(),
    });
    if (!person) throw new InputError("Player not found.");
    return { person, refusal: refusalOf(this.ctx.storage, id, now) };
  }
  /** How far the steps after a removal are. */
  platformRemoval(removalId: string) {
    this.leaveOutRefusal();
    const removal = removalOf(this.ctx.storage.sql, String(removalId));
    if (!removal) throw new InputError("Player not found.");
    return removal;
  }
  async platformRemovePerson(body: Remove, operatorId: string) {
    this.leaveOutRefusal();
    const id = body?.personId;
    if (typeof id !== "string" || !id) throw new InputError("Choose a player.");
    // A sharpening that waits goes to its pool first.
    await this.flushEquipment();
    const userNames = await this.userNamesOf(id);
    // The server's own deletion may have begun meanwhile, and it wins.
    this.leaveOutRefusal();
    const outcome = removePerson(this.leagueCore(), id, {
      operatorId,
      now: Math.floor(Date.now() / 1000),
      shown: body,
      roles: this.settings(),
      userNames,
      keepAway,
      league: body.league === true,
    });
    if ("refused" in outcome) return outcome;
    await this.schedule();
    console.log(
      JSON.stringify({
        event: "platform_action",
        operator: operatorId,
        action: "person-removed",
        guild: this.serverId(),
        records: outcome.records,
      }),
    );
    const removal = removalOf(this.ctx.storage.sql, outcome.id) as Removing;
    return { removal, texts: outcome.texts };
  }
  /** Their Discord user names, which no table keeps apart. Without an answer the proof goes without. */
  private async userNamesOf(personId: string) {
    const accounts =
      identityOf(this.ctx.storage.sql, personId)?.accounts.filter(
        isSnowflake,
      ) ?? [];
    const names = await Promise.all(
      accounts.map((id) =>
        discordRequest<{ username?: string }>(
          "GET",
          `/users/${id}`,
          undefined,
          this.env.DISCORD_BOT_TOKEN,
        ).then(
          (user) => user?.username,
          () => undefined,
        ),
      ),
    );
    return names.filter((name): name is string => !!name);
  }
  /** A write of a paused server is refused before it reads or stores anything. */
  private pauseRefusal() {
    if (this.suspended()) throw new InputError(`${SERVER_PAUSED}.`);
  }
  private suspended(): boolean {
    return this.ctx.storage.kv.get("suspended") !== undefined;
  }
  /** A write of their own brings somebody who was removed back; for everybody else it changes nothing. */
  private cameBack(actor: Actor) {
    if (isKeptAway(this.ctx.storage.sql, actor.id)) this.profiles.press(actor);
  }
  /** What the dashboard saves goes through here, once per key. Inside the change, so a refused save brings nobody back. */
  private saveAs<T>(
    actor: Actor,
    key: string,
    save: () => T,
    authorizeReplay?: (value: T) => void,
  ): T {
    return runMutation(
      this.ctx.storage,
      "mutations",
      key,
      () => {
        this.cameBack(actor);
        return save();
      },
      authorizeReplay,
    );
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
      if (target === actor.id && isKeptAway(this.ctx.storage.sql, target))
        return this.profiles.blank(actor);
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
    const manager = this.managerReads(actor);
    return this.directoryPage(query, offset, operator, manager, false, number);
  }
  async registeredDirectory(actor: Actor, query = "", offset = 0) {
    const { allowed } = this.officeScope(actor);
    if (!allowed.people) return null;
    return this.directoryPage(
      query,
      offset,
      allowed.sharpening,
      this.managerReads(actor),
      true,
    );
  }
  private directoryPage(
    query: string,
    offset: number,
    operator: boolean,
    manager: boolean,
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
        // As the People list: only a manager is told what a team or a league knows.
        manager,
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
    this.ctx.storage.transactionSync(() => {
      this.cameBack(actor);
      new TeamLogos(this.ctx.storage.sql).commit(
        teamId,
        expect,
        next,
        Date.now(),
      );
    });
  }
  /** A sync records the league image of a team without touching the chosen source. */
  async logoLeagueImage(teamId: string, hash: string | null) {
    this.pauseRefusal();
    new TeamLogos(this.ctx.storage.sql).setLeagueImage(teamId, hash);
  }
  async teamFacts(actor: Actor) {
    this.teamReader(actor);
    // A broken Team module has no tables; switched off, its facts still count.
    if (teamBroken({ storage: this.ctx.storage }))
      return { records: {}, honePlus: {}, games: {} };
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
    // What the address with more rights is worked out from; managers only.
    const rights = access.manager
      ? rightsOn(
          this.slotCore(),
          result.links.map((link) => link.id),
        )
      : null;
    // Why a team has no Captains thread, and who it could not add, for the badges; none while Teams is off.
    return {
      ...result,
      rights,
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
  /** The web's ask, when typing matched nothing: today's answer, else the search by meaning. Keys only. */
  async askRules(actor: Actor, words: string, topic?: string) {
    if (this.suspended()) return { error: `${SERVER_PAUSED}.` };
    const off = this.teamOff();
    if (off) return { error: off };
    seedRules(this.ctx.storage);
    const sql = this.ctx.storage.sql;
    const entries = rulesReady(sql)
      ? listRules(sql, boundSets(sql), "reference")
      : [];
    const among = (entry: { topic: string }) => !topic || entry.topic === topic;
    let found = rankRules(entries, words).filter(among);
    if (!found.length && !this.review && entries.length && asksByWords(words)) {
      if (!takeSearch(this.ctx.storage.kv, actor.id))
        return { limited: RULES_SEARCH_LIMIT };
      const meant = await findByMeaning({
        ai: this.env.AI,
        assets: this.env.ASSETS,
        sql,
        entries,
        words,
        among,
      });
      if (!meant) {
        returnSearch(this.ctx.storage.kv, actor.id);
        return { failed: RULES_SEARCH_FAILED };
      }
      found = meant;
    }
    return { keys: found.map(ruleKey) };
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
  /** What an upload would do: the upload itself, undone before anything can see it. */
  private uploadCheck(actor: Actor, payload: Record<string, unknown>): object {
    const undo = new Error("Only looking");
    let found: object = {};
    try {
      this.ctx.storage.transactionSync(() => {
        found = uploadFile(
          this.leagueCore(),
          this.teamGamesWho(actor),
          payload,
        );
        throw undo;
      });
    } catch (error) {
      if (error !== undo) throw error;
    }
    return found;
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
      if (payload.check === true)
        return { result: this.uploadCheck(actor, payload) };
      if (!isMutationId(payload.requestId))
        throw new InputError(REQUEST_OUT_OF_DATE);
      const result = runMutation(
        this.ctx.storage,
        "mutations",
        `team-upload:${actor.id}:${payload.requestId}`,
        () => {
          this.profiles.press(actor);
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
      const result = this.saveAs(
        actor,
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
      const result = this.saveAs(
        actor,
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
              now * 1000,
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
      const result = this.saveAs(
        actor,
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
        result = this.saveAs(
          actor,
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
  /**
   * Who this person is to Hone. A call takes one of these and asks it as often as it needs to. The first question
   * stores the roles of the request. A later one stores nothing, and goes by roles stored since the first: they are
   * newer than the request's.
   */
  private honeActor(
    request: Actor,
    surface: HoneSurface,
    team: unknown,
  ): () => CoachingActor {
    let first: string | undefined;
    return () => {
      const sql = this.ctx.storage.sql;
      const stored = () =>
        sql
          .exec<{ roles: string }>(
            "SELECT roles FROM profiles WHERE discord_id=?",
            request.id,
          )
          .toArray()[0]?.roles ?? "[]";
      const since = first === undefined ? undefined : stored();
      const actor =
        since === undefined || since === first
          ? request
          : { ...request, roles: JSON.parse(since) as string[] };
      const who = this.teamGamesWho(actor);
      const settings = this.settings();
      const { captainRoleId, alternateRoleId } = settings;
      const readOnly = this.suspended();
      // Recipients recheck a session owner's cached rank. Remember a verified
      // loss of roles even when that change denies this request.
      if (since === undefined) {
        if (!readOnly)
          sql.exec(
            "UPDATE profiles SET roles=?1 WHERE discord_id=?2 AND roles<>?1",
            JSON.stringify(actor.roles),
            actor.id,
          );
        first = stored();
      }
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
    };
  }
  /** A Captain's or Alternate's switch for automatic film, from Rally. */
  async filmAutoSwitch(actor: Actor, team: unknown, enabled: unknown) {
    let status = 403;
    try {
      this.pauseRefusal();
      const who = this.honeActor(actor, "gameday", team)();
      const { storage } = this.ctx;
      mediaPermission(storage.sql, who);
      status = 400;
      storage.transactionSync(() =>
        setTeamHone(
          storage.sql,
          who.teamId,
          "film-auto",
          enabled,
          actor.id,
          who.now,
        ),
      );
    } catch (error) {
      if (error instanceof InputError) return { error: error.message, status };
      throw error;
    }
    await this.schedule();
    return { result: { filmAuto: enabled === true } };
  }
  extraUsage(
    actor: Actor,
    surface: "player" | "gameday",
    team: unknown,
    page: CreditPage,
  ) {
    let status = 403;
    try {
      const who = this.honeActor(actor, surface, team)();
      if (who.review || who.admin) throw new InputError("Usage unavailable.");
      status = 400;
      const { sql } = this.ctx.storage;
      const film = who.staff ? lineupSettings(sql, who.teamId) : undefined;
      return {
        result: {
          ...creditStatement(
            sql,
            { teamId: who.teamId, userId: who.staff ? null : who.userId },
            who.now,
            page,
          ),
          ...(film?.honePlusEnabled && { filmAuto: film.filmAuto }),
        },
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
      const who = this.honeActor(actor, surface, team)();
      denied = false;
      const result = coachingPanel(this.ctx.storage, who, body);
      if (body) this.cameBack(actor);
      // A sent clip queues a message, a game's map is read again for our color, and a
      // linked number may queue a study.
      if (body) await this.schedule();
      if (!body && game && result.plus && "practice" in result) {
        const action = eventAction(this.ctx.storage.sql, who, this.env, game);
        if (action) result.eventAction = action;
      }
      if (who.admin && result.plus && !who.review) {
        const purse = { teamId: who.teamId, userId: null };
        const balance = creditBalance(this.ctx.storage.sql, purse, who.now);
        return {
          result: {
            ...result,
            usage: videoUsage(this.ctx.storage.sql, who, this.env),
            credits: {
              balance,
              kinds: creditKinds(this.ctx.storage.sql, purse, balance.month),
            },
            jobs: videoJobs(this.ctx.storage.sql, who.teamId),
          },
        } as const;
      }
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
    const ask = this.honeActor(actor, surface, team);
    try {
      const access = () => {
        this.pauseRefusal();
        const who = ask();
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
  /** What this person may see of a full replay's record and numbers. Nothing: none of it. */
  honeRecord(actor: Actor, surface: HoneSurface, team: unknown, id: string) {
    return this.recordFor(this.honeActor(actor, surface, team), id);
  }
  private recordFor(ask: () => CoachingActor, id: string) {
    return this.ofRecord(ask, id, recordGrant);
  }
  private ofRecord<T>(
    ask: () => CoachingActor,
    id: string,
    grant: (sql: SqlStorage, who: CoachingActor, id: string) => T,
  ) {
    let denied = true;
    try {
      this.pauseRefusal();
      const who = ask();
      denied = false;
      if (who.admin || who.review)
        throw new InputError("Game film is unavailable.");
      return { result: grant(this.ctx.storage.sql, who, id) } as const;
    } catch (error) {
      if (error instanceof InputError)
        return { error: error.message, denied } as const;
      throw error;
    }
  }
  /** A file or a minute of a film's record, in one of the places for films. */
  async honeRecordAnswer(
    actor: Actor,
    surface: HoneSurface,
    team: unknown,
    id: string,
    search: string,
  ) {
    const ask = this.honeActor(actor, surface, team);
    // The roles of the request are stored before any wait, and a refusal takes no place.
    const first = this.recordFor(ask, id);
    if (first.error !== undefined) return first;
    try {
      return await this.figurePlaces.film(() =>
        // Asked once there is a place: what it grants may have changed while waiting.
        recordResponse(
          this.env.HONE_FILM,
          this.recordFor(ask, id).result,
          new URLSearchParams(search),
          () => this.ofRecord(ask, id, bodyGrant).result,
          () => this.ofRecord(ask, id, namesGrant).result,
        ),
      );
    } catch (error) {
      if (error instanceof Busy) return crowded();
      throw error;
    }
  }
  /**
   * A Captain's or Alternate's change of a number of a film, or with no body the list of them. Nothing: not theirs to
   * see, the same for everybody who may not.
   */
  async honeNumber(
    actor: Actor,
    surface: HoneSurface,
    team: unknown,
    id: string,
    body?: Record<string, unknown>,
    // The reading of the page that asks.
    make?: string | null,
  ) {
    let denied = true;
    const ask = this.honeActor(actor, surface, team);
    try {
      // Asked again after storage was read, as `honeMedia` does.
      const access = () => {
        denied = true;
        this.pauseRefusal();
        const who = ask();
        denied = false;
        return who;
      };
      access();
      const { storage } = this.ctx;
      const bucket = this.env.HONE_FILM;
      const result = await this.figurePlaces.film(async (over) =>
        body
          ? changeNumber(storage, bucket, access, id, body, over, make)
          : numberFixes(storage.sql, bucket, access, id, make),
      );
      // The study of the film is due again. Not held against the time: it is saved by now.
      if (body && result) await this.schedule();
      return { result };
    } catch (error) {
      if (error instanceof Busy) return { result: "busy" } as const;
      if (error instanceof OtherMaking) return { result: "changed" } as const;
      if (error instanceof InputError) return { error: error.message, denied };
      throw error;
    }
  }
  /**
   * "Is this you?" for one film: the player's questions, or with a body their answer to one. Nothing: there is nothing
   * to ask them.
   */
  async honeTaps(
    actor: Actor,
    surface: HoneSurface,
    team: unknown,
    id: string,
    body?: Record<string, unknown>,
    // The reading of the page that asks.
    make?: string | null,
    // The asker has stopped waiting: nothing is saved after.
    late = () => false,
  ) {
    let denied = true;
    const ask = this.honeActor(actor, surface, team);
    try {
      const access = () => {
        denied = true;
        this.pauseRefusal();
        const who = ask();
        denied = false;
        return who;
      };
      access();
      const { storage } = this.ctx;
      const bucket = this.env.HONE_FILM;
      const result = await this.figurePlaces.film(async (over) =>
        body
          ? pressTap(
              ...([storage, bucket, access, id, body] as const),
              () => over() || late(),
              make,
            )
          : filmTaps(storage.sql, bucket, access, id, make),
      );
      return { result };
    } catch (error) {
      if (error instanceof Busy) return { result: "busy" } as const;
      if (error instanceof OtherMaking) return { result: "changed" } as const;
      if (error instanceof InputError) return { error: error.message, denied };
      throw error;
    }
  }
  /** A thumb on one thing Hone+ said, by the key its page has it under. Not theirs and gone are one answer. */
  async honeRate(
    actor: Actor,
    surface: HoneSurface,
    team: unknown,
    write: RatingWrite,
  ) {
    let denied = true;
    try {
      this.pauseRefusal();
      const who = this.honeActor(actor, surface, team)();
      denied = false;
      const { sql } = this.ctx.storage;
      const saved = this.ctx.storage.transactionSync(() =>
        rate(sql, who, honeView(sql, who), write.subject, write),
      );
      if ("rating" in saved) {
        // The ratings' daily run may have had nothing to wake for until now.
        await this.schedule();
        return { result: saved };
      }
      return "bad" in saved
        ? { error: saved.bad, wait: saved.wait, denied }
        : { denied: true };
    } catch (error) {
      if (error instanceof InputError) return { error: error.message, denied };
      throw error;
    }
  }
  /** `honeTaps` for a Discord press, with a failed or refused one as something to show. */
  private async discordTaps(
    actor: Actor,
    { team, film, press }: NonNullable<ReturnType<typeof tapsPress>>,
    late: () => boolean,
  ): Promise<TapsRead> {
    const asked = async (
      body?: TapPress,
    ): Promise<TapsRead | { refused: string | undefined }> => {
      const reply = await this.honeTaps(
        actor,
        "player",
        team,
        film,
        body,
        undefined,
        late,
      );
      if (reply.result === "busy") return { failed: true } as const;
      if (reply.result === "changed") return { refused: undefined };
      if (reply.result) return { taps: reply.result };
      return { refused: reply.error };
    };
    try {
      const answered = await asked(press);
      if (!("refused" in answered)) return answered;
      // Asked again, to say why on what is open now. No reason: the film changed under an old button.
      const now = press ? await asked() : answered;
      if ("taps" in now)
        return {
          ...now,
          refused:
            answered.refused?.replace(". Try again.", "") ?? "Film changed",
        };
      return "failed" in now ? now : { none: true };
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "hone_taps_failed",
          error: error instanceof Error ? error.message : "unknown",
        }),
      );
      return { failed: true };
    }
  }
  /** The player's own shifts of a film, read as the web's "My shifts" reads them, for a Discord press. */
  private async discordShifts(
    actor: Actor,
    { team, film }: NonNullable<ReturnType<typeof tapsPress>>,
  ): Promise<TapsRead["own"]> {
    try {
      const ask = this.honeActor(actor, "player", team);
      return await this.figurePlaces.film(() =>
        ownShifts(this.env.HONE_FILM, this.recordFor(ask, film).result),
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "hone_shifts_failed",
          error: error instanceof Error ? error.message : "unknown",
        }),
      );
      return "failed";
    }
  }
  /**
   * What a Discord press reads of a film before it is answered, with its answer saved first. Only for a page of the
   * player's own shifts, and given up in time for Discord, which waits three seconds.
   */
  private async discordReads(
    actor: Actor,
    tapped: NonNullable<ReturnType<typeof tapsPress>>,
  ): Promise<TapsRead | undefined> {
    const { team, film, sweater } = tapped;
    if (
      sweater !== undefined &&
      !this.ctx.storage.sql
        .exec(
          "SELECT 1 FROM confirmed_scrimmage_film f JOIN profiles p USING(person_id) WHERE p.discord_id=? AND f.team_id=? AND f.local_date=? AND f.number=?",
          actor.id,
          team,
          film.slice("scrimmage-".length),
          Number(sweater),
        )
        .toArray().length
    )
      return;
    let late = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<"slow">((done) => {
      timer = setTimeout(() => {
        late = true;
        done("slow");
      }, 2_000);
    });
    const taps = await Promise.race([
      this.discordTaps(actor, tapped, () => late),
      slow,
    ]);
    // After the press, so that the shifts include its answer.
    const own =
      taps === "slow"
        ? taps
        : await Promise.race([this.discordShifts(actor, tapped), slow]);
    clearTimeout(timer);
    return {
      ...(taps === "slow" ? { failed: true as const } : taps),
      own: own === "slow" ? "failed" : own,
    };
  }
  /** One film's counted numbers for this person. Nothing: the film is not theirs to see. */
  async honeFigures(
    actor: Actor,
    surface: HoneSurface,
    team: unknown,
    id: string,
    sweater?: { number: number; color: number },
    make?: string | null,
  ) {
    let denied = true;
    const ask = this.honeActor(actor, surface, team);
    const who = () => {
      const who = ask();
      denied = false;
      if (who.admin || who.review)
        throw new InputError("Game film is unavailable.");
      return who;
    };
    try {
      this.pauseRefusal();
      who();
      const result = await filmFigures(
        this.ctx.storage.sql,
        this.env.HONE_FILM,
        this.figurePlaces,
        who,
        id,
        sweater,
        make,
      );
      return { result } as const;
    } catch (error) {
      if (error instanceof Busy) return { result: "busy" } as const;
      if (error instanceof OtherMaking) return { result: "changed" } as const;
      if (error instanceof InputError)
        return { error: error.message, denied } as const;
      throw error;
    }
  }
  /** The games on film behind "From film". Nothing: this reader gets no season's figures. */
  private onFilm(
    actor: Actor,
    surface: "player" | "gameday",
    team: unknown,
    season?: string,
    person?: string,
  ) {
    try {
      this.pauseRefusal();
      const who = this.honeActor(actor, surface, team)();
      const { sql } = this.ctx.storage;
      if (who.review || !lineupSettings(sql, who.teamId).honePlusEnabled)
        return;
      const of = season || currentSeason(sql, who.teamId);
      return gamesOnFilm(sql, who, of, person);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
    }
  }
  /** A season's figures. The reader's rank is asked again after the films are read. */
  async honeSeasonFigures(
    actor: Actor,
    surface: HoneSurface,
    team: unknown,
    of: { season?: string; person?: string },
  ) {
    let denied = true;
    const ask = this.honeActor(actor, surface, team);
    const who = () => {
      const who = ask();
      denied = false;
      if (who.admin || who.review)
        throw new InputError("Game film is unavailable.");
      return who;
    };
    try {
      this.pauseRefusal();
      who();
      const result = await figures(
        this.ctx.storage.sql,
        this.env.HONE_FILM,
        this.figurePlaces,
        actor.id,
        who,
        of,
      );
      return { result } as const;
    } catch (error) {
      if (error instanceof Busy) return { result: "busy" } as const;
      if (error instanceof InputError)
        return { error: error.message, denied } as const;
      throw error;
    }
  }
  /** The Hone+ addendum, for a person of a team with Hone+; a body marks it seen. */
  honePrivacy(
    actor: Actor,
    surface: "player" | "gameday",
    body?: Record<string, unknown>,
  ) {
    let denied = true;
    try {
      this.pauseRefusal();
      const { sql } = this.ctx.storage;
      const person = privacyReader(sql, this.teamGamesWho(actor), surface);
      denied = false;
      return { result: honePrivacy(sql, person, body) } as const;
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
      const who = this.honeActor(actor, surface, team)();
      if (who.admin || who.review)
        throw new InputError("Open ice is unavailable.");
      const core = this.leagueCore();
      denied = false;
      if (!body) return { result: iceCatalog(core, who) } as const;
      const result = this.ctx.storage.transactionSync(() =>
        iceChange(core, who, body),
      );
      // A committed reservation survives a lost call to the runner. The
      // existing reservedWake alarm also services native Discord requests. A
      // claimed sweater may queue a study.
      await this.schedule();
      if (body.action === "run") {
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
    const ask = this.honeActor(actor, "gameday", team);
    try {
      const access = () => {
        this.pauseRefusal();
        const who = ask();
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
    const sql = this.ctx.storage.sql;
    // Read before `begin` turns the job running: a begin delivered again asks for nothing.
    const first = update.action === "begin" && isReserved(sql, ticket);
    const result = commitReceipt(
      this.ctx.storage,
      ticket,
      this.env,
      Math.floor(Date.now() / 1000),
      active,
      update,
      switchedOff,
    );
    // Never waited for: the film goes out with or without the sheet.
    if (first && result.state === "running")
      void askJobSheets(this.leagueCore(), ticket).catch(() => {});
    if (
      (result.state === "complete" &&
        (studyAlarm(this.ctx.storage.sql) !== undefined ||
          bodiesWake(this.ctx.storage.sql).length)) ||
      ((result.state === "complete" ||
        result.state === "failed" ||
        result.state === "uncertain" ||
        result.state === "cancelled") &&
        replayCleanupWake(this.ctx.storage.sql) !== undefined)
    )
      await this.schedule();
    return result;
  }
  /** Only the runner that makes a film's bodies asks. A server that is gone takes its last word all the same. */
  async honeBodies(ticket: BodyTicket, update: BodyUpdate): Promise<boolean> {
    if (this.review || ticket.guildId !== this.serverIdOrNull())
      return update.action === "end";
    const held = commitBodies(
      this.ctx.storage,
      !this.teamOff() && !this.suspended(),
      ticket,
      update,
      Math.floor(Date.now() / 1000),
    );
    if (update.action !== "check") await this.schedule();
    return held;
  }
  /** Only the runner that reads a film again asks. */
  async honeAgain(again: Again, update: AgainUpdate): Promise<AgainAnswer> {
    if (this.review || again.guildId !== this.serverIdOrNull())
      return { over: true };
    const answer = await commitAgain(
      this.ctx.storage,
      this.env.HONE_FILM,
      !this.teamOff() && !this.suspended(),
      again,
      update,
    );
    if (update.action !== "enter") await this.schedule();
    return answer;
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
    // The phone sends this by itself, so it brings nobody back who was removed.
    if (isKeptAway(this.ctx.storage.sql, actor.id)) return null;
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
    const reply = playerRead(
      {
        core: this.leagueCore(),
        sql,
        actorId: actor.id,
        actorName: actor.name,
        personId: teamOn ? personOf(sql, actor.id) : undefined,
        rank: who?.rank ?? (() => null),
        manager: who?.access.manager,
        ranks: this.settings(),
        now: Math.floor(Date.now() / 1000),
        zone: this.settings().timeZone,
        roles: actor.roles,
        guildId,
        viewable,
        sharpeningOn: this.sharpeningOn(),
        teamOn,
        iceOn: enabled.has("stick-puck"),
        review: !!this.review,
      },
      view,
      params,
    );
    if (view !== "games" || params.segment !== "results") return reply;
    // Rally says so: it reads the team's figures. Where it has seasons to choose from and names none, it shows them all,
    // and all seasons have no figures.
    const rally = params.surface === "gameday";
    const { teams, seasons } = reply as PlayerGames;
    if (rally && !params.season && seasons?.length) return reply;
    if (params.season === ALL_SEASONS) return reply;
    const onFilm = this.onFilm(
      actor,
      rally ? "gameday" : "player",
      params.team ?? (teams.length === 1 ? teams[0]?.id : undefined),
      params.season,
    );
    return onFilm === undefined ? reply : { ...(reply as PlayerGames), onFilm };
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
            this.profiles.press(actor);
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
        this.profiles.press(actor);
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
      const yes =
        action.action === "sub-reply" && action.reply === "accept" && !replayed
          ? action.askId
          : undefined;
      if (
        yes &&
        (await claimYes(this.ctx.storage, this.ledgers, {
          askId: yes,
          discordId: actor.id,
          press: requestId,
          now: Math.floor(Date.now() / 1000),
        }))
      )
        throw new InputError(YES_ELSEWHERE);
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
      if (yes) pressOver(this.ctx.storage, yes, actor.id);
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
      return dayAndTime(Number(at), Date.now() / 1000, zone, "context");
    });
  }
  private playerEnv(actor: Actor): PlayerEnv {
    const sql = this.ctx.storage.sql;
    const who = this.teamGamesWho(actor);
    const roles = this.settings();
    // Before they are looked for.
    this.cameBack(actor);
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
    this.profiles.press(actor);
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
    const saved = personOf(this.ctx.storage.sql, actor.id);
    if (saved && action.discordMessages !== undefined)
      setMessages(this.ctx.storage.sql, saved, action.discordMessages);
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
    this.profiles.press(actor);
    canBook(this.playerHost(), config, actor, true);
    if (!this.profiles.read(actor.id).registered_at)
      throw new InputError("Register first.");
    if (!this.stock().some((h) => h.id === action.hollow && bookable(h)))
      throw new InputError("Choose an available hollow.", "hollow");
    reserve(
      this.playerHost(),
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
      this.profiles.press(actor);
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
    cancel(this.playerHost(), config, actor.id);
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
      // His own words: the line naming the session does not count.
      note.replace(/^For [^\n]{0,24}\n/, "").length > 300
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
    return this.gamedayRead(actor, (caller, now, zone) =>
      gamedayRules(this.ctx.storage.sql, caller, team, { now, zone }),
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
        this.profiles.press(actor);
        const caller = this.gamedayCaller(actor);
        const now = Math.floor(Date.now() / 1000);
        const gameAction = isGameAction(payload.action)
          ? applyGameOp
          : isCaptainAction(payload.action)
            ? applyCaptainOp
            : isPenaltyAction(payload.action)
              ? applyPenaltyOp
              : null;
        if (isAlternateAction(payload.action))
          return applyAlternateOp(
            {
              ...caller,
              zone: this.settings().timeZone,
              core: this.leagueCore(),
              settings: this.settings(),
            },
            payload,
          );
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
      bench.duties(
        this.ctx.storage.sql,
        caller,
        input,
        now,
        this.gamedayLinks(),
      ),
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
  /** The id only: the route names it, and only to someone who can view it. */
  async lineupChannel(actor: Actor, input: { team: unknown; game: unknown }) {
    // A review session has no Discord to name it from.
    if (this.review) return null;
    try {
      return (
        this.benchRead(actor, (caller) =>
          bench.lineupChannel(this.ctx.storage.sql, caller, input),
        ).view ?? null
      );
    } catch (error) {
      if (error instanceof InputError) return null;
      throw error;
    }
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
  /** A press of Message on a teammate's page: their Discord id, or the same null for every refusal. */
  async messageTeammate(actor: Actor, input: { person: unknown }) {
    if (this.suspended() || this.teamOff() !== null || this.review)
      return { discordId: null };
    const { address, first } = this.ctx.storage.transactionSync(() => {
      this.profiles.press(actor);
      return pressMessage(this.ctx.storage.sql, {
        actorId: actor.id,
        me: personOf(this.ctx.storage.sql, actor.id) ?? "",
        them: typeof input.person === "string" ? input.person : "",
        now: Date.now(),
        zone: this.settings().timeZone,
      });
    });
    // The day's first press sets the alarm that forgets it.
    if (first) await this.schedule();
    return { discordId: address };
  }
  async playerReliability(
    actor: Actor,
    input: { team: unknown; person: unknown },
  ) {
    return this.benchRead(actor, (caller) => {
      const read = bench.playerReliability(this.ctx.storage.sql, caller, input);
      const onFilm = this.onFilm(
        actor,
        "gameday",
        input.team,
        undefined,
        read.personId,
      );
      return { ...read, ...(onFilm !== undefined && { onFilm }) };
    });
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
          this.profiles.press(actor);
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
  /** A team's season goals: goal-set, goal-change and goal-remove. */
  async gamedayGoalAction(actor: Actor, input: Record<string, unknown>) {
    return this.benchWrite(actor, "goals", input, (caller, now) =>
      goalAction(this.ctx.storage.sql, caller, now, input),
    );
  }
  /** The sub list and the asks: sub-list-save, ask-start, ask-stop, ask-reply. */
  async gamedaySubAction(actor: Actor, input: Record<string, unknown>) {
    return this.benchWrite(actor, "subs", input, (caller, now) =>
      bench.subAction(
        this.leagueCore(),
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
  /** Ask to join a team: the asker's own view. */
  async joinView(actor: Actor) {
    return this.joinRun((now) => {
      this.profiles.ensure(actor);
      joins.settleJoins(this.ctx.storage.sql, now);
      return joins.joinView(
        this.ctx.storage.sql,
        personOf(this.ctx.storage.sql, actor.id) ?? "",
        now,
      );
    });
  }
  /** The asker's presses: ask and take-back. */
  async joinAction(actor: Actor, input: Record<string, unknown>) {
    return this.joinRun((now) => {
      this.pauseRefusal();
      this.profiles.press(actor);
      const sql = this.ctx.storage.sql;
      const personId = personOf(sql, actor.id) ?? "";
      if (input.action === "ask")
        joins.askToJoin(sql, personId, actor.roles, input.team, now);
      else if (input.action === "take-back")
        joins.takeBack(sql, personId, input.id, now);
      else throw new InputError(JOIN_ASK_REFUSAL);
      return joins.joinView(sql, personId, now);
    });
  }
  /** Open requests: one team's for its Captain, Alternates and managers; every team's for a manager. */
  async joinRequests(actor: Actor, team: string | null) {
    return this.joinRun((now) => ({
      requests: joins.openRequests(
        this.leagueCore(),
        this.teamGamesWho(actor),
        team,
        now,
      ),
    }));
  }
  async joinAnswer(actor: Actor, input: Record<string, unknown>) {
    return this.joinRun((now) => {
      this.pauseRefusal();
      this.cameBack(actor);
      return joins.answerJoin(
        this.leagueCore(),
        this.teamGamesWho(actor),
        input,
        now,
      );
    });
  }
  /** Deleted accounts are read first, then the step runs in one transaction. */
  private async joinRun<T>(
    step: (now: number) => T,
  ): Promise<{ result: T } | { error: string }> {
    const now = Math.floor(Date.now() / 1000);
    await joins.endDeletedJoins(this.leagueCore(), now);
    try {
      const off = this.teamOff();
      if (off) throw new InputError(off);
      if (this.ctx.storage.kv.get("absent-since") !== undefined)
        throw new InputError(JOIN_ASK_REFUSAL);
      const result = this.ctx.storage.transactionSync(() => step(now));
      await this.schedule();
      return { result };
    } catch (error) {
      if (error instanceof InputError) return { error: error.message };
      throw error;
    }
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
      (teamId) => !!teamPostChannel({ storage: this.ctx.storage }, teamId),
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
  /** Who sits out, across the teams; null for anyone but a manager. */
  async teamSuspensions(actor: Actor) {
    const who = this.teamGamesWho(actor);
    seedRules(this.ctx.storage);
    return sittingOut(this.ctx.storage.sql, who, {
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
  /** What the People reads see; null for anyone the office has no People page for. */
  private peopleContext(actor: Actor): PeopleContext | null {
    const { settings, allowed } = this.officeScope(actor);
    if (!allowed.people) return null;
    const now = Math.floor(Date.now() / 1000);
    return {
      sql: this.ctx.storage.sql,
      viewer: { manager: allowed.teams, sharpener: allowed.sharpening },
      settings,
      now,
      today: todayIn(now, settings.timeZone).toString(),
      // Only the league half asks a source, so Teams off reads none.
      rosterTeams: allowed.teams ? this.rosterTeams() : undefined,
    };
  }
  async peopleList(
    actor: Actor,
    asked: Record<string, string | null | undefined>,
  ) {
    const context = this.peopleContext(actor);
    if (!context) return null;
    return {
      ...peopleList(context, asked),
      sync: context.viewer.sharpener
        ? (this.ctx.storage.kv.get("member-sync") ?? null)
        : null,
      timeZone: this.settings().timeZone,
    };
  }
  async peoplePerson(actor: Actor, ref: string) {
    const context = this.peopleContext(actor);
    if (!context) return { refused: 403 as const };
    const found = peoplePerson(context, this.teamGamesWho(actor), ref);
    return found ?? { refused: 404 as const };
  }
  /** The strong matches a manager confirms at once, with the revision the confirm carries. */
  async peopleMatches(actor: Actor) {
    const context = this.peopleContext(actor);
    if (!context?.viewer.manager) return null;
    const view = playersView(
      context.sql,
      this.teamGamesWho(actor),
      {},
      context.today,
      context.rosterTeams,
    );
    return view?.matchReview ?? null;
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
      if (state && state !== "missing") {
        recordVerified(this.ctx.storage, [payload.channelId]);
        if (payload.channelForum)
          noteForums(this.ctx.storage, [
            { id: String(payload.channelId), forum: true },
          ]);
      }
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
      this.profiles.press(actor);
      recordVerified(this.ctx.storage, verified);
      if (action === "rank-set" || action === "rank-clear")
        writeRank(sql, access, actor, payload, this.settings());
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
        if (payload.useDefaults !== true)
          keepColleagues(sql, teamId, patch, payload.base);
        if (payload.useDefaults === true) clearGameSettings(sql, teamId);
        else saveGameSettings(sql, teamId, patch);
        // A raised or cleared maximum moves waiters in with the save.
        if (payload.useDefaults === true || changesSeats(patch))
          rebalanceTeam(sql, teamId, now);
      } else if (
        action === "hone" ||
        action === "hone-plus" ||
        action === "film-auto"
      ) {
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
      (payload.action === "profile-complete" ||
        payload.action === "profile-sharpen") &&
      payload.correct === true &&
      payload.pairs === 0
    ) {
      this.operator(actor);
      await this.identifyUsagePool(
        String(payload.sessionId ?? payload.eventId),
        String(payload.profileId || actor.id),
      );
    }
    const result = this.ctx.storage.transactionSync(() => {
      this.profiles.press(actor);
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
          this.settings(),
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
            actor.id,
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
        this.cancelFor(
          this.sessionOf(payload.sessionId),
          id,
          payload.slot,
          actor.id,
        );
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
        capacity: number;
        booked: number;
      }>(
        `SELECT s.id, json_extract(s.config, '$.description') AS description, json_extract(s.config, '$.startsAt') AS startsAt,
       COALESCE(json_extract(s.config, '$.capacity'), 1) AS capacity,
       json_extract(s.config, '$.startsAt') + COALESCE(json_extract(s.config, '$.capacity'), 1) * COALESCE(json_extract(s.config, '$.slotMinutes'), 5) * 60 + ${WORK_GRACE_SECONDS} AS endsAt,
       (SELECT COUNT(*) FROM reservations r WHERE r.session_id = s.id) AS booked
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
    const { timeZone } = this.settings();
    const next = sessions.find((s) => workEndsAt(s) > now);
    const tonight =
      next && daysAway(next.startsAt, now, timeZone) <= 0 ? next : undefined;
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
      ahead: sessionsAhead(sessions, now),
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
        `SELECT r.user_id, COALESCE(m.name,r.user_id) AS name, m.avatar,
      r.slot, r.hollow_id, r.hollow_change, r.completed_at, r.actual_hollow_id, r.actual_cycles_per_blade, r.actual_pairs, r.outcome, r.confirmation_note AS note FROM reservations r
      LEFT JOIN members m ON m.id=r.user_id
      WHERE r.session_id=? ORDER BY r.slot`,
        eventId,
      )
      .toArray();
    const walkIns = this.walkIns(eventId);
    const lastNotes = this.lastNotes(eventId);
    const last = (userId: string) => lastNotes.get(userId) ?? "";
    const sharpened = this.eventWalkIns(eventId);
    const worn = this.numbersWorn(
      [...reservations, ...sharpened].map((row) => row.user_id),
    );
    const plates = this.plates(
      [...reservations, ...walkIns, ...sharpened].map((row) => row.user_id),
    );
    const called = this.namesCalled(
      [...reservations, ...sharpened].map((row) => row.user_id),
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
        name: called.get(r.user_id) ?? r.name,
        number: worn.get(r.user_id) ?? "",
        ...lettered(r.user_id),
        last_note: last(r.user_id),
      })),
      offers: offerCounts(this.ctx.storage.sql, event.id),
      /** Walk-ins that were sharpened. */
      walkups: sharpened.map((w) => ({
        ...w,
        name: called.get(w.user_id) ?? w.name,
        number: worn.get(w.user_id) ?? "",
        ...lettered(w.user_id),
      })),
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
        avatar: string | null;
        hollow_id: string;
        created_at: number;
        cycles: number;
        passes_per_blade: number | null;
        completed_at: number | null;
        note: string;
      }>(
        `SELECT e.user_id, COALESCE(m.name,e.user_id) AS name, m.avatar,
         e.hollow_id, e.created_at, u.cycles, u.cycles / NULLIF(2 * u.uses, 0) AS passes_per_blade,
         w.completed_at, COALESCE(w.confirmation_note,'') AS note
         FROM events e JOIN usage_log u ON u.id = 'event:' || e.session_id || ':' || e.user_id
         LEFT JOIN walkins w ON w.session_id=e.session_id AND w.user_id=e.user_id
         LEFT JOIN members m ON m.id=e.user_id
         WHERE e.kind='completed' AND e.session_id=? ORDER BY e.created_at, e.id`,
        eventId,
      )
      .toArray();
  }

  /** The Walk-ins of a session in the order they came: waiting, or settled there. */
  private walkIns(sessionId: string) {
    const rows = this.ctx.storage.sql
      .exec<WalkIn & { avatar: string | null }>(
        `SELECT w.*, f.current_hollow IS NOT w.hollow_id AS hollow_change, m.name AS user_name, m.avatar,
         NULL AS player_name FROM walkins w
         LEFT JOIN members m ON m.id=w.user_id LEFT JOIN profiles f ON f.discord_id=w.user_id
         WHERE w.session_id=? ORDER BY w.added_at, w.user_id`,
        sessionId,
      )
      .toArray();
    return this.numbered(rows);
  }
  /** The jersey number of each account. */
  private numbersWorn(userIds: readonly string[]) {
    return accountNumbers(this.ctx.storage.sql, userIds, {
      teamOn: this.enabledModules().has("team"),
    });
  }
  private namesCalled(userIds: readonly string[]) {
    return accountNames(this.ctx.storage.sql, userIds, {
      teamOn: this.enabledModules().has("team"),
    });
  }
  /** Rows keyed by Discord account, under the name each person goes by. */
  private called<T extends { id: string; name: string }>(rows: T[]) {
    const names = this.namesCalled(rows.map((row) => row.id));
    return rows.map((row) => ({ ...row, name: names.get(row.id) ?? row.name }));
  }
  private numbered<T extends { user_id: string; player_name?: string | null }>(
    rows: T[],
  ) {
    const ids = rows.map((row) => row.user_id);
    const worn = this.numbersWorn(ids);
    const called = this.namesCalled(ids);
    return rows.map((row) => ({
      ...row,
      ...(called.has(row.user_id) && { player_name: called.get(row.user_id) }),
      player_number: worn.get(row.user_id) || null,
    }));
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
    if (isKeptAway(this.ctx.storage.sql, userId))
      throw new InputError(
        "They were removed. They can come back with /sharpen.",
      );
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
    /** A correction says when the work was done; it has no limit in time. */
    correctedFrom?: number,
  ): number {
    const waiting = this.walkIns(config.id).find((w) => w.user_id === userId);
    if (correctedFrom === undefined && !workOpen(config))
      throw new InputError("Choose an upcoming event.");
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
        undefined,
        waiting?.first_completed_at ?? undefined,
      );
      // A sharpening since this work still says what is on the skates.
      if (
        correctedFrom === undefined ||
        !this.sharpenedSince(userId, config.id, correctedFrom)
      )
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

  /** Whether a pair of this player outside the session was sharpened after a time. */
  private sharpenedSince(userId: string, sessionId: string, at: number) {
    return (
      this.ctx.storage.sql
        .exec(
          `SELECT 1 FROM events e
           LEFT JOIN walkins w ON w.session_id=e.session_id AND w.user_id=e.user_id
           LEFT JOIN reservations r ON r.session_id=e.session_id AND r.user_id=e.user_id
           WHERE e.kind='completed' AND e.user_id=? AND e.session_id<>?
             AND COALESCE(w.first_completed_at, w.completed_at, r.first_completed_at, r.completed_at, e.created_at) > ? LIMIT 1`,
          userId,
          sessionId,
          at,
        )
        .toArray().length > 0
    );
  }

  /** Turns one recorded outcome of a Walk-in into the other, as a reservation's is turned. */
  private correctWalkIn(
    actor: Actor,
    id: string,
    payload: Record<string, unknown>,
    cycles: number,
  ): number {
    const config = this.sessionOf(payload.eventId);
    if (config.cancelled) throw new InputError("This session was cancelled.");
    const walkIn = this.walkIns(config.id).find((w) => w.user_id === id);
    const pairs = payload.pairs === 0 ? 0 : 1;
    // A player with a reservation is refused by the settling below.
    if (
      !walkIn?.completed_at ||
      payload.expectedCompletedAt !== walkIn.completed_at
    )
      throw new InputError(
        this.bookings(config.id).some((r) => r.user_id === id)
          ? "This player has a reservation. Reopen the player to confirm it."
          : WALK_IN_CHANGED,
      );
    const sharpened = bookingOutcome(walkIn) === "sharpened";
    if (sharpened === pairs > 0)
      throw new InputError(`This ${WALK_IN} is already recorded.`);
    const note = this.shiftNote(payload.note) ?? walkIn.confirmation_note ?? "";
    this.reopen(
      config,
      walkIn,
      walkIn.prior_note,
      // Skates that were not sharpened used no ring yet.
      walkIn.first_completed_at ?? (sharpened ? walkIn.completed_at : null),
    );
    if (payload.confirmProfileHollows === true)
      this.confirmScanHollows(actor, id, payload);
    return this.settleWalkIn(
      config,
      id,
      actor.id,
      {
        hollow: String(payload.hollow),
        cycles,
        pairs,
        note,
        confirmed: payload.hollowChangeConfirmed === true,
      },
      walkIn.first_completed_at ?? walkIn.completed_at,
    );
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
    if (payload.correct === true)
      return this.correctWalkIn(actor, id, payload, cycles);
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
            `Already recorded, ${hollowSize(prior.hollow_id)}${prior.passes_per_blade ? `, ${passesPerBlade(prior.passes_per_blade)}` : ""}.`,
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
  private undoSettled(
    sessionId: string,
    userId: string,
    completedAt: number,
    by: string,
    /** Returns whether the player hears that their pair is not done after all. */
  ): boolean {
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
    // A pair given back is to do again, whatever was skipped before.
    const kv = this.ctx.storage.kv;
    kv.put(
      `skipped:${sessionId}`,
      (kv.get<string[]>(`skipped:${sessionId}`) ?? []).filter(
        (id) => id !== userId,
      ),
    );
    // A Walk-in has no player's message.
    if (!("slot" in booking)) {
      this.reopen(config, booking, booking.prior_note);
      return false;
    }
    this.reopen(config, booking, "");
    return withdrawSettledNotices(
      this.ctx.storage,
      sessionId,
      userId,
      notDoneYet(
        this.settings().timeZone,
        this.serverBrand()?.name,
        {
          at: reservationArrival(config.startsAt, booking, config.slotMinutes),
          hollow: booking.hollow_id ?? "radius-1_2",
          by: this.plainName(by),
        },
        this.sessionUrl(config),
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
    this.ctx.storage.sql.exec(
      `UPDATE ${reserved ? "reservations" : "walkins"} SET first_completed_at = ? WHERE session_id = ? AND user_id = ?`,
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
    // A reservation's use and a Walk-in's are kept under their own ids.
    for (const id of [
      `booking:${sessionId}:${userId}`,
      `event:${sessionId}:${userId}`,
    ]) {
      const receipt = this.ctx.storage.sql
        .exec<{ created_at: number }>(
          "SELECT created_at FROM usage_log WHERE id = ? AND pool_id IS NULL",
          id,
        )
        .toArray()[0];
      if (!receipt) continue;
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
    const club = off === "sharpening" ? this.serverBrand()?.name : undefined;
    const pairs =
      club && personOf(this.ctx.storage.sql, actor.id)
        ? this.profiles.read(actor.id).history.length
        : 0;
    if (club)
      return privateMessage(
        refused(
          `The ${escapeMarkdown(club)} closed their sharpening. ${
            i.data?.custom_id?.startsWith("sharpen:cancel:")
              ? "Nothing was cancelled"
              : "No slot was taken"
          }`,
          [
            row([
              press("pairs", "profile:history:0"),
              ...(admin ? [press("dashboard", webUrl("/settings"))] : []),
            ] as unknown as Buttons),
          ],
          pairs
            ? `Your ${counted(pairs, "pair")} ${pairs === 1 ? "is" : "are"} still in your history`
            : undefined,
        ),
        i.data?.values ? i : undefined,
      );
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
  private ringList(): Message {
    const { cyclesPerBlade, lowRingPercent } = this.settings();
    return allRings(
      this.stock(),
      cyclesPerBlade,
      lowRingPercent,
      this.equipmentEpoch(),
    );
  }
  private ringOf(ring: HollowStock) {
    const { cyclesPerBlade, lowRingPercent } = this.settings();
    return {
      ...ring,
      passes: cyclesPerBlade,
      lowPercent: lowRingPercent,
      epoch: this.equipmentEpoch(),
    };
  }
  private ringDetails(ring: HollowStock) {
    // Pairs that wait for this ring and have counted nothing yet.
    const booked = this.ctx.storage.sql
      .exec<{ pairs: number }>(
        `SELECT COUNT(*) AS pairs FROM (SELECT session_id, hollow_id, completed_at FROM reservations UNION ALL SELECT session_id, hollow_id, completed_at FROM walkins) r
         JOIN sessions s ON s.id = r.session_id
         WHERE r.hollow_id = ? AND r.completed_at IS NULL AND COALESCE(json_extract(s.config, '$.cancelled'), 0) = 0 AND json_extract(s.config, '$.startsAt') > ?`,
        ring.id,
        Math.floor(Date.now() / 1000) - 86_400,
      )
      .one().pairs;
    return oneRing(this.ringOf(ring), booked);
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
        this.cameBack(actor);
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
    this.cameBack(actor);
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
    const rows = this.ctx.storage.sql
      .exec<Reservation>(
        "SELECT *, (SELECT name FROM members WHERE members.id = reservations.user_id) AS user_name, NULL AS player_name FROM reservations WHERE session_id = ? ORDER BY hollow_change, CASE WHEN hollow_change THEN (SELECT MAX(events.id) FROM events WHERE events.session_id=reservations.session_id AND events.user_id=reservations.user_id AND events.kind='reserved') ELSE slot END",
        id,
      )
      .toArray();
    return this.numbered(rows);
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
  /** The next posted session with a free slot that anyone may book. */
  private nextOpenSession(now: number): SessionConfig | undefined {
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
    return next ? JSON.parse(next.config) : undefined;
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
      const session = this.nextOpenSession(now);
      this.notify(
        `request:${request.hollow_id}:${request.user_id}:${request.created_at}`,
        request.user_id,
        hollowHere(
          request.hollow_id,
          this.settings().timeZone,
          this.serverBrand()?.name,
          guildId,
          session && { at: session.startsAt, id: session.id },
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
    const core: Core = { storage: this.ctx.storage, env: this.env };
    const drawings = { left: DRAWINGS_PER_PASS };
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
    const batch = [
      ...this.modules
        .filter((module) => enabled.has(module.id))
        .flatMap((module) =>
          due(module.id).map((notice) => ({
            ...notice,
            module,
            team: module.id === "team",
          })),
        ),
      ...due("core").map((notice) => ({
        ...notice,
        module: CORE_NOTICES,
        team: false,
      })),
    ];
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
        // A request is queued empty: it is built first, so that its picture is drawn with it.
        if (notice.message === "{}") {
          notice.module.noticeReady?.({ storage: this.ctx.storage }, notice.id);
          notice.message =
            sql
              .exec<{ message: string }>(
                "SELECT message FROM notices WHERE id = ?",
                notice.id,
              )
              .toArray()[0]?.message ?? notice.message;
        }
        // The picture is made before anything is checked or sent; making it may have let other work in.
        let spec = (JSON.parse(notice.message) as Message).pictures?.[0];
        const first = await postPicture(
          core,
          NOTICES,
          spec,
          drawings,
          this.ctx.exports.Pictures as unknown as Painter,
        );
        if (first === "later") continue;
        let drawn = first;
        // Drawn after the check, so the check is made again before the send.
        let drawnLate = false;
        if (spec) {
          const kept = sql
            .exec<{ message: string }>(
              "SELECT message FROM notices WHERE id = ?",
              notice.id,
            )
            .toArray()[0];
          if (kept?.message !== notice.message) continue;
        }
        const deliver = async (
          method: "POST" | "PATCH",
          path: string,
          message: Message,
        ) => {
          // An edit rings nobody.
          const payload = (file: boolean) =>
            method === "POST"
              ? rung(notice.ring, outgoing(message, file))
              : outgoing(message, file);
          type Sent = { id?: string; channel_id?: string };
          const words = () =>
            discordRequest<Sent>(
              method,
              path,
              payload(false),
              this.env.DISCORD_BOT_TOKEN,
            );
          // A message rebuilt since then may show another picture.
          if (
            !drawn ||
            JSON.stringify(message.pictures?.[0]) !== JSON.stringify(spec)
          )
            return words();
          return discordUpload<Sent>(
            method,
            path,
            payload(true),
            [drawn.file],
            this.env.DISCORD_BOT_TOKEN,
          ).catch(async (error) => {
            if (!(await refusesFile(core, NOTICES, error))) throw error;
            return words();
          });
        };
        // A queued DM is re-checked by its module from stored state first; a throw retries it with its backoff.
        if (!offer) {
          const ready = notice.module.noticeReady?.(
            { storage: this.ctx.storage },
            notice.id,
          );
          if (ready === "drop") {
            drop();
            continue;
          }
          if (ready === "wait") continue;
          // The check may have rebuilt the message from the stored game.
          notice.message =
            sql
              .exec<{ message: string }>(
                "SELECT message FROM notices WHERE id = ?",
                notice.id,
              )
              .toArray()[0]?.message ?? notice.message;
          // Queued without its message: the picture of the rebuilt one is drawn now.
          if (!spec) {
            spec = (JSON.parse(notice.message) as Message).pictures?.[0];
            if (spec) {
              const made = await postPicture(
                core,
                NOTICES,
                spec,
                drawings,
                this.ctx.exports.Pictures as unknown as Painter,
              );
              if (made === "later") continue;
              drawn = made;
              drawnLate = true;
            }
          }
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
          await deliver(
            "PATCH",
            `/channels/${target.channelId}/messages/${target.messageId}`,
            JSON.parse(notice.message),
          );
          // Queued again while the edit was on its way: that one still has to go.
          const again = sql
            .exec(
              "SELECT 1 FROM notices WHERE id = ? AND message != ?",
              notice.id,
              notice.message,
            )
            .toArray().length;
          if (!again) drop();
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
          if ((notice.team || notice.module === CORE_NOTICES) && channelId)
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
              offer
                ? offerGeneration(this.ctx.storage, notice.id)
                : noticeSaid(this.ctx.storage, notice.id),
            )
          : notice.id.slice(-25);
        // Asked too often today over all servers: passed over, like this server's own limit.
        const asked = Math.floor(Date.now() / 1000);
        if (
          notice.team &&
          !(await countAsk(
            this.ctx.storage,
            this.ledgers,
            notice.id,
            notice.user_id,
            asked,
          ))
        ) {
          const quiet = quietTimes(this.leagueCore());
          if (quiet) passOver(sql, notice.id, asked, quiet);
          drop();
          continue;
        }
        // While the picture was drawn or the channel made, a player can answer,
        // turn messages off or leave the team, a sender can be blocked, a game
        // can move or the rink can post an official locker room.
        if (
          notice.team &&
          (drawnLate ||
            notice.id.startsWith("sub:") ||
            notice.id.startsWith("ca-kept:") ||
            notice.id.startsWith("ca:") ||
            notice.id.startsWith("clip:") ||
            notice.id.includes(":answered:") ||
            notice.id.includes(":moved:") ||
            notice.id.includes(":cancelled:") ||
            notice.id.includes(":nudge:") ||
            notice.id.includes(":gameday:"))
        ) {
          if (!notice.module.enabled({ storage: this.ctx.storage })) continue;
          const ready = notice.module.noticeReady?.(
            { storage: this.ctx.storage },
            notice.id,
          );
          if (ready === "drop") {
            drop();
            continue;
          }
          if (ready === "wait") continue;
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
        const queued = notice.message;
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
        const sent = await deliver("POST", `/channels/${channelId}/messages`, {
          ...JSON.parse(notice.message),
          nonce,
          enforce_nonce: true,
        });
        dropSentNotice(this.ctx.storage, notice.id, queued);
        askSent(this.ctx.storage, notice.id);
        if (sent?.id && channelId)
          notice.module.noticeSent?.(
            { storage: this.ctx.storage },
            notice.id,
            notice.user_id,
            { channelId, messageId: sent.id },
          );
        // After, so that what was sent is still known when it is recorded.
        done();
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
          !/:gdedit:|^undone:|^final:edit:|^answers:/.test(notice.id)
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
  /** Marking a pair done, or taking that back, is a sharpener's alone. */
  private confirms(actor: Actor, config: SessionConfig): void {
    if (!isOperator(actor, this.settings(), this.sharpeningOn()))
      throw drawn("Only sharpeners can confirm a pair.", "pair_refused", {}, [
        "slots",
        `sharpen:view:${config.id}`,
      ]);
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
    this.ctx.storage.transactionSync(() => this.profiles.seen(actor));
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
    // "Something else" on the profile stands for the control each entry names.
    if (interaction.data?.custom_id === "profile:else") {
      const [chosen = ""] = interaction.data.values ?? [];
      const reservation = /^profile:reservation:(.+)$/.exec(chosen)?.[1];
      interaction.data.custom_id = reservation ? "profile:reservation" : chosen;
      interaction.data.values = reservation ? [reservation] : [];
    }
    const custom = interaction.data?.custom_id ?? "";
    // A session post opened from another channel is checked against the member's view of its channel.
    const target = SESSION_ACTION.exec(custom);
    let viewable: Set<string> | undefined;
    if (
      (interaction.type === 3 &&
        [
          "sharpen:upcoming",
          "sharpen:choose-session",
          "hollows:request",
        ].includes(custom)) ||
      (target &&
        this.config(target[2] ?? "")?.channelId !== interaction.channel_id)
    )
      viewable = await this.visibleChannels(interaction, actor);
    // "Is this you?" waits on the film's record, and saves an answer, before the synchronous route.
    const tapped = tapsPress(custom, interaction.data?.values);
    // A second delivery of a press that is still to be answered saves nothing again.
    const taps =
      tapped &&
      !this.ctx.storage.sql
        .exec("SELECT 1 FROM replies WHERE id = ?", interaction.id)
        .toArray().length
        ? await this.discordReads(actor, tapped)
        : undefined;
    // Sync Now from a button needs the day's league counts, read before the synchronous route.
    this.syncStatus = await this.syncStatusFor(custom);
    if (custom.startsWith("tm:join:"))
      await joins.endDeletedJoins(
        this.leagueCore(),
        Math.floor(Date.now() / 1000),
      );
    let response: object;
    try {
      response = this.ctx.storage.transactionSync(() => {
        this.profiles.press(actor);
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
            this.route(interaction, actor, viewable, taps),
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
    this.ctx.storage.transactionSync(() => this.profiles.seen(actor));
    const form = heldForm(interaction);
    if (form)
      return (
        reopen(this.ctx.storage.sql, actor.id, form, Date.now()) ??
        reply(says("form_gone", {}))
      );
    // What lists or books a session is checked against the channels this member can see.
    const viewable =
      /:(sessions|slot|slot-submit|reserve|reserve-submit|reserve-confirm|revise-hollow|request)$/.test(
        String(interaction.data?.custom_id),
      )
        ? await this.visibleChannelsIn(guildId, actor)
        : undefined;
    // The person's own yes takes the hour first; the ask is read again when it is written.
    const askId = /^tm:dm:\d+:([0-9a-f-]{36}):sub-accept$/.exec(
      String(interaction.data?.custom_id),
    )?.[1];
    if (
      askId &&
      (await claimYes(this.ctx.storage, this.ledgers, {
        askId,
        discordId: actor.id,
        press: interaction.id,
        now: Math.floor(Date.now() / 1000),
      }))
    )
      refusedPresses.add(interaction);
    let response: object;
    try {
      response = this.ctx.storage.transactionSync(() => {
        this.profiles.press(actor);
        const again = prior();
        if (again) return again.in_place ? { type: 6 } : deferredPrivate;
        const off = refusingModule(
          modulesOf(this.ctx.storage),
          interactionAction(interaction),
        );
        if (off) return reply(says("module_off", { what: MODULE_OFF[off] }));
        const owner = this.moduleFor(interaction);
        // Sharpening's own controls answer here: no module owns them.
        const answer = withWebOrigin(
          origin,
          guildId,
          () =>
            dmReserve(this.playerHost(viewable), interaction, actor, guildId) ??
            owner?.route(
              {
                storage: this.ctx.storage,
                env: this.env,
                respond: (message) =>
                  privateMessage(message, interaction, (shown) =>
                    this.respond(interaction, shown),
                  ),
                defer: (job) => this.respond(interaction, job as Message),
              },
              interaction,
              actor,
              computeAccess(actor, this.settings(), this.sharpeningOn()),
            ),
        );
        if (!answer) return reply(TEAMS_UNAVAILABLE);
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
    if (askId) pressOver(this.ctx.storage, askId, actor.id);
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
        this.profiles.press(actor);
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

  /** `viewable`: the channels this member can see, when the press lists or opens sessions. */
  private playerHost(viewable?: ReadonlySet<string>): PlayerHost {
    return {
      storage: this.ctx.storage,
      profiles: this.profiles,
      viewable,
      stock: () => this.stock(),
      settings: () => this.settings(),
      config: (id) => this.config(id),
      bookings: (id) => this.bookings(id),
      record: (...a) => this.record(...a),
      dirty: (id) => this.dirty(id),
      respond: (i, m) => this.respond(i, m),
      queue: (i, m) => this.queue(i, m),
      escape: (v) => this.escape(v),
      sharpeningOn: () => this.sharpeningOn(),
      serverIdOrNull: () => this.serverIdOrNull(),
      operator: (actor) => this.operator(actor),
      requestRows: (userId) => this.requestRows(userId),
      requestHollow: (...a) => this.requestHollow(...a),
      withdrawRequest: (...a) => this.withdrawRequest(...a),
      registrationTeams: (actor) => this.registrationTeams(actor),
      release: (config, booking) => this.release(config, booking),
      postUrl: (config) => this.postUrl(config),
    };
  }
  private route(
    i: Interaction,
    actor: Actor,
    viewable?: ReadonlySet<string>,
    honeTaps?: TapsRead,
  ): object {
    const owner = this.moduleFor(i);
    if (owner)
      return owner.route(
        {
          storage: this.ctx.storage,
          syncStatus: this.syncStatus,
          honeTaps,
          env: this.env,
          respond: (message) =>
            privateMessage(message, i, (shown) => this.respond(i, shown)),
          defer: (job) => this.respond(i, job as Message),
          profileCard: () => this.ownProfile(i, actor),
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
      const settings = this.settings();
      const date = value("date")?.value ?? "";
      const time = value("time")?.value ?? "";
      const description = value("description")?.value ?? "";
      // A form opened before slots were typed still sends a choice.
      const slots = value("slots")?.value ?? value("slots")?.values?.[0] ?? "";
      const days = Number(value("post_days_before")?.values?.[0]);
      const start = readStart(date, time, settings.timeZone);
      if (canSchedule(actor, settings, this.sharpeningOn())) {
        if (!start) {
          const reopen = hold(this.ctx.storage.sql, actor.id, i, Date.now());
          if (reopen)
            return privateMessage(
              refuse(
                "no_session",
                {
                  date,
                  time,
                  what: description,
                  slots,
                  posted: postWhen(days).replace(/^[AN]/, (c) =>
                    c.toLowerCase(),
                  ),
                },
                { reopen },
              ),
            );
        }
        const count = Number(slots);
        if (!Number.isInteger(count) || count < 1 || count > settings.maxSlots)
          throw new InputError(
            `Choose between 1 and ${settings.maxSlots} slots.`,
            "slots",
          );
      }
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
              { name: "date", type: 3, value: start?.date ?? date },
              { name: "time", type: 3, value: start?.time ?? time },
              { name: "description", type: 3, value: description },
              { name: "slots", type: 4, value: Number(slots) },
              { name: "post_days_before", type: 4, value: days },
            ],
          },
        },
        actor,
        viewable,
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
          sentence({
            say: "Confirmation cancelled",
            note: this.escape(config.description) || undefined,
            more: rowsOfFour([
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
            ]),
          }),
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
      const config = this.config(undo[1] ?? "");
      if (
        !config ||
        config.guildId !== i.guild_id ||
        config.channelId !== i.channel_id
      )
        throw new InputError("This session is no longer available.");
      this.confirms(actor, config);
      const player = undo[2] ?? "";
      const was = this.pair(config.id, player);
      const told = this.undoSettled(
        config.id,
        player,
        Number(undo[3]),
        actor.id,
      );
      return this.respond(
        i,
        undone(
          config.id,
          was.player_name || was.user_name || "Player",
          ringCycles(was.actual_cycles_per_blade ?? 0, was.actual_pairs ?? 0),
          was.actual_hollow_id ?? "",
          told,
        ),
      );
    }
    const played = playerRoute(this.playerHost(viewable), i, actor);
    if (played) return played;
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
      const before = this.profiles.read(actor.id);
      const wanted = modalValue(i, "number")?.value?.trim() ?? "";
      const kept = before.person.stored_number ?? before.person.number;
      const hollow = modalValue(i, "preferred_hollow")?.values?.[0];
      const memberships = this.registrationTeams(actor);
      // The league decides: what was typed or listed is not the number saved.
      const league =
        memberships.length > 0 && memberships.every((t) => t.numeral);
      const holder =
        !league && wanted && wanted !== kept
          ? this.teammateNumbers(actor, override ? "" : teamId).get(
              numberKey(wanted),
            )
          : undefined;
      this.profiles.register(
        actor.id,
        {
          name: modalValue(i, "name")?.value ?? "",
          number: holder === undefined ? wanted : kept,
          team,
          preferredHollow: hollow && hollow !== "none" ? hollow : null,
        },
        memberships,
        { unnumbered: holder !== undefined },
      );
      if (holder !== undefined)
        return this.respond(
          i,
          this.takenNumber(i, actor, wanted, holder, kept, registration[1]),
        );
      const saved = this.profiles.read(actor.id);
      return this.respond(
        i,
        this.ownProfile(
          i,
          actor,
          registration[1] ?? "",
          this.savedNumber(
            memberships,
            wanted,
            saved.person.stored_number ?? saved.person.number,
            Boolean(kept) &&
              (saved.person.stored_number ?? saved.person.number) !== kept,
          ),
        ),
      );
    }
    const picked =
      /^profile:number(?::(request|reserve:[a-zA-Z0-9-]{1,40}))?$/.exec(custom);
    if (i.type === 3 && picked) {
      const { person, team_name } = this.profiles.read(actor.id);
      const wanted = i.data?.values?.[0] ?? "";
      const memberships = this.registrationTeams(actor);
      const league =
        memberships.length > 0 && memberships.every((t) => t.numeral);
      const holder = league
        ? undefined
        : this.teammateNumbers(actor).get(numberKey(wanted));
      if (holder !== undefined)
        return this.respond(
          i,
          this.takenNumber(
            i,
            actor,
            wanted,
            holder,
            person.stored_number ?? person.number,
            picked[1],
          ),
        );
      this.profiles.register(
        actor.id,
        { name: person.name, number: wanted, team: team_name },
        memberships,
      );
      const { person: now } = this.profiles.read(actor.id);
      const saved = now.stored_number ?? now.number;
      return this.respond(
        i,
        this.ownProfile(
          i,
          actor,
          picked[1] ?? "",
          this.savedNumber(memberships, wanted, saved, true),
        ),
      );
    }
    if (i.type === 3 && custom === "profile:edit") {
      const taken = this.teammateNumbers(actor);
      return registrationModal(
        this.profiles.read(actor.id),
        "",
        this.profiles.teams(),
        this.registrationTeams(actor),
        taken.size ? freeNumbers(taken) : [],
      );
    }
    if (
      (i.type === 2 && name === "profile") ||
      (i.type === 3 && custom === "profile:view")
    )
      return privateMessage(this.ownProfile(i, actor), i, (shown) =>
        this.respond(i, shown),
      );
    const history = /^profile:history:(\d{1,3})$/.exec(custom);
    if (i.type === 3 && history) {
      const message = historyMessage(
        this.profiles.read(actor.id),
        Number(history[1]),
        this.settings().timeZone,
        { team: teamOn({ storage: this.ctx.storage }) },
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
        viewable,
      );
    const stats = /^sharpen:stats:(overview|hollows|people|member)$/.exec(
      custom,
    );
    if (i.type === 3 && stats) {
      this.operator(actor);
      return this.respond(
        i,
        statistics(
          this.statistics(),
          (stats[1] === "member" ? "people" : stats[1]) as
            | "overview"
            | "hollows"
            | "people",
          stats[1] === "member" ? i.data?.values?.[0] : undefined,
        ),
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
      // A form opened before the field was written into sends a choice.
      const passes = modalValue(i, "cycles");
      const cycles = Number(passes?.value ?? passes?.values?.[0]);
      this.logUsage(i.id, hollow, uses, actor.id, cycles);
      const ring = this.stock().find((h) => h.id === hollow) as HollowStock;
      return this.queue(
        i,
        logged(this.ringOf(ring), uses, ringCycles(cycles, uses), i.id),
      );
    }
    const unlog = /^hollows:unlog:([\w-]{1,40})$/.exec(custom);
    if (i.type === 3 && unlog) {
      this.operator(actor);
      const usage = this.ctx.storage.sql
        .exec<{ hollow_id: string }>(
          "SELECT hollow_id FROM usage_log WHERE id = ?",
          unlog[1],
        )
        .toArray()[0];
      // A second press finds the pairs gone and takes nothing more.
      if (!usage) return this.respond(i, this.ringList());
      this.reverseUsage(unlog[1] as string);
      const ring = this.stock().find((h) => h.id === usage.hollow_id);
      return this.queue(i, this.ringDetails(ring as HollowStock));
    }
    const asked =
      /^hollows:(done|dismiss):(\d{17,20}):([a-z0-9_-]+):(\d{1,16})$/.exec(
        custom,
      );
    if ((i.type === 3 || i.type === 5) && asked) {
      this.operator(actor);
      const [, act, player = "", hollow = "", at] = asked;
      // Dismiss asks why first; a request that is gone needs no reason.
      const waiting = this.requestRows(player).find(
        (r) => r.hollow_id === hollow && r.created_at === Number(at),
      );
      if (i.type === 3 && act === "dismiss" && waiting)
        return dismissForm(custom, hollow, waiting.name);
      // Someone else may have answered it, or the player asked again: the list as it stands says so.
      this.ctx.storage.transactionSync(() =>
        this.answerRequest(
          player,
          hollow,
          act === "done" ? "resolved" : "dismissed",
          Number(at),
          false,
          { by: actor.id, reason: dismissReason(i) },
        ),
      );
      return this.queue(i, requestsMessage(this.requestRows()));
    }
    // An older list paged inside one hollow; its page number still holds.
    const paged =
      /^hollows:review(?:-page)?(?::[a-z0-9_-]+)??(?::(\d{1,3}))?$/.exec(
        custom,
      );
    if (i.type === 3 && paged) {
      this.operator(actor);
      return this.respond(
        i,
        requestsMessage(this.requestRows(), Number(paged[1] ?? 0)),
      );
    }
    if (i.type === 3 && custom === "hollows:rings:all") {
      this.operator(actor);
      return this.respond(i, this.ringList());
    }
    const ringAction =
      /^hollows:(ring|ring-back|more|usage|replace|replace-confirm|remaining|remaining-submit|toggle)(?::([a-z0-9_-]+))?(?::(\d+))?(?::e(\d+))?$/.exec(
        custom,
      );
    if (ringAction && (i.type === 3 || i.type === 5)) {
      this.operator(actor);
      const action =
        ringAction[1] === "more" ? (i.data?.values?.[0] ?? "") : ringAction[1];
      const stock = this.stock();
      const ring = stock.find(
        (h) => h.id === (ringAction[2] ?? i.data?.values?.[0]),
      );
      if (!ring) throw new InputError("Choose a valid ring.");
      if (i.type === 3 && (action === "ring" || action === "ring-back"))
        return this.respond(i, this.ringDetails(ring));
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
        return logForm(stock, this.settings().cyclesPerBlade, ring.id, epoch);
      if (i.type === 3 && action === "remaining")
        return lifeForm(this.ringOf(ring));
      if (i.type === 3 && action === "replace")
        return privateMessage(replaceQuestion(this.ringOf(ring)), i);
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
      } else if (i.type === 3 && (action === "toggle" || action === "off")) {
        // An older message's button names no state, and flips it.
        const wanted =
          action === "off" ? false : ringAction[3] ? true : !ring.enabled;
        this.setInventory(
          stock
            .filter((h) => (h.id === ring.id ? wanted : h.enabled))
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
        this.ringDetails(updated.find((h) => h.id === ring.id) ?? ring),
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
      const zone = this.settings().timeZone;
      const where =
        config.channelId === i.channel_id
          ? "here"
          : `in <#${config.channelId}>`;
      return this.queue(
        i,
        only(
          sentence({
            say: `Sharpening is set for ${dayAndTime(config.startsAt, Date.now() / 1000, zone, "context")}`,
            note: `${counted(config.capacity, "slot")}. Posted ${where}${config.publishAt > Date.now() / 1000 ? ` on ${monthDay(config.publishAt, Date.now() / 1000, zone)}` : ""}`,
            // The list and Cancel answer only where the session is posted.
            buttons:
              config.channelId === i.channel_id
                ? isOperator(actor, this.settings(), this.sharpeningOn())
                  ? [
                      press("slots", `sharpen:manage:${config.id}`, {
                        label: "Open the list",
                      }),
                      press("callsession", `sharpen:close:${config.id}`, {
                        look: "plain",
                      }),
                    ]
                  : [
                      press("callsession", `sharpen:close:${config.id}`, {
                        look: "plain",
                      }),
                    ]
                : [
                    press(
                      "channel",
                      `https://discord.com/channels/${config.guildId}/${config.channelId}`,
                    ),
                  ],
          }),
        ),
      );
    }
    if (i.type === 2 && name === "hollows") {
      const sub = i.data?.options?.[0];
      this.operator(actor);
      if (sub?.name === "manage") {
        const stock = this.stock();
        const ring = stock.find((h) => h.enabled) ?? stock[0];
        if (!ring) throw new InputError("No rings configured.");
        return privateMessage(this.ringDetails(ring));
      }
      if (sub?.name === "configure")
        return hollowModal(
          equipmentTarget("hollows:configure-submit", this.equipmentEpoch()),
          "Available hollows",
          this.stock(),
        );
      if (sub?.name === "requests")
        return privateMessage(requestsMessage(this.requestRows()));
    }
    const catalogue =
      /^hollows:catalog:(common|radius|fire|radius-more|radius-last)$/.exec(
        custom,
      );
    if (i.type === 3 && (catalogue || custom === "hollows:browse")) {
      const message = catalogueMessage(
        this.stock(),
        (catalogue?.[1] ?? "common") as
          | "common"
          | "radius"
          | "fire"
          | "radius-more"
          | "radius-last",
        this.profiles.read(actor.id).current_hollow,
      );
      return privateMessage(message, i);
    }
    const turn =
      /^sharpen:(done|ringon|skip|unskip|unadd|unring|bench-pair|bench-more):([a-zA-Z0-9-]{1,40})(?::([a-z0-9_-]{1,40}))?(?::([a-z0-9_-]{1,40}))?$/.exec(
        custom,
      );
    if (i.type === 3 && turn) {
      const [, act, sessionId = "", target = "", drawnFor] = turn;
      const config = this.config(sessionId);
      if (
        !config ||
        config.guildId !== i.guild_id ||
        config.channelId !== i.channel_id
      )
        throw new InputError("This session is no longer available.");
      if (act === "done") this.confirms(actor, config);
      else this.operator(actor);
      return this.turn(i, actor, config, act ?? "", target, drawnFor);
    }
    const match =
      /^sharpen:(manage|complete|finish|close|confirm-close|walkin|drop|confirm-drop):([a-zA-Z0-9-]{1,40})(?::(\d{17,20}|\d{1,2}))?(?::e(\d{1,9}))?(?::(w|\d{1,2}))?$/.exec(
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
      config.channelId !== i.channel_id
    )
      throw new InputError("This session is no longer available.");
    if (action === "complete" || action === "finish")
      this.confirms(actor, config);
    this.manager(actor, config);
    // The list is all sharpener's buttons, so its creator alone does not get it.
    if (action === "manage") this.operator(actor);
    if (i.type === 3 && action === "manage")
      return privateMessage(this.sharpenerList(config));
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
      return walkInForm(config.id, this.stock());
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
      const queue = this.turnOf(config);
      const order = inTurn(queue);
      const at = order.findIndex((pair) => pair.user_id === chosen);
      const added = order[at] as WalkIn;
      const before = order[at - 1];
      const called = (pair: Reservation | WalkIn) =>
        shownName(pair.player_name || pair.user_name || "Player");
      return this.respond(
        i,
        this.sharpenerList(config, {
          done: `${called(added)}, ${hollowSize(added.hollow_id)}, is added${before ? ` after ${called(before)}` : ""}`,
          undo: `sharpen:unadd:${config.id}:${chosen}`,
        }),
      );
    }
    if (
      (i.type === 3 && (action === "drop" || action === "confirm-drop")) ||
      (i.type === 5 && action === "drop")
    ) {
      this.operator(actor);
      const player =
        action === "confirm-drop"
          ? match[3]
          : (i.data?.values?.[0] ?? modalValue(i, "player")?.values?.[0]);
      const pair = [
        ...this.bookings(config.id),
        ...this.walkIns(config.id),
      ].find((r) => r.user_id === player && !r.completed_at);
      if (!pair) throw new InputError("This pair is no longer on the list.");
      const reserved = "slot" in pair;
      // The place the question names; the player may have booked, left or moved since it was asked.
      const place = reserved ? String(pair.slot) : "w";
      if (action === "confirm-drop" && match[5] === place) {
        if (reserved) this.cancelFor(config, pair.user_id, pair.slot, actor.id);
        else this.removeWalkIn(config, pair.user_id);
        return this.respond(i, this.sharpenerList(config));
      }
      return this.respond(
        i,
        askDrop(this.turnOf(config), pair, place, action === "confirm-drop"),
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
      const passed = modalValue(i, "cycles");
      const cycles = Number(passed?.values?.[0] ?? passed?.value);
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
          changedHollow(
            booking.player_name || booking.user_name || "Player",
            from ?? undefined,
            actual,
            passes,
            i.id,
            !("slot" in booking),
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
    if (i.type === 3 && action === "close") {
      if (!config.cancelled) this.assertCancellable(config);
      return privateMessage(askCancelSession(this.turnOf(config)));
    }
    if (i.type === 3 && action === "confirm-close") {
      const before = this.turnOf(config);
      this.close(config, actor.id);
      return this.queue(i, sessionCancelled(before));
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
  /** A person's name to read, never a mention. */
  private plainName(id: string): string | undefined {
    return (
      this.namesCalled([id]).get(id) ||
      this.ctx.storage.sql
        .exec<{ name: string }>("SELECT name FROM members WHERE id = ?", id)
        .toArray()[0]?.name ||
      undefined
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
  private cancelFor(
    config: SessionConfig,
    userId: string,
    slot: unknown,
    by: string,
  ) {
    this.openSession(config);
    const booking = this.reservationOf(config, userId, slot);
    this.release(config, booking);
    this.tellCancelled(config, booking, by);
  }
  private tellCancelled(
    config: SessionConfig,
    booking: Reservation,
    by: string,
  ) {
    const at = reservationArrival(config.startsAt, booking, config.slotMinutes);
    this.notify(
      `cancelled:${config.id}:${booking.user_id}:${Date.now()}`,
      booking.user_id,
      cancelledNotice(
        config,
        this.sessionPlace(config),
        this.serverBrand()?.name,
        {
          at,
          hollow: booking.hollow_id ?? "radius-1_2",
          by: this.plainName(by),
        },
        this.sessionUrl(config),
        config.guildId,
      ),
      "dm.cancelled",
      // While the session runs its end stands for it, so the news does not wait for the morning.
      {
        startsAt:
          Date.now() / 1000 >= config.startsAt ? workEndsAt(config) : at,
      },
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
  /** The hollow on each player's blades now, in one read. */
  private currentHollows(userIds: string[]) {
    return Object.fromEntries(
      this.ctx.storage.sql
        .exec<{ discord_id: string; current_hollow: string | null }>(
          "SELECT discord_id, current_hollow FROM profiles WHERE discord_id IN (SELECT value FROM json_each(?))",
          JSON.stringify(userIds),
        )
        .toArray()
        .map((row) => [row.discord_id, row.current_hollow]),
    );
  }
  /** What the sharpener's list of a session is drawn from. */
  private turnOf(config: SessionConfig): Queue {
    const kv = this.ctx.storage.kv;
    const pairs = this.pairs(config.id);
    return {
      config,
      ...pairs,
      from: this.currentHollows(
        [...pairs.bookings, ...pairs.walkIns]
          .filter((pair) => pair.hollow_change)
          .map((pair) => pair.user_id),
      ),
      zone: this.settings().timeZone,
      passes: this.settings().cyclesPerBlade,
      machine: kv.get<string>(`machine:${config.id}`) ?? "radius-1_2",
      first: kv.get<string>(`first:${config.id}`),
      skipped: kv.get<string[]>(`skipped:${config.id}`) ?? [],
    };
  }
  /** Sessions still ahead whose sharpeners have not had their list. */
  private untold(): SessionConfig[] {
    const now = Math.floor(Date.now() / 1000);
    return this.ctx.storage.sql
      .exec<{ config: string }>(
        "SELECT config FROM sessions WHERE json_extract(config,'$.startsAt') > ? ORDER BY json_extract(config,'$.startsAt')",
        now,
      )
      .toArray()
      .map((row): SessionConfig => JSON.parse(row.config))
      .filter(
        (config) =>
          !config.cancelled &&
          this.ctx.storage.kv.get(`bench-told:${config.id}`) !==
            config.startsAt,
      );
  }
  private waitingPairs(config: SessionConfig): number {
    return inTurn(this.turnOf(config)).length;
  }
  private sharpenerWake(): number[] {
    const now = Date.now();
    return this.untold().flatMap((config) => {
      const due = (config.startsAt - BENCH_SECONDS) * 1000;
      if (due > now) return [due];
      return this.waitingPairs(config) ? [now] : [];
    });
  }
  /** The holders of the sharpener role whose reminders still include the list. */
  private sharpeners(): string[] {
    const role = this.settings().operatorRoleId;
    if (!role) return [];
    return this.ctx.storage.sql
      .exec<{ discord_id: string; reminders: string | null }>(
        "SELECT DISTINCT pr.discord_id, pr.reminders FROM profiles pr JOIN members m ON m.id = pr.discord_id, json_each(pr.roles) held WHERE held.value = ? AND m.left_at IS NULL",
        role,
      )
      .toArray()
      .filter((row) => levelSends(row.reminders, "bench"))
      .map((row) => row.discord_id);
  }
  private benchMessage(config: SessionConfig): Message {
    const post = this.ctx.storage.sql
      .exec<{ message_id: string | null }>(
        "SELECT message_id FROM posts WHERE id = ?",
        config.id,
      )
      .toArray()[0];
    return beforeSession(this.turnOf(config), {
      club: this.serverBrand()?.name,
      url: `https://discord.com/channels/${config.guildId}/${config.channelId}${post?.message_id ? `/${post.message_id}` : ""}`,
    });
  }
  /** One list to each sharpener, once a session and time, an hour before it, if somebody has a slot. */
  private tellSharpeners(): void {
    const now = Math.floor(Date.now() / 1000);
    for (const config of this.untold()) {
      if (config.startsAt - BENCH_SECONDS > now || !this.waitingPairs(config))
        continue;
      this.ctx.storage.kv.put(`bench-told:${config.id}`, config.startsAt);
      const message = this.benchMessage(config);
      for (const userId of this.sharpeners())
        this.notify(
          `bench:${config.id}:${config.startsAt}:${userId}`,
          userId,
          message,
          "dm.bench",
          {
            startsAt: config.startsAt,
          },
        );
    }
  }
  private sharpenerReady(noticeId: string): "send" | "drop" {
    const [, sessionId = "", drawnFor = "", userId = ""] = noticeId.split(":");
    const config = this.config(sessionId);
    const now = Math.floor(Date.now() / 1000);
    if (!config || config.cancelled || config.startsAt <= now) return "drop";
    // Moved away before it went: it goes an hour before the new time.
    if (config.startsAt - BENCH_SECONDS > now) {
      this.ctx.storage.kv.delete(`bench-told:${sessionId}`);
      return "drop";
    }
    // A move within the hour: the new time has its own notice.
    if (
      Number(drawnFor) !== config.startsAt ||
      !this.sharpeners().includes(userId) ||
      !this.waitingPairs(config)
    )
      return "drop";
    this.ctx.storage.sql.exec(
      "UPDATE notices SET message = ? WHERE id = ?",
      JSON.stringify(this.benchMessage(config)),
      noticeId,
    );
    return "send";
  }
  private sharpenerList(
    config: SessionConfig,
    said: {
      done?: string;
      undo?: string;
      stale?: string;
      allSettled?: boolean;
    } = {},
  ): Message {
    const queue = this.turnOf(config);
    if (config.cancelled) return sessionCancelled(queue);
    const next = inTurn(queue)[0];
    let low: string | undefined;
    if (next && next.hollow_id !== queue.machine) {
      const ring = this.stock().find((h) => h.id === next.hollow_id);
      const left = ring ? ring.cycle_capacity - ring.cycles_used : 0;
      if (
        ring &&
        ringStatus(left, ring.cycle_capacity, this.settings().lowRingPercent)
      )
        low =
          left > 0
            ? `Low: ${pairs(Math.floor(left / (queue.passes * 2)))} left`
            : "Empty";
    }
    return sharpenerBench(queue, { ...said, low });
  }
  /** One press on the sharpener's list. */
  private turn(
    i: Interaction,
    actor: Actor,
    config: SessionConfig,
    act: string,
    target: string,
    /** The hollow `done` was drawn with; a button from before this has none. */
    drawnFor?: string,
  ) {
    const kv = this.ctx.storage.kv;
    const id = config.id;
    const chosen = i.data?.values?.[0] ?? "";
    const next = inTurn(this.turnOf(config))[0];
    const show = (message = this.sharpenerList(config)) =>
      this.respond(i, message);
    if (act === "ringon") {
      if (!HOLLOW_CATALOG.some((h) => h.id === target)) return show();
      const before = this.turnOf(config).machine;
      kv.put(`machine:${id}`, target);
      return show(
        this.sharpenerList(config, {
          done: `${hollowSize(target)} is on the machine`,
          undo: `sharpen:unring:${id}:${before}`,
        }),
      );
    }
    this.openSession(config);
    if (act === "done") {
      const pair = this.pair(id, target);
      // A second press of the same button finds the pair done and counts nothing.
      if (pair.completed_at) return show();
      if (drawnFor && drawnFor !== pair.hollow_id)
        return show(this.sharpenerList(config, { stale: hollowChanged(pair) }));
      return show(
        this.finishPair(config, pair.user_id, actor.id, {
          hollow: pair.hollow_id ?? "",
          cycles: passesFor(pair, this.settings().cyclesPerBlade),
          pairs: 1,
          confirmed: true,
        }),
      );
    }
    if (act === "skip") {
      const waiting = this.pair(id, target);
      if (waiting.completed_at)
        return show(
          this.sharpenerList(config, { stale: alreadySaid(waiting) }),
        );
      const skipped = this.turnOf(config).skipped.filter((p) => p !== target);
      kv.put(`skipped:${id}`, [...skipped, target]);
      kv.delete(`first:${id}`);
      const player = this.pair(id, target);
      return show(
        this.sharpenerList(config, {
          done: `${name(player.player_name || player.user_name || "Player")} comes again at the end`,
          undo: `sharpen:unskip:${id}:${target}`,
        }),
      );
    }
    if (act === "unskip") {
      kv.put(
        `skipped:${id}`,
        this.turnOf(config).skipped.filter((p) => p !== target),
      );
      return show();
    }
    if (act === "unring") {
      kv.put(`machine:${id}`, target);
      return show();
    }
    if (act === "unadd") {
      this.removeWalkIn(config, target);
      return show();
    }
    if (act === "bench-pair") {
      kv.put(`first:${id}`, this.pair(id, chosen).user_id);
      return show();
    }
    if (chosen === "rings") return show(this.ringList());
    if (chosen === "requests") return show(requestsMessage(this.requestRows()));
    if (chosen === "cancel") return show(askCancelSession(this.turnOf(config)));
    if (chosen === "settled")
      return show(this.sharpenerList(config, { allSettled: true }));
    // The option names its pair: whoever is next by now is left alone.
    const [option, player = ""] = chosen.split(":");
    if (option === "no") return show(this.notSharpened(config, actor, player));
    if (!next) return show();
    // A form bears the name of what opened it.
    if (chosen === "other")
      return this.completionForm(
        config,
        next,
        "Another hollow or other passes",
      );
    if (chosen === "drop") {
      const queue = this.turnOf(config);
      if (inTurn(queue).length > 1) return dropForm(queue);
      return show(
        askDrop(queue, next, "slot" in next ? String(next.slot) : "w", false),
      );
    }
    return show();
  }
  private notSharpened(
    config: SessionConfig,
    actor: Actor,
    playerId: string,
  ): Message {
    const { bookings, walkIns } = this.pairs(config.id);
    const pair = [...bookings, ...walkIns].find((p) => p.user_id === playerId);
    if (!pair || pair.completed_at)
      return this.sharpenerList(config, { stale: alreadySaid(pair) });
    return this.finishPair(config, pair.user_id, actor.id, {
      hollow: pair.hollow_id ?? "",
      cycles: passesFor(pair, this.settings().cyclesPerBlade),
      pairs: 0,
      confirmed: true,
    });
  }
  private completionForm(
    config: SessionConfig,
    pair: Reservation | WalkIn,
    title?: string,
  ) {
    const epoch = this.ctx.storage.kv.get<number>("equipment-epoch") ?? 0;
    return confirmForm(
      this.turnOf(config),
      pair,
      `sharpen:finish:${config.id}:${pair.user_id}:e${epoch}`,
      undefined,
      title,
    );
  }
  /** Settles one pair from Discord, reservation or Walk-in, and shows the list with what was done. */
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
    const settled = this.pair(config.id, playerId);
    const skipped = settled.outcome === "not-sharpened";
    const actual = settled.actual_hollow_id ?? settled.hollow_id ?? "";
    const kv = this.ctx.storage.kv;
    if (!skipped) kv.put(`machine:${config.id}`, actual);
    kv.delete(`first:${config.id}`);
    const player = name(settled.player_name || settled.user_name || "Player");
    return this.sharpenerList(config, {
      done: skipped
        ? `${player} was not sharpened`
        : `${player}’s ${hollowSize(actual)}, ${settled.actual_cycles_per_blade} passes`,
      ...(settled.completed_at && {
        undo: `sharpen:undo:${config.id}:${settled.user_id}:${settled.completed_at}`,
      }),
    });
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
      settledNotice(
        this.settings().timeZone,
        this.serverBrand()?.name,
        {
          done: !!pairs,
          at: Math.floor(completedAt / 1000),
          hollow,
          passes: cyclesPerBlade,
          by: actorId,
        },
        this.sessionUrl(config),
        {
          guildId: config.guildId,
          next: moduleOn(modulesOf(this.ctx.storage), "team"),
        },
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
  private sessionPlace(config: SessionConfig) {
    const zone = this.settings().timeZone;
    return { zone, ...sessionGame(this.ctx.storage.sql, config, zone) };
  }
  private sessionUrl(config: SessionConfig) {
    return (
      this.postUrl(config) ??
      `https://discord.com/channels/${config.guildId}/${config.channelId}`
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
  private assertCancellable(config: SessionConfig) {
    const pairs = {
      reservations: this.bookings(config.id),
      walkInPairs: this.walkIns(config.id),
    };
    if (!cancellable({ ...config, ...pairs }))
      throw new InputError("This session is complete.");
  }
  private close(config: SessionConfig, by: string): void {
    if (config.cancelled) return;
    this.assertCancellable(config);
    for (const booking of this.bookings(config.id).filter(
      (r) => !r.completed_at,
    )) {
      this.record(
        "cancelled",
        config,
        booking.user_id,
        booking.hollow_id ?? "",
      );
      this.tellCancelled(config, booking, by);
    }
    config.had = this.bookings(config.id).map((booking) => ({
      user_id: booking.user_id,
      player_name: booking.player_name ?? undefined,
      user_name: booking.user_name ?? undefined,
    }));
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
  /** Marks done each request shown that still stands; one made since stays open. */
  private answerAsked(asked: unknown, hollow: string): number {
    const shown = (Array.isArray(asked) ? asked : []).map((one: unknown) => {
      const { userId, createdAt } = (one ?? {}) as Record<string, unknown>;
      if (!isSnowflake(userId) || !Number.isSafeInteger(createdAt))
        throw new InputError("Request not found.");
      return { userId, createdAt: createdAt as number };
    });
    if (!shown.length || shown.length > 200)
      throw new InputError("Request not found.");
    let answered = 0;
    for (const { userId, createdAt } of shown) {
      // Someone who left the server is answered without a message.
      const left = this.ctx.storage.sql
        .exec(
          "SELECT 1 FROM members WHERE id = ? AND left_at IS NOT NULL",
          userId,
        )
        .toArray().length;
      if (this.answerRequest(userId, hollow, "resolved", createdAt, left > 0))
        answered++;
    }
    if (!answered)
      throw new InputError("The request changed.", "expectedCreatedAt");
    return answered;
  }
  /** Takes one request off the list and tells its player; false when it is no longer there as it was seen. */
  private answerRequest(
    userId: string,
    hollow: string,
    outcome: "resolved" | "dismissed",
    createdAt?: number,
    silent = false,
    /** Said with a dismissal: whose it was, and why in their own words. */
    { by, reason }: { by?: string; reason?: string } = {},
  ): boolean {
    if (reason) {
      if (reason.length > 200)
        throw new InputError("Keep the reason under 200 characters.", "reason");
      checkTeamText(reason, "reason");
    }
    const request = this.ctx.storage.sql
      .exec<{ created_at: number }>(
        "DELETE FROM requests WHERE user_id = ? AND hollow_id = ? AND (? IS NULL OR created_at = ?) RETURNING created_at",
        userId,
        hollow,
        createdAt ?? null,
        createdAt ?? null,
      )
      .toArray()[0];
    if (!request) return false;
    if (silent) return true;
    const session = this.nextOpenSession(Math.floor(Date.now() / 1000));
    const club = this.serverBrand()?.name;
    // Done and on a ring is the news itself. It has the id `fulfilRequests` gives it, so a player hears it once.
    const here =
      outcome === "resolved" &&
      this.stock().some((ring) => ring.id === hollow && bookable(ring));
    this.notify(
      `request${here ? "" : `-${outcome}`}:${hollow}:${userId}:${request.created_at}`,
      userId,
      here
        ? hollowHere(
            hollow,
            this.settings().timeZone,
            club,
            this.serverId(),
            session && { at: session.startsAt, id: session.id },
          )
        : requestAnswered(hollow, outcome, club, this.serverId(), session, {
            by: by && this.plainName(by),
            reason,
          }),
      "dm.hollow",
      { startsAt: null },
    );
    return true;
  }
  private requestRows(userId?: string): RequestRow[] {
    const rows = this.ctx.storage.sql
      .exec<RequestRow>(
        "SELECT requests.*, COALESCE(members.name, requests.user_id) AS name FROM requests LEFT JOIN members ON members.id = requests.user_id WHERE (? IS NULL OR requests.user_id = ?) ORDER BY created_at DESC LIMIT 200",
        userId ?? null,
        userId ?? null,
      )
      .toArray();
    const called = this.namesCalled(rows.map((row) => row.user_id));
    return rows.map((row) => ({
      ...row,
      name: called.get(row.user_id) ?? row.name,
    }));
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
          .exec<{ person_id: string; roles: string }>(
            "SELECT p.id AS person_id, f.roles FROM profiles f JOIN people p ON p.id = f.person_id WHERE f.discord_id = ?",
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
        return [userId, { letter }];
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
    return { eligible, scope, gameScope, ranks };
  }
  /** The caller's progress on just the tours they can still open. */
  async tours(
    actor: Actor,
    list: readonly TourDescriptor[] = KNOWN_TOURS,
    context: { surface?: string; team?: string; game?: string } = {},
  ) {
    const { eligible, scope, gameScope, ranks } = this.tourAccess(
      actor,
      list,
      context,
    );
    return {
      news: readTourProgress(this.ctx.storage.sql, actor.id, NEWS_RECORDS),
      // What the reader may use in this app, for the rows of What's new.
      ranks: [...ranks],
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
          // What's new put away: the caller's own row, in any app.
          if (newsApp(payload.tour))
            return writeTourProgress(
              this.ctx.storage.sql,
              actor.id,
              payload,
              Date.now(),
              NEWS_RECORDS,
            );
          const tour = tourById(payload.tour);
          if (!tour) throw new InputError("That tour isn’t available.");
          const access = this.tourAccess(actor, [tour], payload);
          const { eligible } = access;
          const scope = tour.gameTeam ? access.gameScope : access.scope;
          if (!eligible.length && tour.surface === "gameday")
            throw new InputError(`${CA_ONLY}.`);
          if (scope !== payload.scope || !eligible.length)
            throw new InputError("That tour isn’t available.");
          this.profiles.press(actor);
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
  private statistics(): Statistics {
    const { sql } = this.ctx.storage;
    const first = sql
      .exec<{ at: number | null }>(
        "SELECT MIN(created_at) AS at FROM usage_log",
      )
      .one().at;
    const used = sql
      .exec<{ id: string; pairs: number; cycles: number }>(
        "SELECT hollow_id AS id, SUM(uses) AS pairs, SUM(cycles) AS cycles FROM usage_log GROUP BY hollow_id ORDER BY pairs DESC",
      )
      .toArray();
    const counted = sql
      .exec<{
        changes: number;
        skaters: number;
        skipped: number;
        reserved: number;
        cancelled: number;
      }>(
        `SELECT
          (SELECT COUNT(*) FROM (SELECT hollow_id, LAG(hollow_id) OVER (PARTITION BY user_id ORDER BY id) AS last FROM events WHERE kind = 'completed') WHERE last IS NOT NULL AND last IS NOT hollow_id) AS changes,
          (SELECT COUNT(DISTINCT user_id) FROM events WHERE kind = 'completed') AS skaters,
          (SELECT COUNT(*) FROM events WHERE kind = 'not-sharpened') AS skipped,
          (SELECT COUNT(*) FROM events WHERE kind = 'reserved') AS reserved,
          (SELECT COUNT(*) FROM events WHERE kind = 'cancelled') AS cancelled`,
      )
      .one();
    return {
      ...counted,
      ...(first && {
        since: monthOf(
          gameDateTime(first / 1000, this.settings().timeZone),
          true,
        ),
      }),
      pairs: used.reduce((sum, ring) => sum + ring.pairs, 0),
      cycles: used.reduce((sum, ring) => sum + ring.cycles, 0),
      hollows: used.filter((ring) => ring.pairs),
      lowRings: this.lowRingCount(this.settings()),
      members: this.called(
        sql
          .exec<Statistics["members"][number]>(
            "SELECT m.id, m.name, SUM(e.kind = 'completed') AS pairs, SUM(e.kind = 'reserved') AS reserved, SUM(e.kind = 'cancelled') AS cancelled FROM members m JOIN events e ON e.user_id = m.id GROUP BY m.id ORDER BY pairs DESC, reserved DESC",
          )
          .toArray(),
      ),
    };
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
  // This server's channels and roles, for a page to show. A page opens with several reads that
  // each want them, and Discord counts them with the role reads every write is checked by.
  private readonly lists: {
    [List in keyof GuildLists]?: { at: number; found: GuildLists[List] };
  } = {};
  private readonly listReads: {
    [List in keyof GuildLists]?: Promise<GuildLists[List] | null>;
  } = {};
  /** When Discord may be asked for a list again. A long wait it names is tried again after a minute. */
  private readonly listWaits: { [List in keyof GuildLists]?: number } = {};
  /**
   * A list is null when Discord will not give it just now and nothing recent is known. `fresh` is
   * for a person who asks for the lists again: an earlier answer is not passed off as a new one.
   * A choice is checked again when it is saved.
   */
  async guildLists(guildId: string, fresh = false): Promise<KnownLists> {
    const [channels, roles] = await Promise.all([
      this.guildList(guildId, "channels", fresh),
      this.guildList(guildId, "roles", fresh),
    ]);
    return { channels, roles };
  }
  private async guildList<List extends keyof GuildLists>(
    guildId: string,
    list: List,
    fresh: boolean,
  ): Promise<GuildLists[List] | null> {
    const { lists, listReads, listWaits } = this;
    const known = (within: number) => {
      const kept = lists[list];
      return kept && Date.now() - kept.at < within ? kept.found : undefined;
    };
    const shared = known(LISTS_SHARED_MS);
    if (shared) return shared;
    if (Date.now() >= (listWaits[list] ?? 0)) {
      listReads[list] ??= this.readList(guildId, list).finally(() => {
        delete listReads[list];
      }) as (typeof listReads)[List];
      const found = await listReads[list];
      if (found) return found;
    }
    return (fresh ? undefined : known(LISTS_KEPT_MS)) ?? null;
  }
  /** Asks Discord, keeps what it says, and never throws: null is a refusal. */
  private async readList<List extends keyof GuildLists>(
    guildId: string,
    list: List,
  ): Promise<GuildLists[List] | null> {
    const { lists, listWaits } = this;
    try {
      const found = await readGuildList(this.env, guildId, list);
      if (list === "channels")
        noteForums(this.ctx.storage, found as GuildLists["channels"]);
      lists[list] = { at: Date.now(), found } as (typeof lists)[List];
      return found;
    } catch (error) {
      const status = error instanceof DiscordError ? error.status : 0;
      console.warn(
        JSON.stringify({ event: "guild_list_refused", list, status }),
      );
      if (error instanceof DiscordError && status === 429)
        listWaits[list] =
          Date.now() + Math.min(error.retryAfterMs, LISTS_KEPT_MS);
      // The bot was removed, or may not look: what it saw before is not an answer.
      else if (status >= 400 && status < 500) delete lists[list];
      return null;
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
  /** The next post as Discord will get it, for the page that sets it. Sends and stores nothing. */
  async postExample(actor: Actor, typed: ExampleTyped, guildId?: string) {
    const allowed = () => {
      const access = computeAccess(actor, this.settings(), this.sharpeningOn());
      // Session posts is the one of these settings pages a sharpener opens.
      if (!access.manager && !(typed.kind === "session" && access.sharpener))
        throw new InputError("Staff access required.");
    };
    allowed();
    const enabled = this.enabledModules();
    const answer = await postExample(
      {
        core: this.slotCore(),
        guildId,
        zone: this.settings().timeZone,
        running: {
          team:
            enabled.has("team") && !teamBroken({ storage: this.ctx.storage }),
          sharpening: this.sharpeningOn(),
          ice: enabled.has("stick-puck"),
        },
        bookings: (id) => this.bookings(id),
        stock: () => this.stock(),
        painter: () => this.ctx.exports.Pictures as unknown as Painter,
      },
      typed,
    );
    // Drawing a picture can yield to a role change.
    allowed();
    return answer;
  }
  /**
   * What the Settings page reads (settings design 4.2): a manager, an administrator or a sharpener
   * may ask, with no module work and no equipment sync, so it loads with every module off.
   */
  async settingsRead(actor: Actor, guildId?: string) {
    const settings = this.settings();
    const access = computeAccess(actor, settings, this.sharpeningOn());
    if (!access.manager && !access.sharpener)
      throw new InputError("Staff access required.");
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
  /** `POST` I'm going and I went from the web: one member marks one session; duplicate delivery of a request id replays the stored answer. */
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
      went?: boolean;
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
      ...(payload.going === true && payload.went === true ? ["went"] : []),
    ].join("|");
    try {
      const stored = this.saveAs(
        actor,
        `ice-pick:${actor.id}:${payload.requestId}`,
        () => {
          this.writeRefusal("ice-pick");
          if (!this.enabledModules().has("stick-puck"))
            throw new InputError(STICK_PUCK_UNAVAILABLE);
          this.profiles.press(actor);
          return {
            sent,
            ...pickIce(
              this.leagueCore(),
              actor.id,
              {
                ...payload,
                going: payload.going === true,
                went: payload.went === true,
              },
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
      const stored = this.saveAs(
        actor,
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
      const result = this.saveAs(
        actor,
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
  async setupRead(actor: Actor) {
    // Like the settings read, a paused server is still read.
    this.requireManager(actor);
    const places = this.setupPlaces();
    return {
      ...this.setupState(),
      places,
      rights: rightsOn(
        this.slotCore(),
        places.map((place) => place.teamId),
      ),
    };
  }
  private setupPlaces(): SetupPlace[] {
    const storage = this.ctx.storage;
    if (teamBroken({ storage })) return [];
    const core = this.leagueCore();
    const time = quietTimes(core);
    if (!time) return [];
    const now = Math.floor(Date.now() / 1000);
    const games = candidates(core, now).sort(
      (a, b) => a.starts_at - b.starts_at,
    );
    const local = (at: number) =>
      Temporal.Instant.fromEpochMilliseconds(at * 1000).toZonedDateTimeISO(
        time.timeZone,
      );
    return storage.sql
      .exec<{ id: string; name: string }>(
        "SELECT id, name FROM teams WHERE archived_at IS NULL ORDER BY name",
      )
      .toArray()
      .map((team) => {
        const game = games.find((next) => next.team_id === team.id);
        const opens = game && cardOpensAt(storage.sql, game, time);
        return {
          teamId: team.id,
          name: team.name,
          channelId: teamPostChannel(core, team.id)?.channelId ?? null,
          roleIds: storage.sql
            .exec<{ role_id: string }>(
              "SELECT role_id FROM team_roles WHERE team_id = ?",
              team.id,
            )
            .toArray()
            .map((row) => row.role_id),
          rings: !!gameSettings(storage.sql, team.id).ping_role,
          first:
            game && opens && opens > now
              ? {
                  days: local(opens)
                    .toPlainDate()
                    .until(local(game.starts_at).toPlainDate()).days,
                  at: clock(opens, time.timeZone),
                }
              : null,
        };
      });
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
    const result = this.saveAs(
      actor,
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
    const lacking: Record<string, string[]> = {};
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
          ? await slotHealth(slotCore, slot.id, undefined, reads, (names) => {
              lacking[slot.id] = names;
            })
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
    return this.saveAs(actor, key, () => {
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
        lacking,
      });
      return { saved: true as const, failed };
    });
  }
  /**
   * Finish setup: allowed once no initialise step is waiting or failed and every step offered
   * is done or skipped. It ends the offer for the server and for each module that is on.
   */
  private finishSetupRun(actor: Actor, requestId: string) {
    return this.saveAs(actor, `setup-finish:${actor.id}:${requestId}`, () => {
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
    });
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
        keepColleagues(
          this.ctx.storage.sql,
          "*",
          result.messages,
          base?.messages,
        );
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
        this.enabledModules().has("team") &&
          !teamBroken({ storage: this.ctx.storage }),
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
          walkInPairs: this.walkIns(config.id).map((pair) => ({
            completed_at: pair.completed_at,
          })),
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
    const sharpened = listed.flatMap((session) =>
      session.unreservedWork.map((row) => row.user_id),
    );
    const worn = this.numbersWorn(sharpened);
    const called = this.namesCalled(sharpened);
    const sessions = listed.map((session) => ({
      ...session,
      unreservedWork: session.unreservedWork.map((row) => ({
        ...row,
        name: called.get(row.user_id) ?? row.name,
        number: worn.get(row.user_id) ?? "",
      })),
      reservations: session.reservations.map((r) => ({
        ...r,
        name: r.player_name ?? r.user_name ?? r.user_id,
        letter: plates.get(r.user_id)?.letter,
      })),
    }));
    const { people, total: eventTotal } = this.totals();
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
      requests: this.numbered(requests).map(({ player_number, ...r }) => ({
        ...r,
        ...(player_number && { number: player_number }),
        ...plates.get(r.user_id),
      })),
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

  /**
   * What was reserved, cancelled and sharpened, by hollow and by person, over
   * all time or from `from` up to `to`. A sharpening counts when its work was
   * done, also after it was corrected.
   */
  private totals(range = { from: 0, to: Number.MAX_SAFE_INTEGER }) {
    const counted = `WITH timed AS (
      SELECT e.kind, e.user_id, e.hollow_id,
        CASE WHEN e.kind='completed'
          THEN COALESCE(w.first_completed_at, w.completed_at, r.first_completed_at, r.completed_at, e.created_at)
          ELSE e.created_at END AS at
      FROM events e
      LEFT JOIN walkins w ON w.session_id=e.session_id AND w.user_id=e.user_id
      LEFT JOIN reservations r ON r.session_id=e.session_id AND r.user_id=e.user_id
    ), counted AS (SELECT * FROM timed WHERE at >= ?1 AND at < ?2)`;
    const eventCounts = this.ctx.storage.sql
      .exec<{ kind: string; hollow_id: string | null; n: number }>(
        `${counted} SELECT kind, hollow_id, COUNT(*) AS n FROM counted GROUP BY kind, hollow_id`,
        range.from,
        range.to,
      )
      .toArray();
    const total = (kind: string, hollow?: string) =>
      eventCounts
        .filter(
          (e) =>
            e.kind === kind && (hollow === undefined || e.hollow_id === hollow),
        )
        .reduce((sum, e) => sum + e.n, 0);
    const people = this.called(
      this.ctx.storage.sql
        .exec<{
          id: string;
          name: string;
          reservations: number;
          cancellations: number;
          completed: number;
        }>(
          `${counted} SELECT members.id, members.name, SUM(CASE WHEN counted.kind = 'reserved' THEN 1 ELSE 0 END) AS reservations, SUM(CASE WHEN counted.kind = 'cancelled' THEN 1 ELSE 0 END) AS cancellations, SUM(CASE WHEN counted.kind = 'completed' THEN 1 ELSE 0 END) AS completed FROM members JOIN counted ON counted.user_id = members.id GROUP BY members.id ORDER BY completed DESC, reservations DESC`,
          range.from,
          range.to,
        )
        .toArray(),
    );
    return { total, people };
  }

  /** The report of the month or the season that holds `at`, in the server's zone. */
  async sharpeningReport(actor: Actor, period: ReportPeriod, at = Date.now()) {
    this.operator(actor);
    const { total, people } = this.totals(
      periodRange(period, at, this.settings().timeZone),
    );
    return {
      hollows: HOLLOW_CATALOG.map(({ id }) => ({
        id,
        reserved: total("reserved", id),
        completed: total("completed", id),
      })),
      people,
      completed: total("completed"),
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
    const result = this.saveAs(actor, payload.requestId, () => {
      this.writeRefusal(payload.action);
      recordVerified(this.ctx.storage, verified);
      return this.withEquipmentReply(String(payload.requestId), () =>
        this.applyMutation(actor, guildId, payload),
      );
    });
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
          this.close(JSON.parse(row.config) as SessionConfig, actor.id);
      } else this.close(config, actor.id);
    } else if (payload.action === "panel") {
      const channelId = String(
        payload.channelId ||
          channelOf(resolveChannel(this.slotCore(), "sharpening.panel")),
      );
      if (!isSnowflake(channelId))
        throw new InputError("Choose a Discord channel.");
      this.queuePanel(channelId);
    } else if (payload.action === "request-resolve") {
      const hollow = String(payload.hollow);
      if (!HOLLOW_CATALOG.some((entry) => entry.id === hollow))
        throw new InputError("Request not found.");
      // One press answers exactly the requests that were on the screen.
      if (payload.asked !== undefined)
        return {
          saved: true,
          applied: this.answerAsked(payload.asked, hollow),
        };
      if (!isSnowflake(payload.userId))
        throw new InputError("Request not found.");
      const expected = payload.expectedCreatedAt;
      if (expected !== undefined && !Number.isSafeInteger(expected))
        throw new InputError("The request changed.", "expectedCreatedAt");
      if (payload.reason !== undefined && typeof payload.reason !== "string")
        throw new InputError("Write the reason in words.", "reason");
      const outcome =
        payload.outcome === "dismissed" ? "dismissed" : "resolved";
      if (
        !this.answerRequest(
          payload.userId,
          hollow,
          outcome,
          expected as number | undefined,
          false,
          {
            by: actor.id,
            reason:
              outcome === "dismissed"
                ? payload.reason?.trim() || undefined
                : undefined,
          },
        )
      )
        throw expected === undefined
          ? new InputError("Request not found.")
          : new InputError("The request changed.", "expectedCreatedAt");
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
    for (const sub of await settleClaims(this.ctx.storage, this.ledgers))
      tellClash(this.leagueCore(), sub.askId, sub.discordId);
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
    if (!teamBroken({ storage: this.ctx.storage })) {
      forgetOldTrips(this.ctx.storage.sql, Math.floor(Date.now() / 1000));
      forgetOldQuestions(this.ctx.storage.sql, Math.floor(Date.now() / 1000));
      forgetOldHandovers(this.ctx.storage.sql, Math.floor(Date.now() / 1000));
    }
    forgetOldMarks(this.ctx.storage.kv, Date.now());
    if (!teamBroken({ storage: this.ctx.storage }))
      forgetOldMessages(this.ctx.storage.sql, Date.now());
    if (await this.deleteDeparted()) return;
    // A removal goes on whether the server is paused, left or without its team part.
    const serverId = this.serverIdOrNull();
    if (serverId) {
      let more = false;
      if (!this.review) {
        outdateBodies(this.ctx.storage.sql, Math.floor(Date.now() / 1000));
        more = await dropStale(this.ctx.storage, this.env.HONE_FILM, serverId);
      }
      // Its proof would fail and wait an hour while files are still to go.
      if (!more)
        await continueRemovals({
          storage: this.ctx.storage,
          env: this.env,
          serverId,
        });
    }
    // Removals reach the learning store also from a paused server; nothing is sent from one.
    if (
      serverId &&
      !this.review &&
      !teamBroken({ storage: this.ctx.storage })
    ) {
      const off = halted(this.ctx.storage.kv) || !!this.teamOff();
      await ratingsDay(this.ctx.storage, this.env, serverId, {
        halted: off,
      });
    }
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
    // Last, so that a silent store holds back no post or reminder.
    if (
      serverId &&
      !this.review &&
      !halted(this.ctx.storage.kv) &&
      !this.teamOff() &&
      !teamBroken({ storage: this.ctx.storage }) &&
      (await savedSheetsDay(this.leagueCore()))
    )
      await this.schedule();
    // After everything: the model can take minutes, and the server may have been paused meanwhile.
    if (
      serverId &&
      !this.review &&
      !halted(this.ctx.storage.kv) &&
      !this.teamOff() &&
      !teamBroken({ storage: this.ctx.storage }) &&
      (await feedbackNight(
        this.ctx.storage,
        this.env.AI as unknown as Parameters<typeof feedbackNight>[1],
        Math.floor(Date.now() / 1000),
        async (within) => {
          await this.schedule();
          // `schedule` puts what is overdue 100 ms ahead.
          return (
            ((await this.ctx.storage.getAlarm()) ?? Infinity) <=
            Date.now() + Math.max(within, 100)
          );
        },
      ))
    )
      await this.schedule();
  }
  /** What goes to the learning store by itself. */
  private ratingsDue(now: number, halted: boolean): number[] {
    const core = { storage: this.ctx.storage };
    if (this.review || !this.serverIdOrNull() || teamBroken(core)) return [];
    return [
      ...ratingsWake(this.ctx.storage, this.env, now, halted),
      ...(halted ? [] : savedSheetsWake(this.ctx.storage, this.env, now)),
      ...(halted || !this.env.AI ? [] : feedbackWake(this.ctx.storage, now)),
    ];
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
    this.ctx.storage.sql.exec(
      "DELETE FROM pending_notes WHERE expires_at<=?",
      Math.floor(Date.now() / 1000),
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
    const due = this.ctx.storage.sql
      .exec<PendingReply>(
        "SELECT * FROM replies WHERE token IS NOT NULL AND next_attempt <= ? LIMIT 20",
        Date.now(),
      )
      .toArray();
    // Searches waiting together run together, so all of them take no longer than one.
    const searches = new Map(
      (this.discordHold() > Date.now() ? [] : due).flatMap((reply) => {
        const asked = JSON.parse(reply.response).ruleSearch;
        const core: Core = { storage: this.ctx.storage, env: this.env };
        if (!asked) return [];
        // Kept with its reply as it arrives: one that Discord holds back is not asked again.
        const answer = ruleSearchAnswer(core, asked).then((message) => {
          this.ctx.storage.sql.exec(
            "UPDATE replies SET response=? WHERE id=?",
            JSON.stringify(message),
            reply.id,
          );
          return message;
        });
        return [[reply.id, answer] as const];
      }),
    );
    // Searches are taken last, so that no other reply waits for one. A failed one is heard then.
    void Promise.allSettled(searches.values());
    due.sort((a, b) => Number(searches.has(a.id)) - Number(searches.has(b.id)));
    for (const reply of due) {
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
        if (message.ruleSearch) message = await searches.get(reply.id);
        const drawn = await postPicture(
          core,
          REPLIES,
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
          ]).catch(async (error) => {
            if (!(await refusesFile(core, REPLIES, error))) throw error;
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
    // One a hold left unsent is still stored before the alarm ends.
    await Promise.allSettled(searches.values());
    // Before the posts are chosen, so a ticket whose night has come goes out as the second one.
    if (enabled.has("team"))
      await runModuleStep(this.ctx.storage, "team", "nightfall", async () =>
        this.ctx.storage.transactionSync(() =>
          nightfall(this.leagueCore(), Math.floor(Date.now() / 1000)),
        ),
      );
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
    if (enabled.has("team")) {
      await runModuleStep(this.ctx.storage, "team", "sweeps", async () =>
        runTeamSweeps(this.leagueCore(), Math.floor(Date.now() / 1000)),
      );
      await joins.readUnsentAnswers(this.leagueCore());
    }
    await this.deliverNotices();
    // Module ticks come after every sharpening step; a throwing one is isolated and backed off.
    for (const module of this.modules)
      if (module.id !== "sharpening" && enabled.has(module.id))
        await runModuleStep(this.ctx.storage, module.id, "tick", () =>
          module.tick(this.leagueCore()),
        );
    // A step of its own: its backoff must not hold back any team work.
    if (enabled.has("team") && !this.review)
      await runModuleStep(this.ctx.storage, "film", "order", () =>
        runAutoFilm(this.leagueCore(), Math.floor(Date.now() / 1000)),
      );
    // After own film, which goes first.
    if (enabled.has("team") && !this.review)
      await runModuleStep(this.ctx.storage, "film", "scout", () =>
        runAutoScout(this.leagueCore(), Math.floor(Date.now() / 1000)),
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
    given?: MessageRows,
  ): Message {
    const own = error instanceof DrawnRefusal ? error : undefined;
    const rows =
      given ??
      own?.rows ??
      this.errorControlsFor(interaction.data?.custom_id, actor);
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
        own?.note,
      );
    if (skipped) return refuse("skipped_hour", skipped, { reopen });
    if (error instanceof UnreadDay)
      return refuse("unread", error.facts, { reopen });
    const typed = wrong?.value;
    if (typed && error.discord === UNREAD)
      return refuse(
        "unread",
        error.field === "time"
          ? { typed, kind: "time", like: TIME_LIKE }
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
  private ownProfile(
    i: Interaction,
    actor: Actor,
    continuation = "",
    done?: string,
  ) {
    return profileMessage(
      this.profiles.read(actor.id),
      continuation,
      i.guild_id,
      isOperator(actor, this.settings(), this.sharpeningOn()),
      this.profileSection(actor),
      done,
    );
  }

  /** What to say of the number after a save: only the one that was really saved. */
  private savedNumber(
    memberships: readonly { name: string; numeral: string }[],
    wanted: string,
    saved: string,
    news: boolean,
  ) {
    const numerals = memberships.map((team) => team.numeral);
    // Teams that disagree are all said: no one number is the answer.
    if (
      !saved ||
      (numerals.length > 0 &&
        numerals.every(Boolean) &&
        !numerals.every((n) => sameNumber(n, numerals[0] ?? "")))
    )
      return `The league has you at ${memberships
        .map((t) => `${escapeMarkdown(t.name)} ${t.numeral}`)
        .join(", ")}`;
    if (wanted && !sameNumber(wanted, saved))
      return `The league’s number stands: ${saved}`;
    return news ? `Number ${saved} is yours` : undefined;
  }

  /** The numbers the others on the person's teams wear, or on the team just chosen. */
  private teammateNumbers(actor: Actor, chosen?: string) {
    const { person } = this.profiles.read(actor.id);
    const teams = this.registrationTeams(actor).map((team) => team.id);
    const own = chosen ?? person.team_id;
    return this.profiles.numbersTaken(
      person.id,
      teams.length ? teams : own ? [own] : [],
      (teamId) =>
        this.teamOff() ? [] : teamMemberIds(this.ctx.storage.sql, teamId),
    );
  }

  private takenNumber(
    i: Interaction,
    actor: Actor,
    wanted: string,
    holder: string,
    kept: string,
    continuation = "",
  ) {
    return takenNumberMessage(
      wanted,
      // A name is for teammates: who holds it is said to nobody off the team.
      this.registrationTeams(actor).length ? holder : "",
      kept,
      freeNumbers(this.teammateNumbers(actor)),
      i.guild_id ?? "",
      !this.teamOff(),
      continuation,
    );
  }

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
          card: sections.find((section) => section.card)?.card,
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
    // A forum holds no message to look for.
    if (
      !sentTo ||
      sentTo === post.channel_id ||
      post.message_id ||
      isForum(this.ctx.storage, sentTo)
    )
      return true;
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
  /** The posts on their way to Discord: a second pass that meets one leaves it alone. */
  private readonly publishing = new Set<string>();
  /** Sends or edits a post as its row is now, one pass at a time. */
  private async publish(
    queued: Post,
    drawings: { left: number },
  ): Promise<void> {
    if (this.publishing.has(queued.id)) return;
    const [post] = this.ctx.storage.sql
      .exec<Post>("SELECT * FROM posts WHERE id = ?", queued.id)
      .toArray();
    if (!post?.active) return;
    this.publishing.add(post.id);
    try {
      await this.publishRow(post, drawings);
    } finally {
      this.publishing.delete(post.id);
    }
  }
  private async publishRow(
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
    if (forumMove({ storage: this.ctx.storage, env: this.env }, post)) return;
    if (this.kind(post).waits?.({ storage: this.ctx.storage }, post)) {
      this.ctx.storage.sql.exec(
        "UPDATE posts SET next_attempt = ? WHERE id = ?",
        Date.now() + 60_000,
        post.id,
      );
      return;
    }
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
    let drawn: Drawn[] = [];
    if (
      message.pictures &&
      (post.repost === 1 ||
        post.revision !== post.published_revision ||
        post.published_phase !== currentPhase)
    ) {
      const made = await postPictures(
        core,
        post.channel_id,
        message.pictures,
        drawings,
        this.ctx.exports.Pictures as unknown as Painter,
        !/^(final|sheet)/.test(post.published_phase),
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
    // A forum takes no message: a new one opens a post, whose first message it is.
    const forum =
      !post.message_id &&
      !post.original &&
      isForum(this.ctx.storage, post.channel_id)
        ? post.channel_id
        : null;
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
        const send = (files: Drawn["file"][], upload = true) => {
          const method = post.message_id || original ? "PATCH" : "POST";
          const words = {
            ...outgoing(
              message,
              files.map(({ name }) => name),
            ),
            // An edit in words drops the files the message had.
            ...(!files.length &&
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
          if (forum)
            return this.forumPost(
              post,
              kind,
              tried,
              payload,
              files[0],
            ) as Promise<Sent>;
          const request = () =>
            files.length && upload
              ? discordUpload<Sent>(method, path, payload, files, token, onRate)
              : discordRequest<Sent>(
                  method,
                  path,
                  payload,
                  token,
                  undefined,
                  onRate,
                );
          return isForumPost(post)
            ? reopened(this.env.DISCORD_BOT_TOKEN, post.channel_id, request)
            : request();
        };
        const pictures = picturesKey(drawn);
        let sentHash: string | null = sha256Hex(
          new TextEncoder().encode(
            JSON.stringify([
              outgoing(
                message,
                drawn.map(({ file }) => file.name),
              ),
              pictures,
            ]),
          ),
        );
        if (
          post.message_id &&
          !reposting &&
          post.sent_hash === sentHash &&
          post.pin !== 1
        ) {
          // The message says it already.
          await this.retitleGame(post, kind);
          this.ctx.storage.sql.exec(
            "UPDATE posts SET published_revision = ?, published_phase = ?, attempts = 0, next_attempt = CASE WHEN revision = ? THEN 0 ELSE next_attempt END, last_error = NULL WHERE id = ? AND channel_id = ?",
            post.revision,
            currentPhase,
            post.revision,
            post.id,
            post.channel_id,
          );
          return;
        }
        // Several pictures that the message has already stay with an edit that names them. A single one goes with every edit.
        let kept =
          drawn.length > 1 &&
          !!post.message_id &&
          post.picture_key === pictures;
        // Discord may take an edit and its answer be lost: until it answers, what the message says and shows is unknown.
        if (post.message_id)
          this.ctx.storage.sql.exec(
            "UPDATE posts SET sent_hash = NULL, picture_key = CASE WHEN ? THEN 'sending' ELSE picture_key END WHERE id = ?",
            drawn.length && !kept ? 1 : 0,
            post.id,
          );
        const files = drawn.map(({ file }) => file);
        let result: Awaited<ReturnType<typeof send>>;
        try {
          try {
            result = await send(files, !kept);
          } catch (error) {
            // A message that no longer has its files gets them again.
            if (
              !kept ||
              !(error instanceof DiscordError) ||
              error.status !== 400 ||
              (isForumPost(post) && closedPost(error))
            )
              throw error;
            kept = false;
            result = await send(files);
          }
        } catch (error) {
          // The words alone go once, and their answer is the card's. A closed forum post is no fault of the file.
          if (
            !drawn.length ||
            (isForumPost(post) && closedPost(error)) ||
            !(await refusesFile(core, post.channel_id, error))
          )
            throw error;
          drawn = [];
          // The next edit tries the pictures again.
          sentHash = null;
          result = await send([]);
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
          "UPDATE posts SET message_id = ?, original = NULL, published_revision = ?, published_phase = ?, picture_key = ?, attachment_id = ?, sent_hash = CASE WHEN revision = ? THEN ? END, edited_at = ?, attempts = 0, next_attempt = CASE WHEN revision = ? THEN 0 ELSE next_attempt END, last_error = NULL, send_channel = NULL WHERE id = ? AND channel_id = ?",
          messageId,
          post.revision,
          currentPhase,
          picturesKey(drawn),
          kept ? post.attachment_id : (result?.attachments?.[0]?.id ?? null),
          post.revision,
          sentHash,
          Date.now(),
          post.revision,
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
            forum ? messageId : post.channel_id,
            post.id,
          );
          this.ctx.storage.sql.exec(
            "UPDATE posts SET send_channel = NULL WHERE id = ?",
            post.id,
          );
          return;
        }
        if (forum) {
          // From here the row's channel is the post itself, so every later write finds it.
          this.ctx.storage.sql.exec(
            "UPDATE posts SET channel_id = ?, pin = 0 WHERE id = ?",
            messageId,
            post.id,
          );
          keepPost(
            this.ctx.storage,
            messageId,
            forum,
            forumFace({ storage: this.ctx.storage }, kind, post),
          );
          recordVerified(this.ctx.storage, [messageId]);
        } else await this.retitleGame(post, kind);
      }
      if (post.pin === 1 && messageId && !forum) {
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
          if (isSilent(ring))
            await this.hushPin(post.id, post.channel_id, messageId);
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
        error instanceof DiscordError &&
        error.code === MESSAGE_EDITED_TOO_OFTEN &&
        !error.global
      ) {
        // The limit is this one message's: the channel goes on, and only its newest state is drawn when the wait ends.
        this.ctx.storage.sql.exec(
          "UPDATE posts SET next_attempt = ? WHERE id = ?",
          Date.now() + this.retry(error, 0),
          post.id,
        );
        return;
      }
      if (
        error instanceof DiscordError &&
        post.message_id &&
        (error.code === MESSAGE_GONE ||
          (isForumPost(post) && closedPost(error))) &&
        kind.deletedTwice
      ) {
        const core = { storage: this.ctx.storage, env: this.env };
        // A forum post that is locked, archived or gone is followed by a new one where the game is posted.
        const home = isForumPost(post)
          ? forumHome(core, post)
          : post.channel_id;
        this.ctx.storage.transactionSync(() => {
          const again = !post.lost;
          this.ctx.storage.sql.exec(
            again
              ? "UPDATE posts SET lost = 1, channel_id = ?, message_id = NULL, generation = generation + 1, published_revision = -1, sent_hash = NULL, attempts = 0, next_attempt = 0 WHERE id = ?"
              : "UPDATE posts SET lost = lost + 1, active = 0, last_error = ?, channel_id = ?, message_id = CASE WHEN message_id = channel_id THEN NULL ELSE message_id END WHERE id = ?",
            ...(again ? [home, post.id] : [POST_DELETED, home, post.id]),
          );
          if (!again) kind.deletedTwice?.(core, post);
        });
        this.touchGameOfPost(post);
        return;
      }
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
  /** Takes down the line Discord writes under a new pin, which would mark the channel unread for a message that came without a sound. Only our own line is ever ours to delete. */
  private async hushPin(postId: string, channelId: string, messageId: string) {
    try {
      const latest = await discordRequest<
        {
          id: string;
          type: number;
          author?: { id: string };
          message_reference?: { message_id?: string };
        }[]
      >(
        "GET",
        `/channels/${channelId}/messages?limit=10`,
        undefined,
        this.env.DISCORD_BOT_TOKEN,
      );
      for (const line of Array.isArray(latest) ? latest : [])
        if (
          line.type === PIN_LINE &&
          line.author?.id === this.env.DISCORD_APPLICATION_ID &&
          line.message_reference?.message_id === messageId
        )
          this.ctx.storage.sql.exec(
            "INSERT OR IGNORE INTO post_strays (message_id, channel_id, post_id) VALUES (?, ?, ?)",
            line.id,
            channelId,
            postId,
          );
    } catch (error) {
      // The post stands and is pinned: a line that stays is no fault of it.
      console.error(
        JSON.stringify({
          event: "pin_line_unread",
          status: error instanceof DiscordError ? error.status : 0,
        }),
      );
    }
  }
  /** Opens the forum post a new message starts; one whose answer was lost is found, not opened again. */
  private async forumPost(
    post: Post,
    kind: PostKind,
    tried: boolean,
    message: object & { flags?: number },
    file: Drawn["file"] | undefined,
  ) {
    const face = forumFace({ storage: this.ctx.storage }, kind, post);
    const token = this.env.DISCORD_BOT_TOKEN;
    const row = `${post.id}:${post.generation}`;
    const since = opening(this.ctx.storage, row);
    const found =
      tried && since !== undefined
        ? await findPost(
            token,
            this.serverId(),
            this.env.DISCORD_APPLICATION_ID,
            post.channel_id,
            face.name,
            since,
            (thread) =>
              !!keptPost(this.ctx.storage, thread) ||
              this.ctx.storage.sql
                .exec(
                  "SELECT 1 FROM posts WHERE message_id = ? AND id != ?",
                  thread,
                  post.id,
                )
                .toArray().length > 0,
          )
        : null;
    const made =
      found ??
      (await openPost(
        this.ctx.storage,
        token,
        post.channel_id,
        face,
        message,
        file,
      ));
    opened(this.ctx.storage, row);
    return made;
  }
  /** Brings a forum post's name and tags up to its game, after its ticket is. */
  private async retitleGame(post: Post, kind: PostKind) {
    if (!isForumPost(post) || !kind.face) return;
    const face = kind.face({ storage: this.ctx.storage }, post);
    if (face)
      await retitle(
        this.ctx.storage,
        this.env.DISCORD_BOT_TOKEN,
        post.channel_id,
        face,
      );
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
  private oldTripsDue(now: number): number[] {
    if (teamBroken({ storage: this.ctx.storage })) return [];
    const trips = oldTripsWake(this.ctx.storage.sql);
    return [
      trips === null ? undefined : trips * 1000,
      oldQuestionsWake(this.ctx.storage.sql),
      oldHandoversWake(this.ctx.storage.sql),
    ].flatMap((at) => (at === undefined ? [] : [Math.max(now + 100, at)]));
  }
  private oldMarksDue(now: number): number[] {
    const next = oldMarksWake(this.ctx.storage.kv);
    return next === null ? [] : [Math.max(now + 100, next)];
  }
  private oldMessagesDue(now: number): number[] {
    if (teamBroken({ storage: this.ctx.storage })) return [];
    const next = oldMessagesWake(this.ctx.storage.sql);
    return next === null ? [] : [Math.max(now + 100, next)];
  }
  /** The ledgers of asks across servers; a review server has none. */
  private get ledgers() {
    return this.review ? undefined : this.env;
  }

  private async schedule(): Promise<void> {
    if (this.review) return;
    const cleanup = this.serverIdOrNull()
      ? replayCleanupWake(this.ctx.storage.sql)
      : undefined;
    const stale = this.serverIdOrNull() ? staleWake(this.ctx.storage.sql) : [];
    if (halted(this.ctx.storage.kv)) {
      clearActivities(this.ctx.storage);
      const core = { storage: this.ctx.storage };
      const wake = [...stale, ...rinkWake(core), ...withdrawalWake(core)];
      if (cleanup !== undefined) wake.push(cleanup);
      const removal = removalWake(this.ctx.storage);
      if (removal !== undefined) wake.push(removal);
      wake.push(
        ...this.ratingsDue(Date.now(), true),
        ...this.absenceWake(Date.now()),
        ...this.heldWake(Date.now()),
        ...this.oldTripsDue(Date.now()),
        ...this.oldMarksDue(Date.now()),
        ...this.oldMessagesDue(Date.now()),
        ...claimsWake(this.ctx.storage, this.ledgers, Date.now()),
      );
      if (wake.length)
        return this.ctx.storage.setAlarm(
          Math.max(Date.now() + 100, Math.min(...wake)),
        );
      return this.ctx.storage.deleteAlarm();
    }
    const now = Date.now();
    // Before the study's wake is read: this may queue one.
    if (!teamBroken({ storage: this.ctx.storage }))
      readChanged(this.ctx.storage.sql, Math.floor(now / 1000));
    const times = [
      ...stale.map((at) => Math.max(now + 100, at)),
      ...this.ratingsDue(now, !!this.teamOff()),
      ...this.absenceWake(now),
      ...this.heldWake(now),
      ...this.oldTripsDue(now),
      ...this.oldMarksDue(now),
      ...this.oldMessagesDue(now),
      ...claimsWake(this.ctx.storage, this.ledgers, now),
    ];
    if (cleanup !== undefined) times.push(Math.max(now + 100, cleanup));
    const removal = removalWake(this.ctx.storage);
    if (removal !== undefined) times.push(Math.max(now + 100, removal));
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
    if (enabled.has("team") && !this.review) {
      const held = activeBackoff(this.ctx.storage, "film", "order")?.until ?? 0;
      let film: number[];
      try {
        film = autoFilmWake(
          this.ctx.storage.sql,
          Math.floor(now / 1000),
          this.ctx.storage.kv.get<number>("film-ran"),
          this.ctx.storage.kv.get("film-hold"),
        );
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "module_wake_failed",
            module: "film",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        film = [now + 60_000];
      }
      for (const time of film) times.push(Math.max(now + 100, time, held));
      const scouting =
        activeBackoff(this.ctx.storage, "film", "scout")?.until ?? 0;
      try {
        for (const time of autoScoutWake(
          this.ctx.storage,
          Math.floor(now / 1000),
        ))
          times.push(Math.max(now + 100, time, scouting));
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "module_wake_failed",
            module: "scout",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        times.push(Math.max(now + 60_000, scouting));
      }
    }
    const sends = [...enabled, "core"];
    const notices = this.ctx.storage.sql
      .exec<{ next: number | null }>(
        `SELECT MIN(next_attempt) AS next FROM notices WHERE module IN (${sends.map(() => "?").join(",")}) AND NOT (? AND id LIKE 'offer:%')`,
        ...sends,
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

  /** Discord's signed event says somebody added Sharpen here: one message to them, and nothing else. */
  async sharpenAdded(
    guildId: string,
    userId: string,
    server: string | null,
    origin: string,
  ) {
    const { storage } = this.ctx;
    if (this.review || isReviewGuild(guildId) || this.suspended()) return null;
    storage.kv.put("guild-id", guildId);
    runMutation(storage, "mutations", "installed", () => {
      if (welcomeOffered(storage))
        enqueueNotice(storage, {
          id: `welcome:${guildId}`,
          userId,
          message: welcomeMessage(server, guildId, origin),
          ring: "setup.welcome",
          startsAt: null,
          module: "core",
        });
      return null;
    });
    await this.schedule();
    return null;
  }
}

/** 1 to 99, less the ones worn. */
const freeNumbers = (taken: ReadonlyMap<string, string>) =>
  Array.from({ length: 99 }, (_, at) => String(at + 1)).filter(
    (number) => !taken.has(number),
  );
/** "Dec 31, 2026" and "7:00 PM" as the date and clock time they name; nothing where the date is none. */
function readStart(date: string, time: string, zone: string) {
  const words = date.trim();
  const [, rest = words, year] = /^(.*?),? +(\d{4})$/.exec(words) ?? [];
  const today = Temporal.Now.plainDateISO(zone);
  const day = readDay(rest, today);
  const clock = /^(\d{1,2})(?::(\d{2}))? *(?:([ap])\.?m\.?)?$/i.exec(
    time.trim(),
  );
  if (!day) return undefined;
  const [, typed, minute, half] = clock ?? [];
  let hour = Number(typed);
  const read =
    clock &&
    (half ? hour >= 1 && hour <= 12 : minute !== undefined && hour <= 23) &&
    Number(minute ?? 0) <= 59;
  if (half) hour = (hour % 12) + (half.toLowerCase() === "p" ? 12 : 0);
  try {
    return {
      date: (year
        ? day.with({ year: Number(year) }, { overflow: "reject" })
        : day
      ).toString(),
      // A time that cannot be read goes on as typed, to be refused as a time.
      time: read ? `${String(hour).padStart(2, "0")}:${minute ?? "00"}` : time,
    };
  } catch {
    return undefined;
  }
}
