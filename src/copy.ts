import type { Temporal } from "@js-temporal/polyfill";
/** Shared wording for the web client and the Discord messages. */

import { APP_NAMES } from "./core/app-names.ts";
import {
  clockOfDay,
  dateLabel,
  dayOfDate,
  monthDay,
} from "./core/game-clock.ts";
import type { Timing } from "./team/availability";
import type { Theme } from "./team/coaching/feedback-read";
import type { BookId } from "./team/rules/books/books";

/** The captain app's label on Discord links and in the tour. */
export const GAME_DAY = APP_NAMES.gameday;
/** The named tester group in TestFlight and Google Play. */
export const MOBILE_TEST_GROUP = "KHL LTP";
export const REPORT_LABEL = "Report a person or content";
/** A player's ask for access to a team, as the Captain DM and the Captains alert read. */
export const accessAskTitle = (name: string) =>
  `${name} needs the team’s role in Discord`;
export const ACCESS_ERRORS = {
  setup: "Only managers and server admins can set up this server.",
  settings: "Only sharpeners, managers and server admins can open settings.",
  session: "We couldn’t check your sign-in. Try again in a moment.",
  logout: "We couldn’t sign you out. Try again.",
  servers: "We couldn’t load your Discord servers. Try again in a moment.",
  apps: "We couldn’t load your apps. Try again in a moment.",
  membership: "We couldn’t check your Discord access. Try again in a moment.",
  lists:
    "We couldn’t load this server’s channels and roles. Try again in a moment.",
  denied:
    "You don’t have access to this server. Check your Discord account or ask a server admin.",
  "timed-out": "You’re timed out in this server. Try again when it ends.",
  screening: "Finish joining this server in Discord, then try again.",
  limited: "Please wait a minute before refreshing again.",
  stale: "This page is out of date.",
};
/** The one word for a game on the other team's ice; home goes unsaid. */
export const AWAY = "Away";
export const CHOOSE_GAME = "Choose a game.";
export const ANALYZE = "Analyze";
/** What a team plays for in a season. */
/** The last moment a sub can be asked. */
export const askBy = (until: string) => `Ask by ${until}`;
export const SEASON_GOALS = "Season goals";
export const SEASON_GOAL = "Season goal";
export const SEASON_GOAL_ADD = "Add season goal";
export const SEASON_GOAL_SAVED = "Season goal saved";
export const SEASON_GOAL_REMOVE = "Remove goal";
export const SEASON_GOAL_WHO = "The team sees it";
export const SEASON_GOAL_NAMES = {
  wins: "Wins",
  points: "Points",
  gf: "Goals a game",
  ga: "Goals against a game",
  pp: "Power play goals",
  pk: "Power play goals against",
  pen: "Penalties a game",
  in: "In the evening before",
} as const;
/** Over the ice, by what the season has made of the goals. */
export const SEASON_GOAL_HEADS = {
  going: ["Pucks deep"],
  none: ["No season", "goals"],
  reached: ["Top shelf"],
  out: ["Net’s off"],
  missed: ["Shot wide"],
} as const;
export const PASSES = "passes";
export const PASSES_PER_BLADE = "Passes per blade";
export const HOLLOW_CHANGE_PASSES = 10;

export const HOLLOW_CHANGE_ORDER = "takes longer, sharpened last";
export const HOLLOW_CHANGE_NEEDS = `Hollow change needs ${HOLLOW_CHANGE_PASSES} ${PASSES} per blade.`;

/** A count with its noun, singular for one: "1 pair", "3 pairs". */
export const counted = (count: number, noun: string, many = `${noun}s`) =>
  `${count} ${count === 1 ? noun : many}`;
export const passes = (count: number) => counted(count, "pass", PASSES);
export const confirmPasses = (count: number) => `Confirm ${passes(count)}`;
export const confirmHollow = (size: string) => `Confirm ${size}`;

/** Ring life is counted in cycles: one pass of one blade is one cycle. */
export const CYCLES = "cycles";
export const CYCLES_LEFT = "Cycles left";
export const cycles = (count: number) => counted(count, "cycle", CYCLES);
export const cyclesLeft = (count: number) => `${cycles(count)} left`;
export const RING_EMPTY = "Ring empty";
export const passesPerBlade = (count: number) => `${passes(count)} per blade`;
export const HOLLOW_CHANGE_DETAIL = `${passesPerBlade(HOLLOW_CHANGE_PASSES)}, ${HOLLOW_CHANGE_ORDER}`;

export const pairs = (count: number) => counted(count, "pair");
/** A skater's figures as a screen reader says them: "1 goal", "11 assists", "20 points". */
export const goalsOf = (count: number) => counted(count, "goal");
export const assistsOf = (count: number) => counted(count, "assist");
export const pointsOf = (count: number) => counted(count, "point");

/** A suspension named for a person choosing among them: "3 games from Dec 1". */
export const suspensionFrom = (
  games: number | null,
  date: string,
  today: Temporal.PlainDate,
) =>
  `${games === null ? "Open-ended" : counted(games, "game")} from ${dateLabel(date, today)}`;

/** What a suspension still owes: "2 games left", or "Until the league decides" when its length is open. */
export const gamesLeft = (left: number | null) =>
  left === null ? "Until the league decides" : `${counted(left, "game")} left`;

/** The offer settings, named once for the web form and the validation errors. */
export const OFFER_SETTING_LABELS = {
  offerHoldDays: "No offer for",
  offerExtra: "Offers beyond free slots",
  offerSweepHours: "Send offers",
} as const;

/** A ring this server does not offer. */
export const NOT_ON_OFFER = "Not on offer";

/** One name for each place: the menu, the page's title and its tab say the same. */
export const SEASON = "Season";
export const UPCOMING = "Upcoming";
export const THIS_WEEK = "This week";
export const HOLLOW_REQUESTS = "Hollow requests";
/** What people report to the operator. "Reports" are the sharpening numbers. */
export const COMPLAINTS = "Complaints";
export const DRILLS = "Drills";
/** The way to the whole list, beside the finder called `DRILLS`. */
export const ALL_DRILLS = "All drills";
/** The reader's own purse, beside "Team credits". */
export const YOUR_CREDITS = "Your credits";
/** Inside the training pages. A menu names the two apart. */
export const LOG = "Log";
export const TRAINING_LOG = "Training log";
export const WORKOUT_LOG = "Workout log";
/** The first cell of every choice of a date or game. */
export const ALL_DATES = "All dates";
export const WATCH_REPLAY = "Watch replay";
/** One clip, by where it starts: "Watch 0:14". */
export const watchClip = (time: string) => `Watch ${time}`;
export const START_SESSION = "Start session";
export const TEAM_FINDINGS = "Team findings";
/** The one word that keeps what was typed, in a pane and in the bar of a page. */
export const SAVE = "Save";
export const MANAGERS_ONLY = "Managers only";
/** The one name for sharpening outside a session. */
export const WALK_IN = "Walk-in";
/** Every way to the bench of an open session. */
export const GO_TO_BENCH = "Go to bench";
/** A rostered player taken out of tonight's lineup, on Discord and the web. */
export const SCRATCH = "Scratch";

/** The settings section for the Manager, Captain and Alternate roles. */
export const RANKS = "Ranks";

/** Settings sections (settings design 4.1), each a page on the web and a view of the Discord card. */
export const SESSION_POSTS = "Session posts";
export const SECTION_NAMES = {
  switches: "Modules",
  roles: "Roles",
  channels: "Channels",
  time: "Time zone and quiet hours",
  teams: "League and messages",
  sharpening: "Sharpening",
  offers: "Offers",
  "ice-times": "Ice Times",
} as const;
/** A section's groups: one web panel and one Discord modal each. */
export const SETTING_GROUP_NAMES = {
  ranks: RANKS,
  access: "Sharpening roles",
  channels: "Server channels",
  "team-channels": "Team channels",
  time: "Time",
  teams: "Teams",
  booking: "Bookings",
  announcements: "Posts",
  equipment: "Rings",
  offers: "Offers",
  "ice-times": "Posts",
} as const;
/** The settings menu group of the sections no module owns. */
export const SETTINGS_SERVER = "Server";
/** A stored channel or role Discord no longer has, shown so it can be replaced. */
export const UNKNOWN_CHANNEL = "Unknown channel";
export const UNKNOWN_ROLE = "Unknown role";
/** Settings field labels shared by the web and the Discord modals. */
export const FIELD_LABELS = {
  timeZone: "Time zone",
  quietHours: "Quiet hours",
  quietStart: "Quiet hours from",
  quietEnd: "Quiet hours until",
  slotMinutes: "Slot length",
  maxSlots: "Maximum slots",
  bookingCloseMinutes: "Bookings close",
  cancellationCloseMinutes: "Cancellations close",
  everyoneCanSchedule: "Every member can create sessions",
  announcementDaysBefore: "Post",
  cyclesPerBlade: "Passes",
  lowRingPercent: "Low at or below",
  fetchScope: "League",
  autoRollover: "Start next season automatically",
  messages: "Messages",
  area: "Area",
  follow: "Rinks",
  channelId: "Stick and Puck",
  dropInChannelId: "Drop-in",
  groups: "Also post",
  postDay: "Post day",
  postHour: "Post time",
  maxSkaters: "Skater maximum",
  maxGoalies: "Goalie maximum",
  dutiesOn: "Duties",
  ...OFFER_SETTING_LABELS,
} as const;
/** League fetch scope choices, in words. */
export const FETCH_SCOPE_NAMES = {
  off: "Off",
  schedule: "Schedule only",
  full: "Everything",
} as const;
/** A settings change the person's rank does not cover, by the rank it needs. */
export const EDITOR_REFUSED = {
  admin: "Only an administrator can change this.",
  manager: "Only a manager can change this.",
  sharpener: "Only a sharpener can change this.",
} as const;
/** A section value outside what the field offers. */
export const SETTING_INVALID = "Choose from the list.";
export const SETTINGS_UNKNOWN = "These settings are not recognised.";
/** A save made from values another editor has changed since they were opened. */
export const SETTINGS_STALE =
  "Someone changed these settings. Check the new values, then save again.";
/** What the empty choice of a channel says where an empty channel follows another. */
export const CHANNEL_FOLLOWS: Record<string, string> = {
  announcementChannelId: "Same as announcements",
  gamesChannelId: "Same as announcements",
  panelChannelId: "Same as session posts",
};

/** What holds while a role slot has no role (`RoleSlot.unset`), in words. */
export const ROLE_UNSET = {
  administrators: "Administrators only",
  "server permissions": "Discord permissions",
  "sharpeners and administrators": "Sharpeners and administrators",
  everyone: "Everyone",
  "no early booking": "No early booking",
  "rank overrides": "Set per player",
  "no members": "No members",
} as const;

/** Shown on a post that could not be rendered. */
export const POST_FAILED = "Discord kept failing. Repost to try again.";
/** The error recorded for a post whose message a moderator deleted. */
export const POST_DELETED = "Announcement was deleted.";
export const POST_NOT_SENT = "Couldn’t post. Repost to try again.";
/** The reasons Discord refused a post for good. */
export const POST_DENIED = "Discord denied access to the channel.";
export const POST_NO_CHANNEL = "Discord channel not found.";
export const POST_REJECTED = "Discord rejected the post.";

/** Settings live on the dashboard: the private answer to an old settings control, and its link. */
export const OPEN_SETTINGS = "Open settings";
/** The same for the controls that moved with it: equipment sharing, teams, a team's game settings. */
export const EQUIPMENT_ON_DASHBOARD = "Equipment sharing is on the dashboard";
export const OPEN_EQUIPMENT = "Open equipment";
export const TEAMS_ON_DASHBOARD = "Teams are on the dashboard";
export const OPEN_TEAMS = "Open teams";
export const OPEN_TEAM = "Open team";
export const OPEN_LEAGUE = "Open league";
/** The League page when a source is chosen and no team is linked to it yet. */
export const LEAGUE_NO_TEAM_LINKED = (source: string) =>
  `No team is linked to ${source}`;
export const LINK_A_TEAM = "Link a team";
/** A stale Sync now press for a team whose league is gone. */
export const LEAGUE_NOT_FOLLOWING = "This team is not following a league.";
/** An upload or a choice the team's league does not offer. */
export const LEAGUE_NOT_OFFERED = "This team’s league does not provide that.";

/** The team module's switch and health, in Discord and on Settings. */
export const TEAMS_UNAVAILABLE = "Teams are unavailable";
/** Module names, one per module (`src/core/module-registry.ts`). */
export const MODULE_NAMES = {
  team: "Teams",
  sharpening: "Sharpening",
  "stick-puck": "Ice Times",
} as const;
/** The groups of places in every app, in the menu and in Everything. */
export const PLACE_GROUP_NAMES = {
  games: "Games",
  team: "Team",
  ice: "Ice Times",
  sharpening: MODULE_NAMES.sharpening,
  settings: "Settings",
  platform: "Platform",
} as const;
export const TRAINING = "Training";
/** The pinned Discord message players book from. */
export const BOOKING_PANEL = "Booking panel";
/** Channel slots: the label and what the slot receives (`src/core/module-registry.ts`, settings design 3.2). */
export const SLOT_COPY = {
  "core.announcements": {
    label: "Announcements",
    receives: "Posts without their own channel",
  },
  "sharpening.sessions": { label: "Sessions", receives: SESSION_POSTS },
  "sharpening.panel": {
    label: BOOKING_PANEL,
    receives: "Pinned, to book a sharpening",
  },
  "team.channel": { label: "Team channel", receives: "Game cards and results" },
  "team.games": {
    label: "Game posts",
    receives: "Cards for teams without a channel",
  },
  "team.captains": {
    label: "Captains",
    receives: "Captain alerts, a private thread per team",
  },
  "team.leagueAlerts": {
    label: "League alerts",
    receives: "Season and schedule problems",
  },
  "stick-puck.schedule": {
    label: "Stick and Puck",
    receives: "The weekly Stick and Puck post",
  },
  "stick-puck.dropIn": {
    label: "Drop-in",
    receives: "The weekly Drop-in post",
  },
} as const;
/** Role slots: the label, what the role grants (settings design 3.2, second table)
 * and what is lost without it. */
export const ROLE_SLOT_COPY = {
  "core.administrators": {
    label: "Administrators",
    grants: "Everything, including roles",
    // Discord's own administrators still can, so nothing is lost without the role.
    lost: undefined,
  },
  "core.managers": {
    label: "Managers",
    grants: "Settings and teams",
    lost: "Nobody but administrators can change settings",
  },
  "sharpening.sharpeners": {
    label: "Sharpeners",
    grants: "Run sessions",
    lost: "Nobody can run sessions",
  },
  "sharpening.organizers": {
    label: "Organizers",
    grants: "Schedule sessions",
    lost: "Nobody can schedule sessions",
  },
  "sharpening.reserve": {
    label: "Can reserve",
    grants: "Book a slot",
    lost: undefined,
  },
  "sharpening.priority": {
    label: "Priority",
    grants: "Book early",
    lost: "Nobody can book early",
  },
  "team.captains": {
    label: "Captains",
    grants: "Captain on their teams",
    lost: "Nobody is a Captain",
  },
  "team.alternates": {
    label: "Alternates",
    grants: "Alternate on their teams",
    lost: "Nobody is an Alternate",
  },
  "team.role": {
    label: "Team role",
    grants: "Team membership and card ping",
    lost: "Nobody gets team membership or card pings",
  },
} as const;
/** A slot's value that is not a channel id. */
export const SLOT_CHANNEL_INVALID = "Choose a channel.";
/** A slot's channel that is in another server, is not a text channel, or cannot be found. */
export const SLOT_CHANNEL_REFUSED = "Choose a text channel in this server.";
/** A slot's role that is not one of this server's roles members can hold. */
export const SLOT_ROLE_REFUSED = "Choose a role in this server.";
export const TEAMS_OFF = `${MODULE_NAMES.team} are off`;
/** Rulebook names, one per book (`src/team/rules/books/books.ts`). */
export const RULEBOOK_NAMES: Record<BookId, string> = {
  usah: "USA Hockey",
  "hockey-canada": "Hockey Canada",
  "bc-hockey": "BC Hockey",
  khl: "Kraken Hockey League",
};
export const SCAN_STICKER_OTHER = "Not yours. Sharpeners scan it.";
/** The Sharpening switch: the refusal while it is off, and the one it answers while a session runs. */
export const SHARPENING_OFF = `${MODULE_NAMES.sharpening} is off`;
export const STICK_PUCK_OFF = `${MODULE_NAMES["stick-puck"]} are off`;
/** The private refusal each module answers while it is off. */
export const MODULE_OFF = {
  team: TEAMS_OFF,
  sharpening: SHARPENING_OFF,
  "stick-puck": STICK_PUCK_OFF,
} as const;
/** The private answer while a platform operator has paused the server. */
export const SERVER_PAUSED = "Sharpen is paused on this server";
/** Finishing setup before every step is done or skipped. */
export const SETUP_STEPS_OPEN = "Finish or skip every step first.";
/** Finishing setup while an initialise step is waiting or has failed. */
export const SETUP_RUNNING = "Setup has a step waiting or failed.";
/** The panel channel was changed while the initialise checked it. */
export const SETUP_PANEL_CHANGED = "The panel channel changed. Run it again.";
export const OPEN_SHARPEN = "Open Sharpen";
export const SERVER_PAUSED_OPEN = OPEN_SHARPEN;
export const SESSION_IN_PROGRESS =
  "A session is in progress. Turn off after it ends.";
/** What a module switch changes for people, said in the confirmation where they choose. */
export const MODULE_OFF_EFFECT = {
  team: "Cards, reminders and alerts stop. Posted messages stay.",
  sharpening: "Session posts, requests and DMs stop. Bookings stay.",
  "stick-puck": "Weekly posts and Going stop. Posted messages stay.",
} as const;
export const MODULE_ON_EFFECT = {
  team: "Cards, reminders and alerts start.",
  sharpening: "Session posts, requests and DMs start.",
  "stick-puck": "Weekly posts and Going start.",
} as const;
/** The Captains thread could not be made: a badge on the Teams page. */
export const NO_THREAD = "No thread";
/** A Captain or Alternate the Captains thread could not add: a badge on the Teams page, followed by their names. */
export const CANT_ADD = "Can’t add";
/** The last post in a Captains thread that moved. */
export const CA_MOVED = "Captains’ messages are in";
export const BLOCKED_PEOPLE = "Blocked people";
export const PRIVACY = "Privacy";
export const HONE_PRIVACY = "Hone+ privacy";
export const HONE_PRIVACY_CHANGED = "Hone+ privacy changed";
export const OPEN_THREAD = "Open thread";
export const POSITION_NAMES = {
  C: "Center",
  W: "Wing",
  D: "Defense",
  G: "Goalie",
} as const;
export const POSITION_GROUP_NAMES = {
  C: "Centers",
  W: "Wings",
  D: "Defense",
  G: "Goalies",
} as const;
export const SKATERS = "Skaters";
export const RANK_NAMES = {
  captain: "Captain",
  alternate: "Alternate",
} as const;
/** The rank a member holds when no Captain or Alternate role applies. */
export const PLAYER_RANK_NAME = "Player";
/** Said when a Captain names an Alternate, or makes one a player again. */
export const namedRank = (name: string, alternate: boolean) =>
  alternate
    ? `${name} is an ${RANK_NAMES.alternate}`
    : `${name} is a ${PLAYER_RANK_NAME}`;
export const RANK_WORDS = ["1st", "2nd", "3rd", "4th"] as const;
/** 1 reads "1st", 12 reads "12th", 22 reads "22nd". */
export const ordinal = (n: number) => {
  const tens = n % 100;
  const suffix =
    tens >= 11 && tens <= 13
      ? "th"
      : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th");
  return `${n}${suffix}`;
};
/** What a yes means: in, or a place on the waitlist. Every message, toast and strip asks this. */
export const yesWords = (
  place: number | null | undefined,
  yes = "You’re in",
) => (place ? `${ordinal(place)} on the waitlist` : yes);
/** The same yes on a line of a game, where there is room for two words. */
export const waitlistLine = (place: number) => `Waitlist, ${ordinal(place)}`;
/** A yes on such a line: "In", unless it waits for a seat. */
export const inWord = (place: number | null | undefined) =>
  place ? waitlistLine(place) : "In";
/** One skill to work on, with a drill and an exercise. */
export const NEXT_STEP = "Next step";
/** The steps a team can put in its practice plan. */
export const STEPS = "Steps";
export const PICK_STEP = "Pick a step";
export const SUGGESTED_STEP = "Suggested";
export const DONE_TODAY = "Done today";
export const STEP_DONE = "Done";
export const EVERY_STEP_DONE = "Every step is done";
export const POSITION_CHANGED = "Your position in the lineup changed";
export const STEP_NOT_DONE = "Not done";
export const START_HERE = "Start here";
export const FOCUS_STEP = "Focus on this";
export const stepsDone = (n: number) =>
  `${n} ${n === 1 ? "step" : "steps"} done`;
export const marksSteps = (n: number) =>
  `Marks ${n} ${n === 1 ? "step" : "steps"} as done`;
export const RANK_TWICE = "Use each rank once";
export const NO_FIRST_CHOICE = "Pick a 1st choice";
export const PLAYER_KIND_NAMES = {
  skater: "Skater",
  goalie: "Goalie",
} as const;
export const CHOOSE_KIND = "Choose Skater or Goalie";
export const CHOOSE_POSITION = "Choose a position";
export const TEAMS_UNAVAILABLE_NOTICE = "Teams are unavailable on this server.";

/** Refusals shared by Discord and the web, one per rule. */
export const WRITE_REFUSAL =
  "Only a Captain, an Alternate or a manager can change games.";
export const POSITIONS_UNAVAILABLE = "Positions are unavailable.";
export const LEAD_DAYS_REFUSAL =
  "Choose an announcement lead time from 0 to 60 days.";
export const LOGO_EMOJI_REFUSAL = "Choose a custom Discord emoji.";
export const REMINDER_LEVEL_REFUSAL = "Choose a reminder level.";
/** Teams off or unavailable: the same words on every surface. */
export const teamOffRefusal = (broken: boolean) =>
  broken ? `${TEAMS_UNAVAILABLE}.` : `${MODULE_OFF.team}.`;

/** What Discord says after a Captain or Alternate's game write. */
export const GAME_SAVED = "Game saved";

/** Refusals for answering a game. */
export const PLAYER_NAME_MAX = 60;
/** Players a team may add by hand. */
export const MANUAL_PLAYERS_MAX = 60;
export const MANUAL_PLAYERS_FULL =
  "This team has the most players it can add by hand.";
export const playerAdded = (name: string) => `${name} added`;
/** Add and remove a player by hand: one name per word, on Discord and the web. */
export const PLAYER_ADD = "Add player";
export const PLAYER_NAME_LABEL = "Name";
export const PLAYER_JERSEY_LABEL = "Jersey number";
export const PICK_JERSEY = "Pick a jersey";
export const ADD_ANYWAY = "Add anyway";
export const PLAYER_REMOVE = "Remove from team";
export const JOIN_RECORDS = "Same person";
export const DIFFERENT_PEOPLE = "Different people";
export const JOIN_CHOOSE = "Choose two different players.";
export const JOIN_GONE =
  "One of these records was already joined into another.";
export const JOIN_TWO_ACCOUNTS =
  "Both players have a Discord account. Only one of them can stay linked.";
export const JOIN_KEEP_ACCOUNT =
  "Keep the record with the Discord account and join the other into it.";
/** One of the two is left out of game film and the other is in it. Support leaves a player out. */
export const JOIN_LEFT_OUT =
  "First email support@sharpen.here to leave both records out of game film, then try again.";
export const JOIN_BOTH = "Both have a Discord account";
export const JOIN_KEEP = "Keep";
export const JOIN_ACTION = "Join";
export const JOINED = "Records joined.";
/** One option of the picker: enough to tell two records apart. */
export const joinOption = (name: string, account: boolean, games: number) =>
  [name, account && "Discord account", games > 0 && counted(games, "game")]
    .filter(Boolean)
    .join(", ");
export const joinReplaced = (keep: string, replaced: number) =>
  `${counted(replaced, "record")} for a game both have: ${keep}’s stays, except a served suspension game or an accepted sub request.`;
export const playerRemoved = (name: string) => `${name} removed`;
/** A goal whose scorer was not said. */
export const NOBODY_NAMED = "Nobody named";

export const removePlayerTitle = (name: string) =>
  `Remove ${name} from the team?`;
export const REMOVE_PLAYER_NOTE =
  "Their answers, lineup spots and duties in coming games and events go. Past games keep them.";
export const CA_ONLY = "Captains and Alternates only";
export const ANSWERS_CLOSED = "Answers closed";
export const alreadyAsking = (name: string) => `${name} is already asking.`;

/**
 * The Reminders levels (design 8.4): each says which notifications it sends, where the player chooses.
 * A description names only what is sent today. A package that adds a notice adds it to the levels that send it.
 */
export const REMINDER_LEVELS = [
  {
    value: "all",
    label: "Everything",
    description: "Reminders, your night, lineup, subs, changes",
  },
  {
    value: "gameday",
    label: "Your night",
    description: "When to leave, lineup, subs, changes",
  },
  {
    value: "essentials",
    label: "Changes only",
    description: "Lineup, moves and cancelled games",
  },
] as const;
export type ReminderLevel = (typeof REMINDER_LEVELS)[number]["value"];
/** What a sharpener's level adds, where it sends the list. */
export const BENCH_NOTE = "sharpening list";
/** What every level adds where the server sharpens. */
export const SPOT_NOTE = "sharpening spots";

/** The lineup shapes, one name on every surface. */
export const FORWARD_LINES = "Forward lines";
export const DEFENSE_PAIRS = "Defense pairs";

/** Team page: what each game message choice gives people, said where it is chosen. */
/** The button that opens a teammate's Discord direct message. */
export const MESSAGE_TEAMMATE = "Message";
export const DISCORD_MESSAGES = "Discord messages";
export const REVIEW_MESSAGES_SAY =
  "Your best clip the morning after, and one reminder";
export const DISCORD_MESSAGES_SEEN = "Teammates see a Message button.";
export const MESSAGE_CHOICE = {
  openDays: "Who’s in card",
  pingRole: "Mention team roles",
  nudge: "No-reply nudge",
  gameday: "Game-day reminder",
  lineup: "Lineup",
  lineupByHand: "By Captain or Alternate",
  lineupHand: "By hand",
  minimum: "Players needed to play",
  lineupGroup: "Lineup",
  timedGroup: "Before a game",
  messagesGroup: "Messages",
} as const;

/** Who gets each of those messages. */
export const MESSAGE_FOR = {
  openDays: "Everyone on the team",
  nudge: "Players who haven’t answered",
  gameday: "Players who are in",
  lineup: "Everyone on the team",
  lineupByHand: "A Captain or Alternate posts it",
} as const;

/** Team page: the one rank menu on a member. */
export const CHANGE_RANK = "Change rank";
export const USE_ROLES = "Use roles";
export const DISCORD_ROLES_SAY = (rank: string) => `Discord roles say ${rank}`;
export const CLEAR_RANK = "Clear rank";

/** Players page: removing a league link and undoing a join are two different actions. */
export const UNLINK_LEAGUE = "Unlink";
export const UNDO_JOIN = "Undo join";
export const undoJoinTitle = (account: string) => `Undo join with ${account}?`;
export const undoJoinBody = (account: string) =>
  `${account} gets back their own answers and lineup spots.`;
export const linkAccountTitle = (account: string, player: string) =>
  `Link ${account} to ${player}?`;
export const linkAccountReplaces = (player: string) => `Replaces ${player}.`;

/** The tour coach card's controls (settings design 7.3). Step words live in each tour's descriptor. */
export const TOUR_COPY = {
  back: "Back",
  next: "Next",
  done: "Done",
  skip: "Skip",
  open: "Open",
  close: "Close tour",
  button: "Guides and tours",
  tours: "Tours",
  all: "All",
  guides: "Guides",
  support: "Support",
  write: "Write to support",
  terms: "Terms",
  privacy: "Privacy",
  start: "Start tour",
  resume: "Resume",
  later: "Not now",
  position: (n: number, of: number) => `${n} of ${of}`,
} as const;

/** The guide pages of each app, for the reader that app has. */
export const TOUR_GUIDES = {
  player: [
    ["Sign in", "/docs/start/sign-in"],
    ["Games and answers", "/docs/player/games"],
    ["Sharpening", "/docs/player/sharpening"],
    ["Goalies", "/docs/player/goalies"],
    ["On-ice training", "/docs/player/onice"],
    ["Stride", "/docs/player/app"],
  ],
  gameday: [
    ["Game day", "/docs/captain/game-day"],
    ["Lineups", "/docs/captain/lineups"],
    ["Subs and goalies", "/docs/captain/subs"],
    ["Practice", "/docs/captain/practice"],
    ["Rally in Discord", "/docs/discord/captains"],
  ],
  sharpening: [
    ["Sharpening a session", "/docs/sharpeners"],
    ["Sharpening in Discord", "/docs/discord/sharpening"],
  ],
  dashboard: [
    ["Set up your server", "/docs/start"],
    ["Teams", "/docs/admin/teams"],
    ["Games and the league", "/docs/admin/games"],
    ["Sharpening", "/docs/admin/sharpening"],
    ["Ice times", "/docs/admin/ice-times"],
    ["Messages", "/docs/admin/messages"],
    ["Settings", "/docs/admin/settings"],
    ["Roles", "/docs/start/roles"],
  ],
} as const;

/** Step text of the real tours, by anchor (settings design 7.3: titles up to 4 words, bodies up to 10). */
export const TOUR_STEP_COPY = {
  teamsAdd: { title: "Add a team", body: "Link its role and channel." },
  teamsSetup: {
    title: "Link a team",
    body: "Each team has its own role and channel.",
  },
  gamesAdd: {
    title: "Add a game",
    body: "Check the opponent, time and rink before posting.",
  },
  playersFilters: {
    title: "Find a player",
    body: "Filter by team or status, or search.",
  },
  leagueUpdate: {
    title: "Check the league",
    body: "Refresh every team’s games.",
  },
  settingsTeams: {
    title: "Team settings",
    body: "Review who can manage teams and post games.",
  },
  sessionsSchedule: {
    title: "Schedule a session",
    body: "Pick a date, time and channel.",
  },
  sessionFirst: {
    title: "Session slots",
    body: "Open a session to see who holds each slot.",
  },
  hollowsRing: { title: "Ring life", body: "Each ring shows its cycles left." },
  hollowsAvailability: {
    title: "Hollows on offer",
    body: "Choose which hollows players can reserve.",
  },
  hollowsRecord: {
    title: "Record usage",
    body: "Log finished work to count cycles.",
  },
  requestsList: {
    title: HOLLOW_REQUESTS,
    body: "Players ask for hollows you don’t offer yet.",
  },
  settingsSharpening: {
    title: "Sharpening settings",
    body: "Check where session announcements go.",
  },
  gamedayWho: {
    title: "Who’s in",
    body: "Check replies first, then arrivals at roll call.",
  },
  gamedayLineup: {
    title: "Set your lines",
    body: "Open it to choose who skates where.",
  },
  gamedayRoll: {
    title: "Mark arrivals",
    body: "Open it to mark who has arrived.",
  },
  gamedayPlayer: {
    title: "Call or text",
    body: "Open a player’s name.",
  },
  gamedayAlerts: {
    title: "Notices",
    body: "Eligibility and changed times or rinks show here.",
  },
  gamedayWrap: {
    title: "Finish the game",
    body: "Open it when the game ends.",
  },
  gamedayResult: {
    title: "Result",
    body: "Enter the score, then pick the MVP.",
  },
} as const;

export const SCHEDULE_REFUSED = "You can’t create sessions here";
export const SCHEDULE_NOT_AVAILABLE = "Schedule not available";
export const GOING = "Going";
/** The place, or the pair on it, is no longer what the open form shows. */
export const RESERVATION_CHANGED = "This reservation changed. Reopen it.";
export const WALK_IN_CHANGED = `This ${WALK_IN} changed. Reopen it.`;
/** A web request that does not match what the server expects. */
export const REQUEST_OUT_OF_DATE = "This request is out of date.";
export const IM_GOING = "I’m going";
export const WENT = "Went";
export const I_WENT = "I went";
/** A time the club skates while the arena still has a goalie's place. */
export const GOALIE_NEEDED = "Goalie needed";
/** Opens the ice of today and before, to say who was there. */
export const TIMES_I_WENT_TO = "Times I went to";
/** The way back from there. */
export const TIMES_AHEAD = "Times ahead";
export const IN_GOAL_THEN = "I was in goal";
export const DIDNT_GO = "Didn’t go";
/** One saved time in its two tenses: from its beginning on, who goes went. */
export const goingWord = (begun: boolean) => (begun ? WENT : GOING);
export const ICE_JERSEY = "Wear your team jersey to make matching easier.";
export const FULL = "Full";
export const spotsLeftShort = (count: number) => `${count} left`;
export const DROP_IN = "Drop-in";
export const KIND_NAMES = {
  "stick-puck": "Stick and Puck",
  "drop-in": DROP_IN,
} as const;
export const CALENDAR_ICE_NAMES = {
  "stick-puck": KIND_NAMES["stick-puck"],
  "drop-in": DROP_IN,
} as const;
export const GROUP_NAMES = {
  "youth-family": "Youth and family",
  female: "Female only",
  "45-plus": "45 and over",
  "invite-only": "Invite only",
  skills: "Skills classes",
  youth: "Youth",
} as const;
/** Keep a specific program age over a broader club filter. */
export function iceRestriction(program: string, group: string) {
  if (group === GROUP_NAMES["45-plus"] && /\d/.test(program)) return "";
  const words = (text: string) => text.toLowerCase().replace(/\W/g, "");
  return words(program).includes(words(group)) ? "" : group;
}
export function iceVariant(name?: string | null, group?: string | null) {
  return [name, iceRestriction(name ?? "", group ?? "")]
    .filter(Boolean)
    .map((words, i) => (i ? midLine(String(words)) : words))
    .join(", ");
}
/** A group of one kind of session, as a choice is named. */
export const groupLabel = (kind: string, words: string) => `${kind}, ${words}`;
/** Words that follow a comma: "Full gear" reads "full gear", "LTP family" stays. */
export const midLine = (words: string) =>
  words.replace(/^[A-Z](?=[a-z ])/, (first) => first.toLowerCase());
/** ISO weekdays the post can go out on. */
export const WEEKDAY_NAMES: Record<number, string> = {
  1: "Monday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
  7: "Sunday",
};
/** "6:00 PM", the hour of a day. */
export const hourName = (hour: number) => clockOfDay(hour * 60, "context");
export const skaterSpotsLeft = (count: number) =>
  `${counted(count, "skater spot")} left`;
export const goalieSpotsLeft = (count: number) =>
  `${counted(count, "goalie spot")} left`;
export const SKATERS_FULL = "Skaters full";
export const GOALIES_FULL = "Goalies full";

/** Why league games cannot be read today. */
export const LEAGUE_UNREADABLE =
  "Can’t read league games today. Try again tomorrow";

/** A team with no league cannot be linked to a league team. */
export const NO_LEAGUE_TO_LINK = "Choose a league first.";

/** A team's league sync was stopped: the outcome on its sync alert. */
export const SYNC_STOPPED = "the league no longer sends its games";

/** One user-facing name per league source. */
export const LEAGUE_SOURCE_NAMES = {
  khl: "Kraken Hockey League",
  ical: "Calendar",
} as const;
/** A team's league choice on the settings and setup pages. */
export const LEAGUE_NONE = "None";
export const LEAGUE_FIELD = "League";
export const LEAGUE_TEAM_LINK = "Team link";
export const LEAGUE_STOP = "Stop syncing";
export const LEAGUE_SAVE = "Save";
export const LEAGUE_NO_TEAMS = "No teams yet";
export const LEAGUE_STOPPED = "Syncing stopped.";
export const LEAGUE_SAVED = "League saved.";
export const LEAGUE_CHOOSE = "Choose a league.";
export const LEAGUE_FETCH_NEEDS_LEAGUE = "Choose a league for a team first.";
/** A calendar link the server refused, one sentence each. */
export const CAL_LINK_REFUSED = {
  link: "That link cannot be used.",
  scheme: "Use a link that starts with https.",
  host: "That link cannot be used here.",
  admin: "Only a server administrator can change this.",
  unavailable: "Calendar links are not available here.",
  full: "This server has the most calendar links it can.",
  limit: "Too many link changes today. Try again tomorrow.",
  team: "Team not found.",
} as const;
/** The alert for a team whose calendar link cannot be read and has to change. */
export const CAL_UNREADABLE =
  "Can’t read this team’s calendar. An administrator can replace the link.";
/** Why a calendar link was not read, and what its administrator does about it. */
export const CAL_LINK_FAILED = {
  robots: "That site does not allow reading its calendar. Replace the link.",
  large: "That calendar is too large. Replace the link.",
  type: "That link is not a calendar. Replace it.",
  redirect: "That link sends to a site that cannot be used. Replace it.",
  unreachable:
    "The calendar did not load. Replace the link if it keeps failing.",
} as const;
export const CAL_LINK = "Calendar link";
export const CAL_REPLACE = "Replace";
export const CAL_ZONE = "Time zone";
export const CAL_LINK_SEEN = "Only administrators see the host";
export const CAL_ZONE_SAVED = "Time zone saved.";
export const CAL_ZONE_REFUSED = "Choose a time zone.";
export const leagueEditLabel = (team: string) => `League for ${team}`;
export const leagueStopTitle = (team: string) => `Stop syncing ${team}?`;
export const LEAGUE_STOP_EFFECT =
  "New league games and results stop arriving. Games and players already here stay.";
/** What a team receives from the league it chose, said where the choice is made. */
export const LEAGUE_RECEIVES = {
  none: "Games and players are added by hand",
  synced: "Games, scores and players come from the league",
} as const;

/** A Discord role somebody asked for and nobody has given yet. */
export const ROLE_REQUESTED = "Discord role requested";
/** The profile destination, one spelling in the header, the menu and the page. */
export const MY_PROFILE = "My profile";
export const MY_SEASON = "My season";
/** Every season at once, as an address says it. */
export const ALL_SEASONS = "all";

/** Accepting the league matches the app suggests: one verb and noun on the Players and Season pages. */
export const acceptMatches = (count: number) =>
  `Accept ${counted(count, "match", "matches")}`;

/** The one name for the link from a row to its Discord message. */
export const OPEN_IN_DISCORD = "Open in Discord";
/** Status labels shared by every screen that shows the state. */
export const POST_FAILED_LABEL = "Post failed";

export const LEAGUE_UPDATE_ALL = "Sync all";
export const LEAGUE_CHECK_AGAIN = "Check again";
export const LEAGUE_SCORE = "Score from the league";
export const LEAGUE_CHECKING_AGAIN = "Checking again";
export const STICK_PUCK_UNAVAILABLE = "Ice Times are unavailable";
export const ICE_NOT_STARTED = "It has not started yet";
export const ICE_STARTED = "It has started";
export const GOING_NO_SESSIONS = "No sessions left";
export const GOING_WEEK_ENDED = "This week has ended";
/** Answers a button and a select alike. */
export const GOING_EXPIRED = "This has expired";
export const ICE_DATE_RANGE = "Choose a date range.";
export const ICE_KIND_CHOICE = `Choose Stick and Puck or ${DROP_IN}.`;
export const ICE_ARENA_CHOICE = "Choose arenas from the list.";
export const GOING_NOT_OFFERED = "Choose from the sessions listed";
/** Skater or goalie on a drop-in: the two selects, the web toggle and the going line. */
export const SKATER = "Skater";
export const GOALIE = "Goalie";
/** The Ice times lines of what the server will receive. */
export const NO_CHANNEL = "No channel";
export const NO_AREA_NO_POSTS = "Nothing posts without an area";
export const NO_RINKS_NO_POSTS = "No rinks chosen, so nothing posts";
export const kindPosts = (
  kind: string,
  day: string,
  time: string,
  channel: string,
) => `${kind} posts ${day} at ${time} in ${channel}`;
export const alsoPosts = (kind: string, groups: string[]) =>
  `${kind} also posts ${groups.join(", ")}`;
/** The line for a week's post that did not go out. */
export const postFailedIn = (kind: string, channel: string) =>
  `${kind} couldn’t post in ${channel}`;
/** A session's post that failed: the next step, and the cause when the channel no longer exists. */
export const sessionPostFailed = (channel: string | undefined) =>
  channel
    ? `${postFailedIn("Sharpen", `#${channel}`)}. Repost or change channel.`
    : "The channel was deleted. Change channel.";
/** A session's post that is being retried. */
export const postRetryingIn = (channel: string) =>
  `Retrying the post in ${channel}`;
/** The post time label, with the server's zone. */
export const postTimeLabel = (zone: string) => `Post time (${zone})`;

/** How a game ended, written out once for Discord and the web. `src/core/results.ts` puts it beside the digits. */
export const OUTCOME_WORDS = {
  won: "Won",
  lost: "Lost",
  tied: "Tied",
} as const;
/** What one person says to a game or an event. `src/core/answers.ts` reads them. */
export const ANSWER_WORDS = { in: "In", maybe: "Maybe", out: "Out" } as const;
export const NO_REPLY = "No reply";
/** The hour a form shows as its example. */
export const TIME_LIKE = "8:15 PM";
/** Beside a scoreboard, where the digits do not stand in the same line. */
export const DECIDED_IN_WORDS: Record<string, string> = {
  OT: "in overtime",
  SO: "in a shootout",
};
/** After a result: "Won 1–0, forfeit". */
export const FORFEIT_MARK = "forfeit";
export const UNOFFICIAL = "unofficial";
/** Enter result or Edit result, the same words in Discord and on the web. */
export const resultAction = (scored: boolean) =>
  scored ? "Edit result" : "Enter result";

export const jerseyColor = (value: string) =>
  value === "dark" ? "Dark" : value === "light" ? "Light" : value;
export const jerseyName = (value: string) =>
  value === "dark" || value === "light"
    ? `${jerseyColor(value)} jersey`
    : value;

export const ROOM_MAX = 32;
export const POSTED_BY_RINK = "Posted by the rink";
export const iceRoomHeading = (rooms?: string) =>
  rooms?.includes("&") ? "Locker rooms" : "Locker room";

/** A locker room as people say it: "LR5", "Locker Room 6" and "5" read "Locker room N"; anything else stays as typed. */
export const lockerRoomName = (raw: string) => {
  const value = raw.trim();
  const match =
    /^(?:lr|locker\s*room)\s*[-#:.]?\s*(\d{1,2}|[a-z])$/i.exec(value) ??
    /^(\d{1,2})$/.exec(value);
  return match ? `Locker room ${(match[1] ?? "").toUpperCase()}` : value;
};

/** The toast for a nudge that quiet hours left no time to send. */
export const NUDGE_QUIET = "Too late to nudge";

/** The penalty classes, written out once for Discord and the web: never a code or an abbreviation. */
export const PENALTY_CLASS_NAMES = {
  minor: "Minor",
  double: "Double minor",
  major: "Major",
  misconduct: "Misconduct",
  game: "Game misconduct",
  match: "Match",
  shot: "Penalty shot",
  bench: "Bench minor",
  unknown: "Class unknown",
} as const;
/** The two answers to a difference between the league's penalties and a person's. */
/** The rink schedule's side of a difference with what a person typed. */
export const RINK_SCHEDULE = "Rink schedule";
export const USE_RINK_SCHEDULE = "Use rink schedule";
export const USE_LEAGUE = "Use league";
export const KEEP_OURS = "Keep ours";
/** The line under an alert someone has taken: who is on it. */
export const isOnIt = (who: string) => `${who} is on it`;
/** The state where the game sheet and a person's attendance disagree, in Discord and Game Day. */
export const SHEET_DIFFERS = "Game sheet differs";
export const sheetDiffersTitle = (name?: string) =>
  name ? `${SHEET_DIFFERS}, ${name}` : SHEET_DIFFERS;
/** A held suspension change on the dashboard: the answer that ends a suspension, and the choices a row asks for. */
export const LIFT_SUSPENSION = "Lift";
export const HELD_CHOICE = "Choose";
export const heldChoiceTitle = (
  field: "person" | "origin" | "pair",
  name: string,
) =>
  field === "person"
    ? `Which player is ${name}?`
    : field === "origin"
      ? `Which team did ${name} play for?`
      : `Which suspension is ${name}’s?`;
/** What a league change is about, by its kind (a Captain or Alternate decides these two). */
export const LEAGUE_CHANGE_WHAT = {
  result: "Result",
  sheet: "Game sheet",
} as const;

/** Discipline words, shared by the Team page and the web profile. */
export const THREE_PENALTY_GAMES = "3-penalty games";
export const MAJORS = "Majors";
export const GAMES_SERVED = "Games served";
export const inTwelveMonths = (label: string) => `${label}, 12 months`;
export const appealSent = (date: string) => `Appeal sent ${date}`;
/** Both dates are YYYY-MM-DD in the club's zone. The whole deadline day counts. */
export function appealDeadlineStatus(deadline: string, today: string) {
  const passed = deadline < today;
  const date = dayOfDate(deadline, today);
  const passedLabel = `Appeal deadline passed ${date}`;
  return {
    passed,
    passedLabel,
    label: passed ? passedLabel : `Appeal by ${date}`,
  };
}
export const APPEAL_RECORD = "Record appeal";
export const APPEAL_NOT_ALLOWED =
  "You can’t record this. Only the player, a Captain, an Alternate or a manager can.";
export const APPEAL_RECORD_CONFIRM = "Record";

/** A team's suspensions in Game Day. */
export const SUSPENSIONS = "Suspensions";
/** What a person is, not the page. */
export const SUSPENDED = "Suspended";
export const ANNOUNCEMENTS = "Announcements";
export const TEAM_EVENTS = "Team events";
export const GAME_SERVED = "Served";
export const GAME_NOT_SERVED = "Not served";
export const GAME_LEAGUE_DECIDES = "League decides";
export const CHANGED_SHOWING_LATEST = "This changed. Showing the latest.";
export const NO_GAMES_TO_MARK = "No games to mark yet";
export const servedCount = (count: number) => `${count} served`;
export const PENALTY_SOURCE_NAMES = {
  league: "League",
  upload: "Game sheet",
  ca: "Entered",
} as const;
/** "Period 2", "Overtime"; nothing when the sheet gives no period. */
export const penaltyPeriod = (period: string) =>
  period === "OT" ? "Overtime" : period ? `Period ${period}` : "";
/** The penalty class in words; a class this list lacks reads as unknown. */
export const penaltyClass = (value: string) =>
  PENALTY_CLASS_NAMES[value as keyof typeof PENALTY_CLASS_NAMES] ??
  PENALTY_CLASS_NAMES.unknown;
/** The Player app and what it offers a player. */
export const DUTY_NAMES = {
  beer: "Beer",
  pucks: "Pucks",
  water: "Water",
  snacks: "Snacks",
  laundry: "Laundry",
  scorekeeper: "Scorekeeper",
} as const;
export const dutyWords = {
  head: (when: string) => `Duties ${when}`,
  nobody: (duty: string, when: string) => `Nobody has the ${duty} ${when}`,
  who: {
    beer: "Who brings the beer?",
    pucks: "Who has pucks?",
    water: "Who has water?",
    snacks: "Who has snacks?",
    laundry: "Who has laundry?",
    scorekeeper: "Who keeps score?",
  },
  change: (duties: string[]) =>
    duties.length > 2 ? "Change another duty" : `Change ${duties.join(" or ")}`,
  never: "Has not had it this season",
  last: (when: string) => `Last on ${when}`,
  open: "Open",
  set: (duty: string) => `${duty} set`,
  left: (duty: string) => `${duty} left open`,
};
/** A rulebook's stored "rev 9/15/2026" as every other date is written. */
export const editionWords = (label: string) =>
  label.replace(
    /\brev (\d{1,2})\/(\d{1,2})\/(\d{4})\b/,
    (label, month, day, year) => {
      const words = dateLabel(
        `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`,
        null,
      );
      // A day that no calendar has stays as somebody typed it.
      return words ? `${words}, ${year}` : label;
    },
  );
/** The question an open duty asks, the same in Rally and Discord. */
export const dutyQuestion = (duty: string) =>
  dutyWords.who[duty as keyof typeof dutyWords.who] ?? `Who has ${duty}?`;
/** "Wing, center": positions as a sentence says them. */
export const positionsSaid = (positions: (keyof typeof POSITION_NAMES)[]) => {
  const words = positions
    .map((position) => POSITION_NAMES[position])
    .join(", ")
    .toLowerCase();
  return words && words[0]?.toUpperCase() + words.slice(1);
};
export const WAITLIST = "Waitlist";
export const GOALIE_WAITLIST = "Goalie waitlist";
export const SUB = "Sub";
export const NO_PUBLISHED_SPOT = "No published spot";
/** A second goalie, asked while the first has not answered. */
export const askToo = (name: string) => `Ask ${name} too`;
export const askedToo = (name: string) => `Asked ${name} too`;
export const ASKING_TWO = "Asking 2 goalies";
export const SPOT_TAKEN = "The spot is filled";
/** What a sub-ask DM edits to once its ask is over. */
export const SUB_ASK_ENDED = {
  filled: SPOT_TAKEN,
  stopped: "Ask stopped",
  ended: "Ask expired",
} as const;
/** A tap on an ask that is gone or was never the person's. */
export const SUB_ASK_GONE = "Never mind, nobody is needed any more";
export const APP_PLAYER = "Player";
export const PHONE = "Phone";
export const PHONE_WHO = "Your Captains, Alternates and managers see it";
export const PHONE_WHO_THEIRS =
  "Their Captains, Alternates and managers see it";
/** What a write refuses with when the person asked that nobody keep a number for them. */
export const PHONE_REFUSED = "They asked us not to keep a number";
/** The DM that tells a person a number was saved for them, and what clearing it says. */
export const PHONE_SET_TITLE = {
  captain: "A Captain saved your phone number",
  alternate: "An Alternate saved your phone number",
  manager: "A manager saved your phone number",
} as const;
export const PHONE_CLEAR = "Clear";
export const PHONE_DELETE = "Delete my number";
export const PHONE_CHANGE_IT = "Change";
export const PHONE_ENDS_IN = (digits: string) => `Ends in ${digits}.`;
export const PHONE_SAVED_YOURS = (who: string) =>
  `${who} saved your phone number`;
export const PHONE_CHANGE = "Add my number";
export const PHONE_MODAL_TITLE = "Phone number";
export const PHONE_SAVED = "Number saved";
export const PHONE_RETRY = "Try again";
export const PHONE_CLEARED = "Your phone number is deleted";
export const PHONE_CLEARED_LINE = "Nobody but you can add one again";
export const SUB_REQUESTS = {
  off: "Off",
  teams: "Your teams",
  any: "Any team",
} as const;
/** What switching a duty on lets a Captain do. */
export const DUTY_ON_WORDS = "Captains can pick you.";
/** What each sub-request choice means for the player, where they choose it. */
export const SUB_REQUEST_WORDS: Record<keyof typeof SUB_REQUESTS, string> = {
  off: "No invitations to sub",
  teams: "Only teams that list you as a sub",
  any: "Any team on this server",
};
export const SUB_AT_ANY = "Sub at any position.";
export const SUB_AVAILABLE = "Available to sub";
export const SUB_BEFORE = "Until";
export function subAudience(
  scope: "teams" | "any",
  active: boolean,
  compact = false,
) {
  const group = scope === "teams" ? "who list you as a sub" : "on this server";
  if (compact) return `For Captains and Alternates ${group}`;
  const audience = `Captains and Alternates ${group}`;
  return active
    ? `${audience} can see your availability.`
    : `${audience} will see your availability if you share it.`;
}
export const subUntil = (time: string) => `Available until ${time}`;
/** The same time in a row of the people who can be asked. */
export const subFree = (time: string) => `Free until ${time}`;
export const askAvailable = (count: number) =>
  `Ask ${counted(count, "available sub")}`;
export const subAt = (positions: readonly string[]) =>
  positions.length ? `Sub at ${positions.join(", ")}.` : SUB_AT_ANY;
export const SEAT = { skater: "Skaters", goalie: "Goalies" } as const;
/** The rink schedule link: the refusal when the server has no rink area, the one that asks for a fresh look-up, an archived team and a rink team another team holds. */
export const RINK_UNAVAILABLE = "Rink schedules are not available.";
export const RINK_LOOK_AGAIN = "Look the team up again.";
export const RINK_TEAM_ARCHIVED = "This team is archived.";
export const rinkTaken = (name: string) => `${name} belongs to another team.`;
/** A team's rink schedule on the settings and setup pages. */
export const RINK_FIELD = "Rink schedule";
export const RINK_LOOK_UP = "Look up";
export const RINK_LINK = "Link";
export const RINK_REMOVE = "Remove link";
export const RINK_NONE_FOUND = "No team found.";
export const RINK_TRY_LATER = "Not ready yet. Try again in a moment.";
export const RINK_LINKED = "Rink schedule linked.";
export const RINK_REMOVED = "Rink link removed.";
export const rinkLookLabel = (team: string, rink: string) =>
  `Look up ${team} at ${rink}`;
export const rinkRemoveTitle = (name: string) => `Remove the link to ${name}?`;
export const RINK_REMOVE_EFFECT =
  "Times, rinks and locker rooms stop arriving. Games already here stay.";
export const NO_GOALIE = "No goalie";
export const MY_STATS = "My stats";
export const PLAYER_STATS = "Player stats";
/** Team leaders, one set of words for the Player app and Discord. */
export const LEADERS = "Leaders";
export const LEADERS_SKATERS = "Skaters";
export const LEADERS_GOALIES = "Goalies";
export const LEADERS_EMPTY = "No stats yet";
export const LEADERS_SHOWN = 5;
/** The launcher: where a person picks an app. */
export const MY_APPS = "My apps";
export const NO_SHOW = "No-show";
/** The yes after a game's time moved, on Next and the game. */
export const CONFIRM_IN = "Confirm I’m in";
export const RUNNING_LATE = "Running late";
/** The same on a button of a ticket, where three or four share one line of a phone. */
export const IM_LATE = "I’m late";
export const ON_TIME = "On time";
export const RUNNING_LATE_GAME_DAY = "Running late opens on game day";
/** The choices for how late, in the order shown; 30 means "30 or more". */
export const LATE_CHOICES = [5, 10, 15, 20, 30] as const;
/** "10 minutes late", "30 minutes or more late". */
export const lateMinutesWords = (minutes: number) =>
  minutes >= 30 ? "30 minutes or more late" : `${minutes} minutes late`;
/** The state on a button, kept short so it holds one line: "10 minutes late", "30+ minutes late"; "Running late" when no time was said. */
export const runningLateWords = (minutes: number | null | undefined) =>
  !minutes
    ? RUNNING_LATE
    : minutes >= 30
      ? "30+ minutes late"
      : lateMinutesWords(minutes);
/** Beside the hour to leave: "10 min late", "30+ min late". */
export const shortLateWords = (minutes: number) =>
  `${minutes >= 30 ? "30+" : minutes} min late`;
/** The planned arrival and leaving on an answer, as the web words them: [stored value, label]. */
export const TIMING_CHOICES: readonly (readonly [Timing, string])[] = [
  ["on_time", "On time"],
  ["late", "Running late"],
  ["early", "Leaves early"],
  ["late_early", "Running late, leaves early"],
];
/** The same choices in Discord's note form. */
export const NOTE_TIMING_CHOICES: typeof TIMING_CHOICES = [
  ["on_time", "On time"],
  ["late", "Running late"],
  ["early", "Leaving early"],
  ["late_early", "Late, and leaving early"],
];
/** The line on a game that clashes with another the player is In for: "Same day, Blue Team 7:30 PM". */
export const sameDayWords = (name: string, time: string) =>
  `Same day, ${name} ${time}`;
/** The question before leaving the lineup of the other game in a clash: "Drop out of Owls vs Pucks?". */
export const dropOutOfWords = (name: string) => `Drop out of ${name}?`;
/** The label of leaving early, as the note form words it. */
export const LEAVES_EARLY: string = TIMING_CHOICES[2]?.[1] ?? "";
/**
 * How a player said they arrive and leave, in words, for a Captain's answers list; "On time" and no timing say
 * nothing. Running late says how late when it was said.
 */
export const timingWords = (
  timing: string | null | undefined,
  minutes?: number | null,
) =>
  timing === "late"
    ? lateMinutesOrLate(minutes)
    : timing === "early"
      ? LEAVES_EARLY
      : timing === "late_early"
        ? `${lateMinutesOrLate(minutes)}, ${LEAVES_EARLY.toLowerCase()}`
        : null;
const lateMinutesOrLate = (minutes: number | null | undefined) =>
  minutes ? lateMinutesWords(minutes) : RUNNING_LATE;
/** A player's own note beside their answer, as Discord's game card words it. */
export const noteWords = (note: string | null | undefined) =>
  note ? `Note: ${note}` : null;
/** The waitlist moves a Captain or Alternate makes, as the buttons say them. */
export const WAITLIST_MOVE_IN = "Move in";
export const WAITLIST_MOVE_IN_ANYWAY = "Move in anyway";
export const WAITLIST_TO_WAITLIST = "To waitlist";
export const WAITLIST_LATEST_IN = "Latest in";
export const WAITLIST_EMPTY = "Nobody waiting";
/** A waitlist move that someone else changed first: the list shows what stands. */
export const WAITLIST_CHANGED = "Already changed";
/** Sharpening refusals Discord and the Player app share. */
export const NO_RESERVATION = "You don’t have a reservation for this session.";
export const REQUEST_HOLLOW_INVALID =
  "Choose a valid hollow and keep the note under 300 characters.";
export const REQUEST_HOLLOW_AVAILABLE =
  "That hollow is already available for booking.";
/** Your own phone number, as the Discord profile and the Player app's Settings say it. */
export const PHONE_SAVED_BY = {
  captain: "A Captain saved it",
  alternate: "An Alternate saved it",
  manager: "A manager saved it",
} as const;
export const PHONE_CHANGE_LABEL = "Change";
/** League claims and access, as the Discord profile card and the Player app's Profile say them. */
export const THATS_ME = "That’s me";
export const NOT_ME = "That’s not me";
export const ASK_FOR_ACCESS = "Request Discord role";
/** The answer to a request for a team's Discord role. */
export const accessAsked = (team: string) =>
  `The Captains of the ${team} are asked`;
export const CLAIM_WAITING = "Waiting for a Captain";
export const CLAIM_CONTESTED = "A Captain or manager will sort it out";
export const CLAIM_LINKED = "Linked";
export const REVIEW_ROSTER_MATCH = "Review my roster match";
export const CLAIM_PROMPT = "Is this you?";
export const CLAIM_TAKEN = "Linked to someone else";
/** A sharpening offer's decline, as Discord's offer DM and the Player app word it. */
export const NO_THANKS = "No thanks";
/** The rules lookup, as the Player app names it in its menus. */
export const RULEBOOK = "Rulebook";
/** A team, a season or the server that plays by none. */
export const NO_RULEBOOK = "No rulebook";
/** The button that sends it, on Discord and on the web. */
export const TEST_DM_SEND = "Send me a test DM";
export const TEST_DM_SENT = "Test DM sent";
/** The refusal of a second Test DM within a minute: when to try again, in words. */
export const testDmWait = (seconds: number) =>
  `Test DM sent a moment ago. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
/** A team event that can no longer be answered. */
export const EVENT_ENDED = "This event has ended";
export const EVENT_CANCELLED = "This event is cancelled";

export const PUBLISH_ANYWAY_ASK = "Publish anyway?";
export const ISSUES_CHANGED = "Issues changed";
export const APPLY_ANYWAY = "Move in anyway";

/** One hard issue in words, for the name it concerns: "Lee is suspended, game 1 of 2". Soft issues have no line here. */
export function issueWords(
  issue: {
    kind: string;
    game?: number;
    of?: number | null;
    count?: number;
    minimum?: number;
  },
  name: string,
): string | null {
  if (issue.kind === "suspended")
    return `${name} is suspended, ${
      issue.of == null
        ? "until the league decides"
        : `game ${issue.game ?? 1} of ${issue.of}`
    }`;
  if (issue.kind === "below-start")
    return `${counted(issue.count ?? 0, "player")} eligible and In, ${issue.minimum ?? 0} to start`;
  return null;
}
/** The tag a lineup row carries for an issue (Game Day); issues that only inform carry none. */
export function issueTag(issue: {
  kind: string;
  game?: number;
  of?: number | null;
}): { text: string; tone: "warning" | "neutral" } | null {
  switch (issue.kind) {
    case "suspended":
      return {
        text:
          issue.of == null
            ? "Suspended"
            : `Suspended, ${issue.game ?? 1} of ${issue.of}`,
        tone: "warning",
      };
    case "suspended-elsewhere":
      return { text: "Suspended elsewhere", tone: "warning" };
    case "likely":
      return { text: "Suspension likely", tone: "warning" };
    case "not-on-roster":
      return { text: "Not on roster", tone: "warning" };
    case "approved":
      return { text: "Approved", tone: "neutral" };
    default:
      return null;
  }
}
export const ISSUES_LABEL = "Issues";
/** A league approval for a player who is not on the roster (Game Day's Approved control and the player sheet line). */
export const APPROVE = "Approve";
export const APPROVAL_FOR = "For";
export const APPROVAL_GAME = "This game";
export const APPROVAL_SEASON = "Rest of season";
export const APPROVAL_NOTE = "Note, shown to Captains and Alternates";
export const APPROVAL_REMOVE = "Remove approval";
export const approvedLine = (
  by: string | null,
  at: number,
  scope: "game" | "season",
  zone: string,
) =>
  [
    by ? `Approved by ${by}` : "Approved",
    monthDay(at, Date.now() / 1000, zone),
    scope === "season" ? APPROVAL_SEASON.toLowerCase() : null,
  ]
    .filter(Boolean)
    .join(", ");
/** What a forfeit leads to, by the rulebook's effect; an effect with no label here prints no line. */
const FORFEIT_EFFECT: Record<string, string> = {
  forfeit: "forfeits the game",
  "playoff-ban": "playoff ban",
  "season-forfeited": "season forfeited",
};
const FORFEIT_NUMBER: Record<number, string> = { 2: "second", 3: "third" };
/** The rules for playing an ineligible player, read from the rulebook, under the issues a publish goes over. */
export const forfeitLines = (forfeit: {
  effect: string | null;
  games: number | null;
  repeat: { ordinal: number; effect: string; games: number | null } | null;
}) => {
  const first = forfeit.effect ? FORFEIT_EFFECT[forfeit.effect] : null;
  const label = forfeit.repeat ? FORFEIT_EFFECT[forfeit.repeat.effect] : null;
  return [
    ...(first
      ? [
          `Playing an ineligible player ${first}.${
            forfeit.games === null
              ? ""
              : ` Captains and Alternates sit ${forfeit.games} or more games.`
          }`,
        ]
      : []),
    ...(forfeit.repeat && label
      ? [
          `A ${FORFEIT_NUMBER[forfeit.repeat.ordinal] ?? ordinal(forfeit.repeat.ordinal)} forfeit this season: ${label}.`,
        ]
      : []),
  ];
};
export const disciplineCountsLine = (
  threePenalty: number,
  majors: number,
  months: number,
) =>
  `${counted(threePenalty, "game")} with 3 penalties, ${counted(majors, "major")} in ${months} months`;
export const nextThreePenaltyLine = (games: number, openEnded: boolean) =>
  `Next 3-penalty game: ${games}${openEnded ? "+" : ""} ${games === 1 ? "game" : "games"}`;
/** Game Day banners and the Discord alerts for the same two open states. */
export const SUSPENDED_IN_LINEUP = "Suspended player in the lineup";
export const INELIGIBLE_IN_LINEUP = "Ineligible player in the lineup";
export const BELOW_MINIMUM = "Below the league minimum";
export const belowMinimumNote = (
  count: number,
  minimum: number,
  source: string | null,
) => [`In ${count}, need ${minimum}`, source].filter(Boolean).join(", ");
export const OPEN_LINEUP = "Open lineup";
/** Roll call: marking a suspended player here, and the start count. */
export const rollSuspendedTitle = (names: string[]) =>
  `${names.join(", ")} ${names.length === 1 ? "is" : "are"} suspended`;
export const MARK_HERE_ANYWAY = "Mark here";
export const startShort = (short: number) => `need ${short} more`;

/** The two ways a lineup is arranged; the wire names are `smart` and `traditional`. */
export const TEAM_LINEUPS = "Team lineups";
export const ALLOW_HONE = "Allow Hone";
export const HONE_PLUS = "Hone+";
export const MY_PLAN = "My plan";
export const GROUP_PLAN = "Group plan";
export const SKILL_PLAN = "Skill plan";
export const COACHING = "Coaching";
export const MY_FOCUS = "My focus";
export const GAME_FOCUS = "Game focus";
export const OPEN_ICE = "Open ice";
export const SCRIMMAGES = "Scrimmages";
export const REVIEWED_CLIPS = "Reviewed clips";
export const GAME_REPLAYS = "Game replays";
export const GAME_FILM = "Game film";
export const GAME_PREP = "Game prep";
export const OPPONENT_BRIEF = "Opponent brief";
export const PLAYER_COACHING = "Player coaching";
export const SCOUTING = "Scouting";
export const HEAD_TO_HEAD = "Head to head";
export const MANAGE_FILM = "Manage film";
export const FILM_AUTO = "LiveBarn Pano for every game";
export const UPLOAD_GOALIE_CLIP = "Upload goalie clip";
export const GOALIE_TRAINING = "Goalie training";
/** Ice training is a "plan" before the ice and a "session" on it. */
export const BUILD_PLAN = "Build a plan";
export const REBUILD_PLAN = "Rebuild plan";
export const SHARE_PLAN = "Share plan";
export const SHARED_PLANS = "Shared plans";
export const NO_SHARED_PLANS = "No shared plans";
export const END_SESSION = "End session";
export const TRAINING_TITLES = {
  onice: "OnIce Training",
  away: "TrainAway Training",
} as const;
export const MATCH_POSITIONS = "Match positions";
export const SKATER_LINES = "Skater lines";
export const LINEUP_METHOD_LABEL = "Lineup method";
/** The Game Day switch announces itself by the method it turns on. */
export const LINEUP_METHOD_SWITCH_LABEL = "Hone";
export const LINEUP_METHODS = [
  { value: "smart", label: "Hone" },
  { value: "traditional", label: "Traditional" },
] as const;
export const LINEUP_METHOD_HELD_SAVING =
  "Your last change is still being saved.";
export const LINEUP_METHOD_HELD_CLOSED =
  "The method can’t change for this game.";
export const LINEUP_METHOD_FAILED = "Couldn’t change the lineup method";
/** Subs and Find sub in Game Day. */
export const SUBS = "Subs";
export const FIND_SUB = "Find sub";
export const NO_SUBS = "No subs";
export const NO_SUB_GAME = "No games.";
export const ASK_ALL = "All at once";
export const ASK_ORDER = "In order";
export const ASK_AGAIN = "Ask again";
/** The second in line is asked before the first. */
export const NEXT_FIRST = "Next first";
export const SOMEONE_ELSE = "Someone else";
export const ASK_STOP = "Stop asking";
/** A Captain passes on what the sub answered outside the app. */
export const SAID_YES = "Said yes";
export const SAID_NO = "Said no";
export const ASK_MODE_LABEL = "How to ask";
export const ASK_NOBODY = "Nobody to ask";
export const ASK_CLOSED = "Too close to the game to ask.";
export const ASK_AWAY = "Out";
export const ASK_REQUESTS_OFF = "Requests off";
export const ASK_CLASH = "Clash";
export const SUB_NOT_SAVED = "Not saved yet";
export const SUB_HELD = "Not saved. Your changes are waiting.";
export const SUB_DISCARD = "Discard";
export const SUB_ADD = "Add sub";
export const SUB_NOBODY = "Nobody left to add";
export const SUB_REMOVE = "Remove";
/** The headline once somebody said yes. */
export const subIn = (name: string, kind: "skater" | "goalie") =>
  `${name} is in${kind === "goalie" ? " goal" : ""}`;
export const SUB_ACCEPTED = "Accepted";
export const SUB_UP_NOW = "Up now";
export const SUB_NEXT = "Next";
export const SUB_SKIPPED = "Not asked";
export const SUB_ANSWER = {
  asked: "Asked",
  yes: "Yes",
  no: "No",
  "no-reply": NO_REPLY,
} as const;
export const SUB_LIST_FAILED = "Couldn’t save the sub list";
export const SUB_ASK_FAILED = "Couldn’t ask";
/** A noted yes that no message can pass on. */
export const subNotTold = (name: string) =>
  `${name} is in, but couldn’t be messaged. Tell them yourself`;
/** An answer that changed nothing: how the sub stands instead. */
export const subReplyStood = (
  stands: "subbing" | "taken" | "passed" | "closed",
  name: string,
) =>
  ({
    subbing: `${name} already said yes`,
    passed: `${name} already said no`,
    taken: SPOT_TAKEN,
    closed: "This ask has closed",
  })[stands];
const SUB_CHANGE_WORDS = {
  add: "add",
  remove: "remove",
  move: "move",
} as const;
export const subChange = (
  action: keyof typeof SUB_CHANGE_WORDS,
  name: string,
) => `${SUB_CHANGE_WORDS[action]} ${name}`;
export const subsNotSaved = (changes: string[]) =>
  `Not saved: ${changes.join(", ")}`;
export const SUB_TEAM_LIST = "Team subs";
export const SUB_SERVER_LIST = "Server list";
export const SUB_WAITLIST = "Waitlist";
export const subMove = (name: string, way: "up" | "down") =>
  `Move ${name} ${way}`;
/** Said after a move, for a screen reader: "Cole, 1st". */
export const subMoved = (name: string, place: number) =>
  `${name}, ${ordinal(place)}`;
export const subRemove = (name: string) => `Remove ${name}`;
export const subAddAs = (name: string, position: string) =>
  `Add ${name} as ${position}`;
export const askingWho = (name: string, until: string) =>
  `Asking ${name} until ${until}`;
export const ASKING_EVERYONE = "Asking everyone";
/** The seat a sub is wanted for, singular and plural: "goalie", "center". */
export const SUB_NOUNS = {
  goalie: ["goalie", "goalies"],
  skater: ["skater", "skaters"],
  C: ["center", "centers"],
  W: ["wing", "wings"],
  D: ["defender", "defenders"],
} as const;
const subNoun = (kind: "skater" | "goalie", position: string | null) =>
  SUB_NOUNS[
    kind === "goalie"
      ? "goalie"
      : position && position in SUB_NOUNS
        ? (position as "C" | "W" | "D")
        : "skater"
  ];
/** "Asked 2 of 4 goalies". */
export const askedOf = (
  asked: number,
  of: number,
  kind: "skater" | "goalie",
  position: string | null,
) => `Asked ${asked} of ${of} ${subNoun(kind, position)[of === 1 ? 0 : 1]}`;
/** "Find sub" or "Find goalie": asking somebody in, whatever the position. "Find player" searches. */
export const findWho = (
  kind: "skater" | "goalie",
  _position?: string | null,
) => (kind === "goalie" ? "Find goalie" : FIND_SUB);
/** Game Day: a game's duties and a player's record. */
export const DUTIES_HEADING = "Duties";
export const dutyHeading = (count: number) =>
  count === 1 ? "Duty" : DUTIES_HEADING;
export const DUTY_OPEN = "Open";
export const DUTY_SKIPPED = "Skipped";
export const DUTY_UNSKIP = "Undo skip";
export const DUTY_NOBODY = "Nobody";
/** Under the name of whoever a duty is with now. */
export const DUTY_HAS_IT = "Has it now";
/** Whoever is given a duty hears of it: "Rae gets a message on Discord". */
export const dutyTold = (who: string) =>
  `${who} ${who === "They" ? "get" : "gets"} a message on Discord`;
export const DUTY_TOLD = `${dutyTold("They")}.`;
/** "3 turns, last Nov 22". */
export const dutyTurnsOf = (turns: number, last?: string | 0 | null) =>
  `${turns ? counted(turns, "turn") : "No turns"}${last ? `, last ${last}` : ""}`;
export const dutyFewest = (who: string) => `${who} has had the fewest turns`;
export const DUTY_SAVING = "Saving…";
export const DUTY_FAILED = "Couldn’t save the duty";
export const DUTY_NO_ONE_IN = "No one is in yet";
export const ANSWERED = "Answered";
export const NO_SHOWS = "No-shows";
export const gamesOf = (count: number, of: number) =>
  `${count} of ${counted(of, "game")}`;

/** Game Day alerts: a failed post and a difference from the league. */
export const POST_RETRYING = "Retrying";
/** What the Game Day screen says of a failed post, beside its Try again button; Discord's own posts say Repost. */
export const POST_FAILED_FACT = "Discord kept failing";
export const POST_NOT_SENT_FACT = "Couldn’t post";
export const POST_RETRIED = "Post sent again";
export const LEAGUE_DECIDED = "Decided";
/** A queued answer while there is no connection; the dock says the same: not saved. */
export const ALERT_NOT_SAVED = "Not saved";
export const LEAGUE_DECIDING = "Deciding";
/** The line under a league change: its value and ours. */
export const leagueChangeNote = (league: string | null, ours: string | null) =>
  league && ours ? `League ${league}. Ours ${ours}` : null;
/** The title of a league change, by what differs. */
export const leagueChangeTitle = (what: string) =>
  `League ${what.toLowerCase()} differs`;

export const appMoved = (app: string, host: string) =>
  `${app} has moved. Add ${host} to your home screen.`;

/** The rules a team plays under, on the dashboard and in Game Day. */
export const RULES_FILE_CHANGED = "League rules file changed";
export const RULES_OPEN_FILE = "Open file";
export const RULES_NONE_FOUND = "No rules found.";
export const RULES_ASK = "Ask the rulebook";
export const RULES_SEARCH_FAILED = "Couldn’t search the rules";
export const RULES_SEARCH_LIMIT =
  "That’s enough questions for now. Try again later.";
export const RULES_EDITED = "Edited";
export const NEEDS_SIGNAL = "Needs a signal";
export const SIGNALS_TITLE = "Signals";
export const HIDE_NAMES = "Hide names";
export const SHOW_NAME = "Show name";
export const rulesPublishTitle = (revision: string) => `Publish ${revision}?`;
/** A rule topic as a heading or chip. */
const topicLabels: Readonly<Record<string, string>> = {
  faceoffs: "Face-offs and restarts",
  rink: "Rink and markings",
  officials: "Officials and records",
  goaltending: "Goaltending",
  checking: "Body contact",
  "stick-fouls": "Stick fouls",
  adaptive: "Adaptive hockey",
  reference: "Rulebook guides",
};
export const ruleTopicName = (topic: string) =>
  topicLabels[topic] ?? `${topic.charAt(0).toUpperCase()}${topic.slice(1)}`;
export const RULES_NEW_VERSION = "New version";
export const RULES_PUBLISH = "Publish";
export const RULES_RESTORE = "Restore";
export const RULES_EDIT = "Edit";
export const RULES_SAVE = "Save";
export const RULES_CLEAR = "Clear";
export const RULES_NONE = "No rules yet.";
export const RULES_FAILED = "Couldn’t do that. Try again.";
export const RULES_FIELD_TITLE = "Title";
export const RULES_FIELD_TEXT = "Text";
export const RULES_FIELD_CITATION = "Citation";
export const RULES_FIELD_PAGE = "Page";
export const RULES_VERSION_ADDED = "Version added.";
export const RULES_SAVED = "Saved.";
export const RULES_RESTORED = "Restored.";
export const RULES_PUBLISHED = "Published.";
export const RULES_PUBLISHED_LOCKED =
  "The published rules don’t change. Start a new version.";
/** The revision a new version starts with. */
export const rulesCopyLabel = (revision: string) => `${revision} (copy)`;
/** Team events in Game Day: the form, the row, the cancel dialog and what each save says. */
export const EVENT_ADD = "Add event";
export const EVENT_EDIT = "Edit event";
export const EVENT_SAVE = SAVE;
export const EVENT_KIND = "Event";
export const EVENT_TITLE_LABEL = "Title";
export const EVENT_PLACE_LABEL = "Place";
export const EVENT_DATE_LABEL = "Date";
export const EVENT_START_LABEL = "Start";
export const EVENT_END_LABEL = "End";
export const EVENT_WHO = "The team sees the title and place.";
export const TEAM_TEXT_REFUSED = "Remove threats or spam before sharing.";
export const EVENT_TITLE_MISSING = "Enter a title.";
export const EVENT_DATE_MISSING = "Enter a date.";
export const EVENT_TIME_MISSING = "Enter a time.";
export const EVENT_END_AFTER = "The end must be after the start.";
export const EVENT_BAD_DATE = "That date doesn’t exist.";
export const EVENT_CANCEL = "Cancel event";
export const EVENT_KEEP = "Keep event";
export const EVENT_NO_MESSAGE = "No one is messaged.";
export const EVENT_CANCELLED_BADGE = "Cancelled";
export const EVENT_ADDED = "Event added.";
export const EVENT_SAVED = "Event saved.";
export const EVENT_CANCEL_DONE = "Event cancelled.";
export const EVENT_TO_SEND = "Sending";
export const eventTimeGap = (day: string) =>
  `That time doesn’t exist on ${day}.`;
export const eventTimeFold = (day: string) =>
  `That time happens twice on ${day}. Choose another.`;
export const eventChanged = (by: string | null) =>
  `${by ?? "Someone"} changed this. Save to keep yours.`;
export const eventCancelledElsewhere = (by: string | null) =>
  `${by ?? "Someone"} cancelled this event.`;
export const eventChangedKeep = (by: string | null) =>
  `${by ?? "Someone"} changed this event. Check it, then keep it again.`;
export const eventChangedCancel = (by: string | null) =>
  `${by ?? "Someone"} changed this event. Check it, then cancel again.`;

/** The season types the Season page offers, and the one name for exempting a player from the playoff minimum. */
export const SEASON_TYPES = [
  { value: "fw", label: "Fall and winter" },
  { value: "summer", label: "Summer" },
] as const;
export const SEASON_TYPE = "Season type";
export const SHORT_FOR_PLAYOFFS = "Playoff minimum";
export const EXEMPT = "Exempt";
export const REMOVE_EXEMPTION = "Remove exemption";
export const SEASON_TYPE_CHANGE = "Who counts as short will change.";
export const MARK_EXEMPT = "Mark exempt";
/** "3 of 5 games" on a player short of the playoff minimum. */
export const gamesOfMinimum = (games: number, minimum: number) =>
  `${games} of ${minimum} ${minimum === 1 ? "game" : "games"}`;
/** What a player short of the playoff minimum still needs. */
export const gamesForPlayoffs = (missing: number) =>
  `${missing} more ${missing === 1 ? "game" : "games"} for the playoffs`;
// Discipline messages: suspension, appeal and penalty alerts and the player's messages.
export const DISC_ADD = "Add suspension";
export const DISC_DISMISS = "Dismiss";
export const DISC_RULE = "The rule";
export const DISC_ALERT_GONE = "Alert not found";
export const DISC_SUSP_GONE = "Suspension not found";
export const DISC_DECIDED = "Already decided";
/** The refusal of an answer to a league change somebody else answered first. */
export const CHANGE_DECIDED = `${DISC_DECIDED}.`;
export const DISC_ALREADY_DISMISSED = "Already dismissed";
export const DISC_ALREADY_SUSPENSION = "Already a suspension";
export const DISC_NOT_DISMISSED = "Not dismissed";
export const DISC_WARNING_GONE = "Warning not found";
export const DISC_WARNING_WITHDRAWN = "This warning is gone";
export const DISC_WARNING_EXPIRED = "This warning has expired";
export const DISC_WARNING_CHANGED =
  "This warning changed. Reload and try again.";
export const DISC_WARNING_CHANGED_HERE = "This warning changed";
export const discWarningDismissed = (name: string) =>
  `Likely suspension dismissed for ${name}`;
export const discWarningRestored = (name: string) =>
  `Likely suspension brought back for ${name}`;
export const DISC_APPEAL_DONE = "Appeal already recorded";
export const DISC_APPEAL_RECORDED = "Appeal recorded";
export const DISC_APPEAL_LATE = "The appeal deadline has passed";
export const DISC_ADDED = "Suspension added";
export const DISC_DISMISSED = "Dismissed";
export const DISC_EXPIRED = "This control expired";
export const DISC_LIKELY = "Suspension likely";
export const DISC_UNTIL_LEAGUE_UP = "Until the league decides";
export const DISC_LENGTH = "Length";
export const DISC_GAMES = "Games";
export const DISC_REASON = "Reason";
export const DISC_TODAY = "Today";
export const DISC_YESTERDAY = "Yesterday";
export const DISC_REASONS = [
  ["league-none", "League ruled none"],
  ["sheet-wrong", "Sheet is wrong"],
  ["other", "Other"],
] as const;
export const discLikelyGames = (n: number, more: boolean) =>
  `likely ${n}${more ? "+" : ""} ${n === 1 && !more ? "game" : "games"}`;
export const DISC_OVERTIME = "Overtime";
export const DISC_PENALTY = "Penalty";
export const DISC_GAME = "Game";
/** Enter result and Edit result: the fields, the refusals and what each answer says; the same in Discord, the dashboard and Game Day. */
export const RESULT_SCORE_RANGE = "Enter a number from 0 to 99.";
export const RESULT_ENDED_IN = "Ended in";
export const RESULT_SAVED = "Result saved.";
/** The page with what film showed of one player. */
export const REVIEWS = "Reviews";
export const RESULT_SAVE = "Save";
export const OPPONENT_FALLBACK = "Opponent";
export const matchupName = (
  team: string,
  game: { kind?: string; opponent: string },
) =>
  game.kind === "practice"
    ? `${team} practice`
    : `${team} vs ${game.opponent.trim() || OPPONENT_FALLBACK}`;
/** The person's games as a file for their calendar. A copy: it does not follow a later move. */
export const DOWNLOAD_CALENDAR = "Download calendar copy";
export const resultChanged = (by: string | null, words: string | null) =>
  `${by ?? "Someone"} changed the result${words ? `: ${words}` : ""}`;

export const goalsChanged = (by: string | null) =>
  `${by ?? "Someone"} changed the goals`;

/** Sync now: the button, what it says while the league is asked, and the answer. */
export const SYNC_NOW = "Sync now";
export const SYNC_CHECKING = "Checking the league for changes";
export const WATCH_HEADING = "Players to look out for";
export const CHOOSE_REASON = "Choose a reason";
/** A source's value for a game's time, rink or locker room, held until a Captain, an Alternate or a manager answers. */
const SCHEDULE_WHAT = {
  time: "time",
  rink: "rink",
  locker_room: "locker room",
} as const;
export type ScheduleField = keyof typeof SCHEDULE_WHAT;
export type ScheduleSource = "league" | "rink";
export const scheduleTitle = (field: ScheduleField) =>
  `Game ${SCHEDULE_WHAT[field]} differs`;
const SCHEDULE_SOURCE = { league: "League", rink: "Rink schedule" } as const;
export const scheduleOurs = (text: string) => `Game has ${text}`;
export const scheduleSays = (source: ScheduleSource, text: string) =>
  `${SCHEDULE_SOURCE[source]} says ${text}`;
export const SCHEDULE_PAST_SHORT = "That time has passed";
export const scheduleUsed = (
  name: string,
  source: ScheduleSource,
  text: string,
) =>
  `${name} used the ${source === "rink" ? "rink schedule" : "league"}: ${text}`;
export const scheduleKept = (name: string, text: string) =>
  `${name} kept ${text}`;
export const scheduleAuto = (source: ScheduleSource, text: string) =>
  `Nobody answered, so the game now has ${text} from the ${source === "rink" ? "rink schedule" : "league"}`;
export const SCHEDULE_EXPIRED =
  "Closed: that time passed before anyone answered";
export const SCHEDULE_CLOSED = "Closed: nothing is left to decide";
/** Who answered, when their name is not known: by the role kept with the answer. */
export const answeredBy = (role: unknown) =>
  role === "manager"
    ? "A manager"
    : role === "captain"
      ? "A Captain"
      : "Someone on the team";

export const SIGN_IN_METHODS_HEADING = "Sign-in methods";
export const SWITCH_SERVER = "Switch server";
export const SIGN_OUT_EVERYWHERE = "Sign out everywhere";
export const signOutEverywhereTitle = (name: string) =>
  `Sign ${name} out everywhere?`;
export const SIGN_OUT_EVERYWHERE_BODY =
  "They’ll need to sign in again on every device.";
export const signedOutEverywhere = (name: string) =>
  `${name} is signed out everywhere.`;
export const ACCOUNTS_HEADING = "Accounts";
export const NO_MATCHING_ACCOUNTS = "No matching accounts.";

/** The words of the emails. src/accounts/mail.ts puts them together. */
export const MAIL_CODE_LABEL = "Your code is";
export const mailCode = (code: string) => `${MAIL_CODE_LABEL} ${code}.`;
export const MAIL_IGNORE = "If you didn’t ask, ignore this email.";
export const MAIL_SIGN_IN_SUBJECT = "Sign in to Sharpen";
export const MAIL_SIGN_IN_LINK = "Sign in";
export const MAIL_SIGN_IN_LINK_BEFORE = "Or sign in with this link:";
export const MAIL_SIGN_IN_EXPIRY =
  "The code and link work once, for 10 minutes, where you asked for them.";
export const mailAppSubject = (name: string) => `Your ${name} sign-in code`;
export const mailAppHeading = (name: string) => `Sign in to ${name}`;
export const mailAppExpiry = (name: string) =>
  `Enter it in ${name} within 10 minutes. It works once.`;
export const MAIL_APP_IGNORE =
  "If you didn’t ask for a code, ignore this email.";
export const MAIL_APP_SIGN_IN_HELP = "Sign-in help";
export const MAIL_NOT_LINKED_SUBJECT = "This email isn’t on a Sharpen account";
export const MAIL_NOT_LINKED_WHY =
  "Someone asked to sign in to Sharpen with this email.";
export const MAIL_ADD_LINK = "Add this email";
export const MAIL_NOT_LINKED_LINK_BEFORE =
  "To add it to your account, open this link and sign in with Discord:";
export const MAIL_NOT_LINKED_EXPIRY =
  "The link works once, for 10 minutes, where you asked for it.";
export const MAIL_APP_NOT_LINKED_BEFORE = "To add it:";
export const MAIL_APP_NOT_LINKED_STEPS = [
  "Go back to the app and sign in with Discord.",
  "Open My account, then Account.",
  `Under ${SIGN_IN_METHODS_HEADING}, add this email.`,
] as const;
export const MAIL_ADD_SUBJECT = "Add this email to Sharpen";
export const MAIL_ADD_LINK_BEFORE = "Or add it with this link:";
export const MAIL_ADD_EXPIRY =
  "The code and link work once, for 10 minutes, while you’re signed in to Sharpen.";
export const MAIL_REMOVED_SUBJECT = "Email removed from Sharpen";
export const MAIL_REMOVED_HEADING = "Email removed";
export const MAIL_REMOVED_EFFECT =
  "This email can no longer sign in to your Sharpen account.";
export const MAIL_REMOVED_HELP = `If you didn’t remove it, sign in with Discord and check ${SIGN_IN_METHODS_HEADING} in your account.`;

export const EMAIL_LABEL = "Email";
export const CODE_LABEL = "Code";
/** The sentence around the address, so a long address can shorten without breaking the sentence. */
export const CODE_SENT_BEFORE = "Check ";
export const CODE_SENT_AFTER = " for a code.";
/** Before the address on the sign-in page itself. */
export const CODE_SENT_TO = "Sent to";
/** The same line after Send again, for every address alike. */
export const CODE_SENT_AGAIN = "New code sent to";
/** The word between the sign-in buttons and the email field. */
export const SIGN_IN_OR = "or";
export const USE_ANOTHER_EMAIL = "Use another email";
export const USE_ANOTHER_WAY = "Use another way";
export const PASSWORD_LABEL = "Password";
export const PASSWORD_WRONG = "Incorrect email or password.";
export const linkContinueTitle = (app: string) => `Sign in to ${app}`;
export const LINK_IN_APP = "Enter the code in the app";
export const LINK_ELSEWHERE = "Enter the code on the device you started on";
export const UNKNOWN_EMAIL_HEADING = "This email isn’t on a Sharpen account";
export const LINK_WITH_DISCORD = "Link with Discord";
export const linkEmailTitle = (address: string, name: string) =>
  `Add ${address} to ${name}?`;
export const providerNotLinked = (label: string) =>
  `This ${label} account isn’t linked yet`;
export const linkProviderTitle = (label: string, name: string) =>
  `Add ${label} to ${name}?`;
export const PROVIDER_TAKEN = "This sign-in is on another account";
export const PROVIDER_ALREADY = "Your account already has this sign-in";
export const linkPhoneTitle = (label: string) => `Add ${label}?`;
export const LINK_CANCEL = "Cancel";
// Sign-in page, link pages and sign-in methods.
export const EMAIL_INVALID = "Enter an email address.";
export const CODE_WRONG = "That code didn’t work. Check it.";
export const CODE_EXPIRED = "That code has expired.";
export const CODE_TRIES = "Too many tries. Get a new code.";
export const GET_NEW_CODE = "Get a new code";
export const EMAIL_LIMITED = "Too many tries. Wait a few minutes.";
export const LINK_EXPIRED = "This link has expired";
export const SIGN_IN = "Sign in";
export const SIGN_IN_AGAIN = "Sign in again";
export const PAGE_OUT_OF_DATE = "This page is out of date";
export const RELOAD = "Reload";
export const BACK_TO_ACCOUNT = "Back to account";
/** An app's sheet that has nothing left to finish. */
export const CLOSE_AND_RETRY = "Close this and sign in again in the app.";
/** In an app's sheet an unknown Apple or Google account cannot be linked on the spot. */
export const linkInAccount = (label: string) =>
  `Sign in with Discord, then link ${label} in Account.`;
export const SIGN_IN_HERE = "Sign in here";
export const CONTINUE = "Continue";
export const EMAIL_TAKEN = "This email is on another account";
export const EMAIL_ALREADY = "Your account already has an email";
export const addContinue = (address: string) => `Add ${address}`;
export const ADD_ELSEWHERE = "Enter the code where you added this email";
export const ADD = "Add";
export const CHANGE_NEEDS_DISCORD = "Sign in with Discord to change these.";
export const CANNOT_REMOVE = "This method can’t be removed.";

// Operator remove of a sign-in method (platform account screen).
export const REMOVE = "Remove";
export const removeMethodTitle = (label: string, name: string) =>
  `Remove ${label} from ${name}?`;
export const REMOVE_METHOD_BODY = "They can no longer sign in with it.";
export const methodRemoved = (label: string, name: string) =>
  `${label} removed from ${name}.`;
export const AUDIT_REMOVED_METHOD = "Removed a sign-in method";
export const METHODS_WHO_SEES =
  "Your server’s administrators see which methods you use, not your email address.";
export const ADD_EMAIL = "Add email";
export const SEND_CODE = "Send code";
export const SEND_AGAIN = "Send again";
export const EMAIL_ADDED = "Email added.";
export const REMOVE_EMAIL_TITLE = "Remove email?";
/** What removing any way to sign in means. */
export const REMOVE_BODY = "You can’t sign in this way until you add it again.";
export const removeProviderBody = (_label: string) => REMOVE_BODY;
export const REMOVE_EMAIL_BODY = [
  "You can’t sign in with ",
  " until you add it again.",
] as const;
export const EMAIL_REMOVED = "Email removed.";
export const removeProviderTitle = (label: string) => `Remove ${label}?`;
export const providerRemoved = (label: string) => `${label} removed.`;
/** A channel chosen by someone who does not manage the server and cannot post there. */
export const CHANNEL_MEMBER_REFUSED = "Choose a channel you can post in.";
export const CLOSE = "Close";
export const OPEN_WHERE_ASKED = "Open the link where you asked to sign in.";

/** The names round the next post shown beside what sets it. */
export const POST_EXAMPLE = {
  title: "The post",
  look: "See the message",
  name: "Example of the post",
  out: "Goes out",
  sample: "Example",
};

/** A won game, as the wins screens and a cup's band say it. */
export const wonScore = (score: string) => `Won ${score}`;

/** A search box says what it finds, in the words of "Find anything". */
export const FIND_SERVER = "Find a server";
export const FIND_ACCOUNT = "Find an account";
export const FIND_ACTION = "Find an action";
export const FIND_ROLE = "Find a role";
export const FIND_RULE = "Find a rule";
export const FIND_CHANNEL = "Find a channel";

/** Where a person is known from, as each sign is named. */
export const KNOWN_DISCORD = "In Discord";
export const KNOWN_LEAGUE = "In the league";
export const NOT_LINKED = "Not linked";

export const cancelReservationTitle = (name: string) =>
  `Cancel ${name}’s reservation?`;
export const cancelReservationLines = (name: string, day: string) => [
  `The slot on ${day}. Anybody can take it.`,
  `${name} gets a message.`,
];
export const reservationCancelled = (name: string, day: string) =>
  `${day} cancelled. Told ${name}`;

/** Ask to join a team. One refusal for everything a caller may not do. */
export const JOIN_ASK_REFUSAL = "You can’t ask this team.";
export const JOIN_LIMIT_REFUSAL = "Try again tomorrow.";
export const JOIN_ANSWER_REFUSAL = "You can’t answer this.";
export const JOIN_ROSTER_REFUSAL = "That roster name is taken.";
export const JOIN_ACCEPT = "Accept";
export const JOIN_DECLINE = "Say no";
export const JOIN_HEADING = "Asked to join";
export const JOIN_NO_NAME = "No roster name";
export const JOIN_ASK = "Ask to join";
export const JOIN_ASK_TEAM = "Ask to join a team";
export const NO_TEAM_YET = "No team yet";
export const PICK_TEAM = "Pick a team";
export const JOIN_TAKE_BACK = "Take it back";
export const JOIN_ASKED = "Asked";
export const JOIN_DECIDES = "A Captain or Alternate decides";
/** A team that said no can be asked again after `JOIN_PAUSE`. */
export const JOIN_AGAIN = "Ask again two weeks after the answer";
export const JOIN_NOT_ACCEPTED = "Not accepted";
export const JOIN_ENDED = {
  accepted: "Accepted",
  "not-accepted": JOIN_NOT_ACCEPTED,
  "taken-back": "Taken back",
  "run-out": "Run out",
  "on-team": "Already on the team",
} as const;
// The error pages: one scene, one set of words, on every host. The title stands on two lines.
export type SceneName =
  | "missing"
  | "broke"
  | "unread"
  | "down"
  | "limited"
  | "update"
  | "offline"
  | "denied"
  | "label"
  | "expired"
  | "again"
  | "link"
  | "old";
export type SceneWords = {
  title: readonly [string, string];
  line: string;
  action: string;
  press: string; // what a press on the picture does
};
const DUST_OFF = "Blow the dust off";
export const SCENES: Record<
  Exclude<SceneName, "old" | "again" | "link">,
  SceneWords
> = {
  missing: {
    title: ["Page not", "found"],
    line: "Wide of the net.",
    action: "My apps",
    press: "Shoot again",
  },
  broke: {
    title: ["This page", "broke"],
    line: "The stick went with it.",
    action: "Try again",
    press: "Tape the stick",
  },
  unread: {
    title: ["Couldn’t", "load"],
    line: "",
    action: "Try again",
    press: "Put the cage on",
  },
  down: {
    title: ["Sharpen", "is down"],
    line: "Stalled halfway up the ice.",
    action: "Try again",
    press: "Kick the machine",
  },
  limited: {
    title: ["Too many", "tries"],
    line: "Next try in 0:24",
    action: "Try again",
    press: "Knock the tower",
  },
  update: {
    title: ["Just", "updated"],
    line: "A fresh sheet. One moment.",
    action: "Reload",
    press: "Flood it again",
  },
  offline: {
    title: ["No", "signal"],
    line: "Nothing saved for this page.",
    action: "Try again",
    press: "Thump the scoreboard",
  },
  denied: {
    title: ["No", "access"],
    line: "This door opens for another role.",
    action: "My apps",
    press: "Try the door",
  },
  label: {
    title: ["Unknown", "label"],
    line: "This one didn’t stick.",
    action: "Scan again",
    press: "Slap it back on",
  },
  expired: {
    title: ["This link", "expired"],
    line: "The horn has gone.",
    action: "Sign in",
    press: "Sound the horn",
  },
};
/** Each failed sign-in step has its own drawing: the lock, the old film and the seam that tears. */
export const SIGN_IN_AGAIN_SCENE: SceneWords = {
  title: ["Sign in", "again"],
  line: "",
  action: SIGN_IN,
  press: "Try the key",
};
export const OUT_OF_DATE_SCENE: SceneWords = {
  title: ["This page is", "out of date"],
  line: "",
  action: RELOAD,
  press: DUST_OFF,
};
export const linkFailedScene = (label: string): SceneWords => ({
  title: ["Couldn’t", `link ${label}`],
  line: "",
  action: BACK_TO_ACCOUNT,
  press: "Sew it again",
});
// A part of a page that the server did not answer, on its card.
export const PART_DOWN: SceneWords = {
  ...SCENES.broke,
  title: ["Didn’t", "load"],
};
export const oldScene = (app: string): SceneWords => ({
  title: [`${app} is`, "out of date"],
  line: "Old-time hockey.",
  action: `Update ${app}`,
  press: DUST_OFF,
});
// public/scenes.js writes the same two lines as the time runs out.
export const nextTry = (seconds: number) =>
  seconds > 0
    ? `Next try in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
    : "Go ahead.";
export const SCAN_STICKER = "Sharpeners scan this sticker.";

/** A read that failed, by what it was to bring. */
export const couldntLoad = (what: string) => `Couldn’t load ${what}`;
export const COULDNT_SAVE = "Couldn’t save";

/** Front Office: many sessions at once, from pasted lines or a file. */
export const ADD_SESSIONS_FROM_FILE = "Add sessions from a file";
/** How a logged session went, by the number the log keeps. */
export const HOW_IT_WENT = "How it went";
export const FEELS = {
  3: "Got it",
  2: "Getting there",
  1: "Ask me again next week",
} as const;
export const ONLY_YOU_SEE_IT = "Only you see it";
/** The longest note a logged session keeps. */
export const LOG_NOTE_MAX = 300;
export const NOTE_NEXT = "Note for next time";
export const NOTE_OFFLINE = "No signal. Try again.";

/** A Captain's game in Discord. */
/** How many will come to a game: the Captain's message and the ask for a skater. */
export const willComeWords = (will: number, day?: string) =>
  `About ${will} will come${day ? ` ${day}` : ""}`;
export const captainWords = {
  otherNames: (count: number) => `The next ${count} names`,
  firstNames: (count: number) => `The first ${count} names`,
  netsFull: (max: number) =>
    max === 1
      ? "The net is taken"
      : max === 2
        ? "Both goalies are set"
        : `All ${max} goalie spots are taken`,
  haveNets: (names: string, count: number, day: string) =>
    `${names} ${count === 1 ? "has the net" : "have the nets"} on ${day}`,
  takeTitle: (who: string, when: string) => `${who}’s answer for ${when}`,
  takeAnswer: "Answer",
  late: "Late",
  takeAbout: (who: string) => `${who} gets a line that you did this`,
  subs: (day: string) => `Subs for ${day}`,
  /** The line under it names the silent. A phone's notification has room for one of the two. */
  head: (count: number, day: string, silent: number, waiting = 0) =>
    `${count} in for ${day}${waiting ? `, ${waiting} on the waitlist` : silent ? `. ${silent} ${silent === 1 ? "has" : "have"} not answered` : ""}`,
  cancelled: (day: string) => `${day} is cancelled`,
  silent: NO_REPLY,
  unreachable: (who: string) => `${who} cannot be reached here`,
  call: (who: string, phone: string) =>
    `${who} cannot be reached here. Call ${phone}?`,
  goalies: (count: number) =>
    count ? `${count} ${count === 1 ? "goalie" : "goalies"} in` : "No goalie",
  remind: (count: number) =>
    count === 1 ? "Send a reminder" : `Remind all ${count}`,
  remindOne: "Send a reminder",
  already: "Already reminded",
  answerFor: "Answer for somebody",
  one: (who: string, answer: string, day: string) =>
    answer === NO_REPLY
      ? `${who} has not answered for ${day}`
      : `${who} is ${answer} for ${day}`,
  answered: (who: string, changed: boolean, word: string, day: string) =>
    `${who} ${changed ? "is" : "is already"} ${word.toLowerCase()} on ${day}`,
  changed: "The reason changed. In anyway?",
  issue: (who: string, kind?: string) =>
    kind === "suspended"
      ? `${who} is suspended`
      : `${who} is not on the league’s roster`,
  ask: (who: string, kind?: string) =>
    `${captainWords.issue(who, kind)}. In anyway?`,
  forfeit: "Counts as a forfeit if the league checks",
  markIn: (who: string) => `Mark ${who} in`,
  leaveOut: (who: string) => `Leave ${who} out`,
  seasonNotStarted: "Season not started",
  quiet: "Not sent. Quiet hours, and the game is too close to wait",
  nobody: "Nobody to remind",
  held: (time: string) => `Reminder held until ${time}`,
  reminded: (who: string[]) =>
    who.length === 2
      ? `${who.join(" and ")} are reminded`
      : who.length === 1
        ? `${who[0]} is reminded`
        : `${who.length} players are reminded`,
};

/** A game's lines, as its Captain reads and changes them in Discord. */
export const lineWords = {
  ready: (day: string) => `The lines for ${day} are ready to send`,
  nobody: (day: string) => `Nobody is in for ${day} yet`,
  sent: (day: string, where: string) =>
    `The lines for ${day} ${where ? `are in ${where}` : "are sent"}`,
  closed: (day: string) => `The lines for ${day}`,
  unsent: (count: number) =>
    count === 1 ? "1 change is not sent" : `${count} changes are not sent`,
  unapproved: (who: string) =>
    `${who} is not approved yet. Send the lines anyway?`,
  open: (count: number) => `${count} things open. Send the lines anyway?`,
  anyway: "Send the lines anyway?",
  approval: "The league approves a sub before the game",
  approve: (who: string) => `Approve ${who}`,
  rebuild: (swaps: number) =>
    `Rebuild the lines?${swaps ? ` Your ${swaps === 1 ? "swap is" : `${swaps} swaps are`} lost` : ""}`,
  send: "Send the lines",
  sendChanges: "Send the changes",
  posts: (where: string) => `Posts in ${where}`,
  tells: "Players who moved get a message",
  defense: "Defense",
  goalie: "Goalie",
  backup: "Backup goalie",
  spare: "Spare",
  scratch: "Not playing",
  unplaced: "Not placed",
  openSpot: "Open",
  second: "Second choice",
  on: (who: string, position: string) => `${who} on ${position}`,
  swapTitle: "Swap two",
  take: "Take",
  swapWith: "Swap with",
  swapped: (one: string, two: string) => `${one} and ${two} are swapped`,
  moved: (who: string, where: string) => `${who} moved to ${where}`,
  out: (who: string) => `${who} is not playing`,
  pick: "Choose two different places",
  onLines: "One of the two has to be on the lines",
  takenOut: (who: string) => `${who} taken out`,
  delivered: "The lines are sent",
  updated: "The changes are sent",
  same: "Already sent",
  rebuilt: "The lines are rebuilt",
  changedBy: (who?: string) =>
    who ? `${who} changed the lines` : "The lines changed",
  approved: (who: string) => `${who} is approved`,
  approveTitle: (who: string) => `Approve ${who}`,
  approveAny: "Approve a sub",
  forSeason: "The rest of the season",
  player: "Player",
  approveFor: "For",
  note: "Note",
  noteHint: "Who at the league said yes",
  noteSeen: "Captains, Alternates and managers see it",
  tooMany: (count: number, limit: number, day: string) =>
    `${count} on the sheet for ${day}, the league takes ${limit}. Who sits?`,
  sit: "Pick who sits",
  sub: "Sub",
};

/** The players of a team in Discord. */
export const PLAYERS_WORDS = {
  onTeam: (count: number) => `${count} on the team`,
  pick: "Pick a player",
  addAnyway: ADD_ANYWAY,
  name: PLAYER_NAME_LABEL,
  number: "Number",
  plays: "Plays",
  positions: [
    ["C", POSITION_NAMES.C],
    ["W", POSITION_NAMES.W],
    ["D", POSITION_NAMES.D],
    ["G", "Goalie"],
  ] as const,
  forward: "forward",
  defense: "defense",
  goalie: "goalie",
  suspended: "suspended",
  new: "new",
  all: "All players",
  added: (name: string, number: string) =>
    number ? `${name}, ${number}, is on the team` : `${name} is on the team`,
  takeOff: "Take off the team",
  keep: (name: string) => `Keep ${name}`,
  askOff: (name: string, games: number) =>
    `Take ${name} off the team?${games ? ` ${games} ${games === 1 ? "game stays" : "games stay"} in the stats` : ""}`,
  spotOpens: (when: string) => `In on ${when}. That spot opens`,
};

/** Under a Captain's question in the team's channel. */
export const QUESTION_SEEN = "Everyone in this channel sees your answer";

/** The score of a game and who was there, to its Captain. */
export const SCORE_WORDS = {
  enter: "Enter the score",
  change: "Change the score",
  seatOnly: CA_ONLY,
  league: (score: string) =>
    `The league’s score is in: ${score}. Nothing was saved`,
  entered: (who: string, score: string) =>
    `${who} entered ${score} while you typed. Nothing was saved`,
  kept: (score: string) => `Your ${score} is kept`,
  saved: (score: string) => `${score} is in`,
  notStarted: "The game has not started",
  were: (n: number, day: string) =>
    `${n} ${n === 1 ? "was" : "were"} there on ${day}`,
  wereAll: (n: number, day: string) =>
    n === 1
      ? `1 was in on ${day}. Were they there?`
      : `${n} were in on ${day}. Were all ${n} there?`,
  who: (day: string) => `Who was there on ${day}?`,
  allThere: (n: number) =>
    n === 1 ? "They were there" : `All ${n} were there`,
  confirm: "Confirm attendance",
  unofficial: UNOFFICIAL,
  fromLeague: "from the league",
  noScore: "Not entered",
  noMvp: "Not picked",
  pickMvp: "Pick the MVP",
  mvpSaved: "MVP saved",
  mvpTaken: (by: string, who: string) => `${by} just made ${who} MVP`,
  mvpCleared: (by: string) => `${by} just cleared the MVP`,
  missing: "Somebody was missing",
  fixRoll: "Change who was there",
  gone: "Did not come",
  extra: "Came without being in",
  why: "Did they say so?",
  whoSees: "Captains, Alternates and managers see it",
  rollSaved: "Attendance saved",
} as const;

/** The league's sheet against ours, to the Captain. */
export const SHEET_WORDS = {
  ask: (team: string, n: number, day: string) =>
    `${team}: the league changed ${n === 1 ? "1 line" : `${n} lines`} of the sheet for ${day}`,
  take: (n: number) => (n === 1 ? "Take it" : `Take all ${n}`),
  open: "Open the sheet",
  keep: "Keep our numbers",
  goal: (period: string, clock: string) =>
    `Goal, ${period === "OT" ? "overtime" : `period ${period}`} ${clock}`,
  tally: (goals: number, assists: number, minutes: number) => [
    `${goals} ${goals === 1 ? "goal" : "goals"}`,
    `${assists} ${assists === 1 ? "assist" : "assists"}`,
    `${minutes} penalty ${minutes === 1 ? "minute" : "minutes"}`,
  ],
  from: (scorer: string, assists: string) => `${scorer} from ${assists}`,
  against: (n: number) => `${n} against`,
  in: "on the sheet",
  was: (now: string | undefined, before: string | undefined) =>
    now === undefined
      ? `taken off, was ${before}`
      : before === undefined
        ? `${now}, added`
        : `${now}, was ${before}`,
  taken: "The league’s sheet is in",
  stays: "Our sheet stays",
  answered: (who: string, took: boolean) =>
    `${who} ${took ? "took the league’s sheet" : "kept our sheet"}`,
} as const;

// Suspension messages in Discord, to the player and to the team's Captains. A team name leads where there is one.
export const suspTeamLead = (team: string | undefined, said: string) =>
  team
    ? `${team}: ${said}`
    : `${said.slice(0, 1).toUpperCase()}${said.slice(1)}`;
const suspFor = (games: number | null) =>
  games === null
    ? "until the league decides"
    : `for ${games} ${games === 1 ? "game" : "games"}`;
export const suspYouAre = (games: number | null) =>
  `you are suspended ${suspFor(games)}`;
export const suspIs = (who: string, games: number | null, day?: string) =>
  `${who} is suspended ${suspFor(games)}${day ? ` and on ${day}’s lines` : ""}`;
export const suspLeaguePosted = (day: string) => `The league posted it ${day}`;
export const suspCaptainAdded = (day: string) => `A Captain added it ${day}`;
export const SUSP_YOU_SIT = "You sit out";
export const SUSP_APPEAL_BY = "Appeal by";
export const SUSP_STILL_YOURS = "Still yours";
export const suspPractice = (day: string) => `practice ${day}`;
export const SUSP_BACK_ON = "Back on";
export const SUSP_OUT = "Out";
export const SUSP_FOR = "For";
export const suspAppealNoted = "your appeal is noted";
export const suspStands = (seen: string, many: boolean) =>
  `The suspension stands until the league decides${seen ? `. ${seen} ${many ? "see" : "sees"} that you sent one` : ""}`;
export const SUSP_YOURS_OVER = "your suspension is over";
export const suspYoursLifted = (day: string | undefined) =>
  `your suspension is lifted${day ? `. You can play ${day}` : ""}`;
export const suspInOrOut = (game: string) => `${game}. In or out?`;
export const suspComing = (n: number) => `${n} in`;
export const suspMayMiss = (who: string, day: string | undefined) =>
  `${who} may miss ${day ?? "a game"}. Has the league decided?`;
export const SUSP_NOTHING_POSTED = "The league has not posted anything";
export const suspAppealDue = (who: string, day: string) =>
  `${who}’s appeal is due ${day}. Has it gone out?`;
export const suspPlayed = (who: string, day: string) =>
  `${who} played on ${day} while suspended`;
export const SUSP_MAY_LOSE = "The league may count it as a loss";
export const SUSP_LEFT = "Left to serve";
export const suspNoMatch = (minutes: number | null, who: string | null) =>
  `${minutes ? `${minutes} ${minutes === 1 ? "minute" : "minutes"}` : "a penalty"} on ${who ?? "a player the sheet does not name"}${who ? ", and nobody here matches" : ""}`;
export const suspToCheck = (who: string) => `${who} has a penalty to check`;
export const suspPenaltyAt = (
  what: string,
  period: string,
  clock: string,
  game: string,
) => [what, period, clock, game].filter(Boolean).join(", ");
export const suspIsOut = (who: string) => `${who} is out`;
export const SUSP_BY_GAMES = "For a number of games";
export const SUSP_BY_LEAGUE = "Until the league decides";
export const SUSP_DECIDED_ON = "Decided on";
export const suspPutAway = (who: string) => `${who} is not suspended`;
export const suspWhyPlays = (who: string) => `Why does ${who} play?`;
/** The dashboard's reasons (DISC_REASONS), as the Discord form asks them. */
export const SUSP_AWAY = [
  ["league-none", "The league let it go"],
  ["sheet-wrong", "The game sheet is wrong"],
  ["other", "Something else"],
] as const;
export const SUSP_OUT_OF_LINES = "Out of the lines";
export const SUSP_NOT_ON_LINES = "Not on the lines any more";
export const SUSP_LINES_UNSENT = "The new lines are not sent yet";

/** The league's news to a Captain. */
export const leagueSays = (
  source: "league" | "rink",
  theirs: string,
  ours: string,
) =>
  `the ${source === "rink" ? "rink" : "league"} has ${theirs}, we have ${ours}. Which one?`;
export const takeValue = (value: string) => `Use ${value}`;
export const keepValue = (value: string) => `Keep ${value}`;
export const leagueMoved = (
  source: "league" | "rink",
  games: number,
  moved: boolean,
) =>
  `the ${source === "rink" ? "rink" : "league"} ${moved ? "moved" : "changed"} ${games === 1 ? "1 game" : `${games} games`}. Take the new ${moved ? "times" : "ones"}?`;
export const leagueWas = (theirs: string, ours: string, past: boolean) =>
  `${theirs}, was ${ours}${past ? ". That time has passed" : ""}`;
export const keepOursOn = (day: string) => `Keep ${day}`;
export const takeAll = (count: number) =>
  count === 1 ? "Take it" : `Take all ${count}`;
export const LEAGUE_ANSWERED = "The league’s changes";

/** A forum channel, where it is picked. */
export const FORUM_KIND = "Forum";
export const FORUM_POSTS = "Each game gets its own post";

/** Another server's game at the same hour. Never which. */
export const YES_ELSEWHERE = "You said yes to another game then";

/** The rest of a long list of changes, each named. */
export const andMore = (lines: readonly string[]) =>
  `and ${lines.length} more\n${lines.join("\n")}`;
export const timesRefused = (count: number) =>
  count === 1
    ? "1 new time could not be used"
    : `${count} new times could not be used`;

/** After "The" or "the": who gets the spots when several are asked at once. */
export const firstYes = (places: number) =>
  places > 1
    ? `first ${["two", "three"][places - 2] ?? places} yeses play`
    : "first yes plays";

/** Who reads a team's channel beyond the team, by roles; null when nobody else does. */
export function readsToo(channel: string, everyone: boolean, others: string[]) {
  if (everyone) return `Everyone can read #${channel}`;
  if (!others.length) return null;
  const roles = new Intl.ListFormat("en-US").format(others.map((r) => `@${r}`));
  return `${roles} can read #${channel} too`;
}
export const cantRing = (role: string) => `@${role} can’t be rung yet`;
export const ringFix = (role: string) =>
  `Server Settings, Roles, ${role}: Allow anyone to @mention this role`;
export const CHECK_AGAIN = "Check again";
export const ALLOW_IN_DISCORD = "Allow in Discord";
export const CHECK_AGAIN_FAILED = "Couldn’t check again";

/** What the film machine may read, on its page and in the operator's audit. */
export const FILM_WORK = {
  all: "All",
  games: "Games only",
  none: "Nothing",
} as const;

/** Which networks new film jobs take, on the film page and in the operator's audit. */
export const NETWORKS_WORD = {
  itself: "By themselves",
  released: "Released only",
} as const;

/** What a network reads, on the film page. */
export const NETWORK_PART = { numbers: "Numbers", puck: "Puck" } as const;

/** The network a release carries failed twice in a row, after the part's name. */
export const NETWORK_RELEASED_FAILING = "released network failing";

/** Why a new network did worse than the one before it. */
export const NETWORK_WORSE = {
  answered: "fewer sure numbers",
  sure: "fewer sure numbers",
  offRoster: "more off the roster",
  agree: "agrees less",
  open: "more left open",
  seen: "puck seen less",
  tooFast: "puck too fast",
  twoPlaces: "puck in two places",
  outside: "puck off the ice",
  hidden: "puck hidden more",
  better: "too few games better",
  fall: "one game much worse",
  longer: "too slow",
  complete: "games not read whole",
  ran: "didn’t run",
  form: "no graphics form",
  again: "already tried",
  stuck: "stuck too long",
} as const;

/** Why it missed its exam, where that is said another way. */
export const NETWORK_MISSED = {
  answered: "too few answered",
  sure: "not sure enough",
  offRoster: "off the roster",
  agree: "agrees too little",
  open: "too much left open",
} as const;

/** What more games are needed for. */
export const NETWORK_GAMES = {
  teach: "teaching",
  choose: "choosing",
  exam: "the exam",
  trial: "the trial",
  watch: "the watch",
} as const;

/** What a scouting report says of a whole team, read from film. */
export const SCOUT_FIGURES = {
  shift: "Shift length",
  gap: "Forwards to defense",
  length: "Up and down the ice",
  width: "Side to side",
  faceoffs: "Faceoffs taken",
} as const;

/** How strong a team is and what it does well or badly, from the division's scores. */
export const STRENGTH = {
  heading: "Strengths and weaknesses",
  stronger: "Stronger so far",
  even: "About even",
  weaker: "Weaker so far",
  margins: (theirs: string, ours: string) =>
    `${theirs} goals a game, ours ${ours}`,
  goals: (n: string) => `${n} a game`,
  minutes: (n: string) => `${n} min a game`,
  usual: (n: string) => `usual ${n}`,
  rows: {
    goalsFor: {
      high: { they: "They score a lot", we: "We score a lot" },
      low: { they: "They score little", we: "We score little" },
    },
    goalsAgainst: {
      high: { they: "They give up goals", we: "We give up goals" },
      low: { they: "Hard to score on", we: "Hard to score on" },
    },
    penaltyMinutes: {
      high: { they: "They take penalties", we: "We take penalties" },
      low: { they: "They stay out of the box", we: "We stay out of the box" },
    },
  },
} as const;

/** The platform's page of what people rate about Hone+. */
export const RATINGS_HEADING = "Ratings";
export const RATING_TOPICS: Record<Theme, string> = {
  wrong_person: "Wrong player",
  wrong_fact: "Wrong facts",
  wrong_side: "Wrong side",
  wrong_moment: "Wrong moment",
  unclear: "Unclear",
  known: "Already known",
  repeated: "Repeated",
  level: "Wrong level",
  setting: "Not possible for them",
  disagree: "Disagreed",
  missing: "Something missing",
  tone: "Harsh tone",
  helpful: "Helpful",
  other: "Not about the advice",
};
/** The chip for comments that no topic was given to yet. */
export const NOT_READ = "Not read";
export const notReadSince = (day: string) => `Not read since ${day}`;
export const notShown = (count: number) =>
  `${count.toLocaleString("en-US")} not shown`;
export const IDEA_VERDICTS = {
  help: "Would help",
  not: "Would not help",
  unsure: "Unsure",
} as const;
export const IDEAS_NOTE = "A model’s opinion, not tested";
/** Why a thumb went down, on the thumbs and on the operator's page. */
export const RATING_REASONS = {
  notMe: "Not me",
  didntHappen: "Didn’t happen",
  notUseful: "Not useful",
  wrongTeam: "Wrong team",
  wrongPosition: "Wrong position",
} as const;
