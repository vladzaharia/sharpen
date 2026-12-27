import type { IceListing } from "../stick-puck/ice-times";
import type { GameAnnouncement } from "../team/announcements";
import type { OwnDiscipline } from "../team/discipline-own";
import type { EventGame } from "../team/events";
import type { PlayerKind, Ranking, SkaterPosition } from "../team/positions";
import type { TeamRoom } from "../team/rink/room";
import type { RuleGroup, RuleLink } from "../team/rules/catalogue";
import type { RuleFacts } from "../team/rules/facts";
import type { RuleTopic } from "../team/rules/seed/types";
import type { GoalAgainst, GoalRow } from "../team/scoring";
import type { goalsView } from "../team/season-goals-store";
import type { WhosIn } from "../team/whos-in";
import type { Membership } from "./registration";

/**
 * What the Player app reads. Flat and render-ready: times are epoch seconds with the game's own time zone,
 * and words that must match Discord arrive already worded. The app is the same for everyone: a Captain or Alternate
 * gets a player's payload plus one top-level `gameDay: true` (on a game view, only when they lead that game's team),
 * and nothing else. Only `me` carries a phone number, and only the reader's own.
 */

/** Only ever `true`, and only present for a Captain or Alternate: the link to Game Day. */
export type GameDayFlag = { gameDay?: true };

export type PlayerTeam = { id: string; name: string };

export type GameState =
  "scheduled" | "started" | "final" | "cancelled" | "postponed";

/** What the hero shows, set by the clock in the game's time zone. */
export type HeroStage = "far" | "week" | "day" | "started" | "final";

export type MyAnswer = {
  status: "in" | "maybe" | "out";
  late: boolean;
  /** When and how late I said I am running; null when I have not. `minutes` is 5, 10, 15, 20 or 30 (30 or more), or null when not said. */
  runningLate: { at: number; minutes: number | null } | null;
  leavesEarly: boolean;
  note: string;
  /** Marked Out by Skip games. */
  away: boolean;
  version: number;
  /** When the waitlist let me in; only my own answer carries it. */
  movedUpAt?: number;
};

export type GameResultView = {
  /** "Won 5–3", from the one function Discord uses. */
  score: string | null;
  unofficial: boolean;
  goalsFor: number | null;
  goalsAgainst: number | null;
  decidedIn?: string | null;
  forfeit?: boolean;
  mvp: string | null;
  /** The MVP's person id, by which the app finds them; null or absent for someone only asked to sub. The jersey number comes on the game screen only. */
  mvpPersonId?: string | null;
  mvpNumeral?: string | null;
};

/** One game as a row: the same shape in Home, Games, Schedule and the game screen's head. */
export type PlayerGameRow = {
  id: string;
  rink?: string;
  room?: TeamRoom;
  jersey?: "dark" | "light";
  teamId: string;
  teamName: string;
  opponent: string;
  /** Path of the opponent's stored logo, or null. */
  opponentLogo: string | null;
  kind: string;
  home?: boolean | null;
  startsAt: number;
  endsAt: number;
  timeZone: string;
  state: GameState;
  /** Where it was before it moved, while the move is recent. */
  previousStartsAt: number | null;
  /** The current invitation, or the seat or closure for a guest without roster access. */
  guest?: PlayerGuest;
  /** Waiting for my answer again after a time change. */
  reconfirm: boolean;
  /** Rink and locker room, from the one function Discord uses; "" when neither is known. */
  place: string;
  mine: MyAnswer | null;
  /** My place on a waitlist, one-based, with its seat. */
  waitlist: { place: number; seat: "skater" | "goalie" } | null;
  /** Every duty I hold for this game, in duty order. */
  duties: string[];
  /** My spot in the lineup in words, once the lineup is out. */
  spot: string | null;
  /** Another game I am In for within three hours. */
  clash: boolean;
  /** Roll call has me. */
  here?: boolean;
  /** That other game, in Discord's words: its name, its start, and the label of the button that answers Out for it. */
  clashWith: { id: string; name: string; startsAt: number; out: string } | null;
  result: GameResultView | null;
  /** "No-show" on a final game I was In for and the roll call marked absent; otherwise null. */
  mark: string | null;
  /** Player app fields: my own team's stored logo path (or null) and colour. */
  teamLogo?: string | null;
  teamColor?: string;
  /** Player app fields: a server team opponent's logo path and colour; null when the opponent is not a server team. */
  opponentTeamLogo?: string | null;
  opponentColor?: string | null;
  /** Player app fields: duties covered of duties on, counts only; null when none are on, the game is over or I am only asked to sub. */
  dutyCount?: { covered: number; total: number } | null;
  /** Player app fields: my own line in this final game; null when I have none. */
  myLine?: {
    goalie: boolean;
    goals: number;
    assists: number;
    points: number;
    pim: number;
    saves: number;
    goalsAgainst: number;
  } | null;
};

type SubSeat = {
  seat: "skater" | "goalie";
  position: string | null;
};

export type PlayerInvitation = SubSeat & {
  askId: string;
  /** The end of my turn, or the shared cutoff when there is no individual turn left. */
  until: number;
  closesAt: number;
  /** An earlier turn may still win the seat while the ask is open. */
  turnEnded: boolean;
  /** The first name of whoever asks. */
  asker?: string;
  /** The line or pair the open seat is on in the published lineup: "line 2", "pair 2". */
  line?: string;
  /** How many are in, as the game page says it. */
  counts?: Hero["counts"];
};

export type PlayerGuest =
  | ({ state: "asked" } & PlayerInvitation)
  | ({ state: "accepted"; askId: string } & SubSeat)
  | { state: "closed" };

export type PlayerAsk = PlayerInvitation & { game: PlayerGameRow };

export type Hero = {
  events?: TeamEvent[];
  announcements?: GameAnnouncement[];
  stage: HeroStage;
  game: PlayerGameRow;
  /** Skater and goalie counts, from week stage on. */
  counts: {
    skaters: { in: number; max: number | null };
    goalies: { in: number; max: number | null };
    waitlist: { skaters: number; goalies: number };
  } | null;
  lockerRoom: string | null;
  jersey: "dark" | "light" | null;
  /** Epoch seconds the final stops being the hero. */
  until: number | null;
  /** Player app fields: my place in the published lineup of a game not yet final; null with no published lineup, no place on the ice, or when I am only asked to sub. */
  lineup?: {
    /** My published slot only. Older clients may have cached a line without it. */
    slot?: string;
    /** "L2", "D1", "G1". */
    label: string;
    /** The others on my line or pair. */
    mates: {
      slot?: string;
      personId: string;
      name: string;
      numeral: string;
      position: string | null;
    }[];
    goalie: { personId: string; name: string; numeral: string } | null;
  } | null;
};

/** A personal view for both calendars. The member lists stay in Workshop. */
export type PlayerIce = {
  from: string;
  to: string;
  now: number;
  timeZone: string;
  iceTimeZone: string | null;
  areaName: string | null;
  status: "available" | "off" | "unconfigured" | "unavailable";
  types: IceListing["kind"][];
  sessions: IceSession[];
  arenas: {
    rinkId: string;
    name: string;
    region?: string;
    listings: IceListing[];
  }[];
  regions: { id: string; name: string }[];
};

export type IceSession = {
  /** A Home pick carries its own source. Calendar shares one per rink and kind. */
  source?: { url: string; areaName: string; timeZone: string };
  key: string;
  kind: "stick-puck" | "drop-in";
  /** "Stick and Puck" or "Drop-in". */
  kindName: string;
  title: string;
  rinkId: string;
  rinkName: string;
  monday: string;
  startsAt: number;
  endsAt: number;
  surface: string | null;
  lockerRooms?: string;
  gear?: string;
  name: string | null;
  group: string | null;
  /** The spots in words, from the one function the Discord post uses. */
  spots: string | null;
  goingCount: number;
  goingSkaters: number;
  goingGoalies: number;
  mine: boolean;
  /** My own role on a Drop-in pick; null on Stick and Puck or when I am not going. */
  as: "skater" | "goalie" | null;
  state: "open" | "started" | "full";
  /** A new pick is possible before the start if a position is available. */
  canGo: boolean;
  /** "I went" can be said from the start until then, epoch seconds. */
  wentUntil?: number;
  /** What a Going on this session asks: Skater or Goalie on a Drop-in, nothing on Stick and Puck (one tap). */
  goingAs: ("skater" | "goalie")[];
  /** The role to preselect on a Drop-in. */
  defaultAs: "skater" | "goalie";
};

export type TeamEvent = {
  gameId?: string | null;
  game?: EventGame | null;
  id: string;
  teamId: string;
  teamName?: string;
  timeZone?: string;
  /** Use as expectedVersion for event-answer. Absent in older cached views. */
  myAnswerVersion?: number | null;
  title: string;
  startsAt: number;
  endsAt: number;
  place: string;
  note: string;
  cancelled: boolean;
  /** My answer; null before I answer. */
  myAnswer: "in" | "maybe" | "out" | null;
  /** False once the event has ended or is cancelled. */
  canAnswer: boolean;
  counts: { in: number; maybe: number; out: number };
  /** Sweater numbers of those on the team who are in. Absent in older cached views. */
  inNumbers?: string[];
};

/** My open sharpening offer for a game, as the confirmation and the DM show it. */
export type SharpeningOffer = {
  sessionId: string;
  gameId: string;
  description: string;
  startsAt: number;
  /** Slots left. */
  free: number;
  /** My saved hollow in words, or null. */
  hollow: string | null;
  /** My saved hollow's id, to prefill the reservation, or null. */
  hollowId: string | null;
  /** Epoch seconds the offer runs out. */
  expiresAt: number;
};

export type StreamItem =
  | { kind: "ask"; actBy: number; ask: PlayerAsk }
  | { kind: "time-changed"; actBy: number; game: PlayerGameRow }
  | { kind: "unanswered"; actBy: number; game: PlayerGameRow }
  | { kind: "game"; actBy: null; startsAt: number; game: PlayerGameRow }
  | { kind: "ice"; actBy: null; startsAt: number; session: IceSession }
  | { kind: "event"; actBy: null; startsAt: number; event: TeamEvent };

/** A public listing to open in Calendar. It isn't a Going response. */
export type HomeIce = Pick<
  IceSession,
  | "key"
  | "kind"
  | "kindName"
  | "rinkId"
  | "rinkName"
  | "surface"
  | "group"
  | "startsAt"
  | "endsAt"
>;

export type PlayerHome = GameDayFlag & {
  hero: Hero | null;
  stream: StreamItem[];
  availableIce?: HomeIce[];
  lastGame: PlayerGameRow | null;
  /** My open sharpening offers, soonest first. */
  sharpening: SharpeningOffer[];
  teams: PlayerTeam[];
  /** The server's time zone, for lines with no game of their own. */
  timeZone: string;
  now: number;
};

export type GamesSegment = "upcoming" | "results" | "leaders";

export type SkipGame = Pick<
  PlayerGameRow,
  "id" | "teamId" | "teamName" | "kind" | "opponent" | "startsAt" | "timeZone"
> & {
  version: number | null;
  published: boolean;
  away: boolean;
};

export type PlayerGames = GameDayFlag & {
  now: number;
  /** "goals" carries no games: the season's goals alone. */
  segment: GamesSegment | "goals";
  teams: PlayerTeam[];
  timeZone: string;
  /** Every team game the player can skip, including those beyond the compact list. */
  skip?: SkipGame[];
  /** Upcoming and Results. */
  games: PlayerGameRow[];
  /** Results with Hone+: only for the place "From film" holds on the page; the figures' own answer stays the truth. */
  onFilm?: number;
  /** Player app fields: the seasons stats are kept for, newest first (Results and Leaders); `season` is the one read. */
  seasons?: { id: string; name: string }[];
  season?: string | null;
  /** The goals segment: the named or first team's, in the season read or else the one it is in. */
  goals?: ReturnType<typeof goalsView>;
  /** Upcoming: rows from this instant on are one line. */
  divider: number | null;
  leaders: {
    teamId: string;
    points: {
      personId: string;
      name: string;
      games: number;
      goals: number;
      assists: number;
      points: number;
      /** Newest games in a row with a point; only from three. */
      streak?: number;
      /** Captain or Alternate of this team. */
      letter?: "C" | "A";
      /** Player app fields. */
      numeral?: string;
      mine?: boolean;
    }[];
    goalies: {
      personId: string;
      name: string;
      games: number;
      saves: number;
      savePct: string | null;
      /** Player app fields. */
      shutouts?: number;
      numeral?: string;
      mine?: boolean;
    }[];
  } | null;
};

export type PlayerGame = GameDayFlag & {
  room?: TeamRoom;
  /** The server's instant, epoch seconds. */
  now?: number;
  game: PlayerGameRow;
  hero: Hero;
  /** Who's in, as Discord and Game Day read it for me. */
  whoIsIn: WhosIn;
  /** The game's duties in order, with who holds each. */
  duties: {
    duty: string;
    personId: string | null;
    /** The holder's name; null while nobody holds it. */
    holder: string | null;
    /** Their number on this team, as the lineup shows it. Absent in an older copy. */
    number?: string;
    mine: boolean;
    /** I hold it and the game has not started: I may pass it. */
    mayPass: boolean;
    /** It is open, I am in and the game has not started: I may take it. Absent in an older copy. */
    mayTake?: boolean;
    /** Sent back with a take, so that a duty changed since is not taken. */
    version?: number;
  }[];
  /** My open sharpening offer for this game. */
  sharpening: SharpeningOffer | null;
  /** The game's id once it is final: its stats are `played`, and Game stats opens them. */
  statsFor: string | null;
  /** My own ask, when I was asked to sub. */
  ask: PlayerAsk | null;
  /** On game day: I can say I am running late. */
  runningLate: boolean;
  /** The team's message in Discord with this result. Never sent to a sub or anyone off the team. */
  resultUrl?: string;
  lockerRoom: string | null;
  jersey: "dark" | "light" | null;
  /** Once final: who played. Penalty minutes only on my own line. */
  played: {
    goalies: {
      personId: string | null;
      /** Player app game fields. */
      numeral?: string | null;
      position?: string | null;
      name: string;
      saves: number;
      savePct: string | null;
    }[];
    skaters: {
      personId: string | null;
      /** Player app game fields. */
      numeral?: string | null;
      position?: string | null;
      name: string;
      g: number;
      a: number;
      p: number;
      pim?: number;
    }[];
    goals: string[];
    /** Our goals in sheet order. Older replies can carry just `goals`. */
    goalRows?: GoalRow[];
    /** Theirs, without a name. Older replies leave it out. */
    against?: GoalAgainst[];
  } | null;
  /** Player app game fields: the published lineup as told; null with none, or for someone only asked to sub. */
  lineup?: {
    lines: { label: string; slots: LineupSlot[] }[];
    goalies: LineupSlot[];
  } | null;
  /** Player app game fields: the venue as plain text, "" when unknown. */
  rink?: string;
  /** The opponent's published league lines (at least 3 games, best first, at most 10); null when the game has no league link or nothing qualifies, and for someone only asked to sub. */
  opponent: { name: string; skaters: OpponentLine[] } | null;
};

export type OpponentLine = {
  name: string;
  games: number;
  goals: number;
  assists: number;
  points: number;
};

export type LineupSlot = {
  /** The published position, absent on older responses. */
  slot?: string;
  personId: string;
  name: string;
  numeral: string | null;
  position: string | null;
  mine: boolean;
};

export type StatsLine = {
  games: number;
  goals: number;
  assists: number;
  points: number;
  goalieGames: number;
  saves: number;
  shotsAgainst: number;
  goalsAgainst: number;
  savePct: string | null;
  shutouts: number;
};

export type PlayerProfile = GameDayFlag & {
  personId: string;
  name: string;
  /** The jersey number, "" when none. */
  numeral: string;
  kind: PlayerKind | null;
  positions: SkaterPosition[];
  /** Each with the number they wear there, "" when none. */
  teams: (PlayerTeam & { numeral?: string })[];
  /** One line per team. Never penalty minutes or reliability here. */
  stats: { teamId: string; teamName: string; line: StatsLine }[];
  lastGames: {
    gameId: string;
    rink?: string;
    teamId: string;
    startsAt: number;
    opponent: string;
    goalie: boolean;
    goals: number;
    assists: number;
    points: number;
    saves: number;
    goalsAgainst: number;
    /** Profile fields: "Won 5–3" from the one function Discord uses; null while there is no score. */
    score?: string | null;
    /** Profile fields: the outcome in the domain's words; null while there is no score. */
    result?: "won" | "lost" | "tied" | null;
    /** Profile fields: path of the opponent's stored logo, or null. */
    opponentLogo?: string | null;
    opponentColor?: string | null;
  }[];
  /** The next game of a team we share, with their answer to it. */
  nextTogether: {
    game: PlayerGameRow;
    answer: MyAnswer["status"] | null;
  } | null;
  /** A direct message can reach them. */
  canMessage: boolean;
  /** Discord's direct message may be opened; absent when it may not. */
  messageable?: true;
  /** Profile fields: the time zone dates are read in. */
  timeZone?: string;
};

/** A team of mine with my own role and jersey number there. */
export type MyTeam = PlayerTeam & {
  hone?: "training" | "plus";
  coachingView?: { position: PlayerKind; revision: number };
  color?: string;
  jerseyColors?: import("../core/jerseys").JerseyColors;
  role: "captain" | "alternate" | null;
  numeral: string;
  /** Path of the team's stored logo, or null. */
  logo: string | null;
};

/** What the registration form needs: my saved values and what to choose from. */
export type PlayerRegistration = {
  name: string;
  /** As stored; "" until set. */
  number: string;
  memberships: Membership[];
  /** The newest season of my teams, else of the club's: what registering is for. */
  season?: string;
  /** The fallback team when there is no membership. */
  teamId: string | null;
  /** The team I typed when it is not one of the server's. */
  customTeam: string;
  /** My preferred hollow's id, or null. */
  hollow: string | null;
  teams: { id: string; name: string }[];
  hollows: { id: string; label: string }[];
};

/** A league roster entry that may be me, as Discord's Is this you? shows it. */
export type LeagueSuggestion = {
  color?: string;
  /** The league player's id: what `league-claim` and `league-not-me` send. */
  target: string;
  name: string;
  numeral: string;
  /** The league team the entry is on. */
  teamName: string;
  /** The league's name. */
  league: string;
  /** I said That's me and a Captain or manager has yet to confirm it. */
  claimed: boolean;
  /** Someone else is suggested for the entry too: a Captain or manager sorts it out. */
  contested: boolean;
  /** Path of my server team's stored logo, or null. */
  logo: string | null;
};

/** A team whose league roster has my linked player while I hold none of its roles. */
export type AccessAsk = {
  color?: string;
  teamId: string;
  teamName: string;
  logo: string | null;
  /** I asked its Captains and Alternates within the last 7 days. */
  asked: boolean;
};

export type PlayerMe = GameDayFlag & {
  now: number;
  /** False until I have registered (the one-time form, in Discord or here). */
  registered: boolean;
  registration: PlayerRegistration;
  /** My own hollow labels while Sharpening is enabled. */
  skates?: { preferred: string | null; current: string | null };
  personId: string | null;
  name: string;
  numeral: string;
  kind: PlayerKind | null;
  positions: SkaterPosition[];
  /** My precise preferences. The public ordered list cannot distinguish skipped ranks. */
  ranking?: Ranking | null;
  /** Earliest next test, in epoch seconds. Omitted when no cooldown applies. */
  testDmAvailableAt?: number;
  teams: MyTeam[];
  /** My open league suggestions; empty once a league player is linked to me, as in Discord. */
  leagueSuggestions: LeagueSuggestion[];
  /** Teams I may ask for access, one row each. */
  accessAsks: AccessAsk[];
  /** My own saved number as stored (E.164), or null. Never anyone else's. */
  phone?: string | null;
  /** My saved choices, in the values `settings-save` accepts. */
  prefs?: {
    subRequests: "off" | "teams" | "any";
    subPositions: string[];
    subVersion?: number;
    subAvailableUntil?: number;
    reminders: string;
    discordMessages?: boolean;
    /** Only for somebody who has Hone+. */
    reviews?: boolean;
  };
  /** My own discipline; null when there is nothing to show or the Team module is off. Never anyone else's. */
  discipline?: OwnDiscipline | null;
  /** My next scheduled game, or null. */
  nextGame?: PlayerGameRow | null;
  timeZone?: string;
  /** Who saved my number, by role, and whether I asked that nobody keep one; null when I am not known. Never the number. */
  phoneSource: {
    by: "self" | "captain" | "alternate" | "manager" | null;
    refused: boolean;
  } | null;
  /** One line per team, with my penalty minutes and reliability. */
  stats: {
    teamId: string;
    teamName: string;
    line: StatsLine & { pim: number };
    reliability: {
      answered: number;
      of: number;
      noShows: number;
      played: number;
    };
  }[];
  lastGames: PlayerProfile["lastGames"];
  dutyOptIns: { teamId: string; duties: string[] }[];
};

export type ScheduleItem =
  | { type: "game"; startsAt: number; game: PlayerGameRow }
  | {
      type: "sharpening";
      startsAt: number;
      sessionId: string;
      description: string;
      /** One-based. */
      slot: number;
      hollow: string;
    }
  | { type: "ice"; startsAt: number; session: IceSession }
  | { type: "event"; startsAt: number; event: TeamEvent };

export type PlayerSchedule = GameDayFlag & {
  teams: PlayerTeam[];
  from: string;
  to: string;
  items: ScheduleItem[];
  /** Ice time arenas for the filter, with their counts; empty while Ice times are off. */
  arenas: {
    rinkId: string;
    name: string;
    /** The arena's region id; absent when it has none. */
    region?: string;
    count: number;
    /** Pack-local date the schedule is known through, or null. */
    knownThrough: string | null;
    urls: Partial<Record<"stick-puck" | "drop-in", string>>;
  }[];
  /** The regions that have an arena above, in display order; empty when the area has none. */
  regions: { id: string; name: string }[];
  /** The time zone of the ice times, or null while they are off. */
  iceTimeZone: string | null;
  timeZone: string;
  /** The server's instant, epoch seconds. */
  now?: number;
};

export type PlayerReply =
  | PlayerHome
  | PlayerGames
  | PlayerGame
  | PlayerProfile
  | PlayerMe
  | PlayerSchedule
  | PlayerIce
  | PlayerSharpening
  | PlayerRules;

/** A rule as `/rules` shows it: the title, the paraphrase, where it comes from and the page it opens. */
export type PlayerRule = {
  rule_set_id: string;
  topic: RuleTopic;
  key: string;
  title: string;
  body: string;
  /** "KHL rules p.13" or "USAH 201(a)". */
  source: string;
  group: "league" | "usah";
  citation: string;
  page: number | null;
  edited: boolean;
  url: string;
  leagueDecides: boolean;
  /** The USA Hockey rule this one replaces. */
  replaces: string | null;
  related?: RuleLink[];
};
/** `/api/player/rules?q=`: the rules that match the words typed, closest titles first; every rule when none are typed. */
export type PlayerRules = {
  groups: RuleGroup[];
  /** The numbers of the rules in force for the team that plays next; null without a rulebook. */
  facts: RuleFacts | null;
  /** The published rulebook itself; null without one. */
  rulebookUrl: string | null;
  entries: PlayerRule[];
};

export type PlayerView =
  | "home"
  | "games"
  | "game"
  | "person"
  | "me"
  | "schedule"
  | "ice"
  | "sharpening"
  | "rules";

// N-API sharpening: what a player reads about sharpening.
/** A hollow by id, with its size as the player reads it. */
export type SharpeningHollowRef = { id: string; label: string };
/** The game a session is tied to for this player, from their own offer. */
export type SharpeningGame = {
  teamColor: string;
  opponentColor: string | null;
  id: string;
  teamId: string;
  teamName: string;
  opponent: string | null;
  /** Path of my team's stored logo, or null. */
  teamLogo: string | null;
  /** Path of the opponent's stored logo, or null. */
  opponentLogo: string | null;
  /** "Blue Team vs Wolves". */
  name: string;
  /** The rink of the game, when it is known. */
  rink?: string;
};
export type SharpeningSession = {
  id: string;
  description: string;
  startsAt: number;
  endsAt: number;
  channelId: string;
  capacity: number;
  /** Places left. */
  free: number;
  full: boolean;
  /** Booking has closed. */
  closed: boolean;
  /** When booking opens to me, while another role books first; else null. */
  opensAt: number | null;
  /** I hold a reservation in it. */
  mine: boolean;
  game: SharpeningGame | null;
};
export type SharpeningReservation = {
  sessionId: string;
  description: string;
  startsAt: number;
  /** One-based. */
  slot: number;
  /** When my slot starts. */
  at: number;
  hollowId: string;
  hollow: string;
  /** A hollow change: sharpened after the others. */
  change: boolean;
  /** Where to drop the skates off: the rink of the game it is for, when known. */
  rink?: string;
  canChange: boolean;
  canCancel: boolean;
};
export type SharpeningHistoryRow = {
  sessionId: string;
  description: string;
  /** Epoch seconds. */
  at: number;
  hollowId: string;
  hollow: string;
  outcome: "sharpened" | "not-sharpened";
  passes: number | null;
  /** Present when the completed job covered more than one pair. */
  pairs?: number;
};
export type SharpeningRequest = {
  hollowId: string;
  hollow: string;
  note: string;
  createdAt: number;
};
export type PlayerSharpening = {
  viewer: { discordId: string };
  /** False until the player has registered; reserving needs it. */
  registered: boolean;
  saved: SharpeningHollowRef | null;
  current: SharpeningHollowRef | null;
  /** Every hollow; `available` ones can be reserved, the rest can be requested. */
  hollows: (SharpeningHollowRef & { available: boolean })[];
  sessions: SharpeningSession[];
  reservations: SharpeningReservation[];
  requests: SharpeningRequest[];
  history: SharpeningHistoryRow[];
  historyTruncated?: boolean;
  /** The names of my own skate stickers that still scan. */
  stickers?: string[];
  /** Only confirmed attendance, offered as suggestions for a private log. */
  appearances?: { gameId: string; at: number; practice: boolean }[];
  timeZone: string;
  now: number;
};
