import type { PlayerKind, SkaterPosition } from "../team/positions";
import type { WhosIn } from "../team/whos-in";

/**
 * What the Player app reads. Flat and render-ready: times are epoch seconds with the game's own time zone,
 * and words that must match Discord arrive already worded. The app is the same for everyone: a Captain or Alternate
 * gets a player's payload plus one top-level `gameDay: true` (on a game view, only when they lead that game's team),
 * and nothing else. No payload carries a phone number.
 */

/** Only ever `true`, and only present for a Captain or Alternate: the link to Game Day. */
export type GameDayFlag = { gameDay?: true };

export type PlayerTeam = { id: string; name: string };

export type GameState =
  | "scheduled"
  | "started"
  | "final"
  | "cancelled"
  | "postponed";

/** What the hero shows, set by the clock in the game's time zone. */
export type HeroStage = "far" | "week" | "day" | "started" | "final";

export type MyAnswer = {
  status: "in" | "maybe" | "out";
  late: boolean;
  leavesEarly: boolean;
  note: string;
  /** Marked Out by Skip games. */
  away: boolean;
  version: number;
};

export type GameResultView = {
  /** "Won 5–3", from the one function Discord uses. */
  score: string | null;
  unofficial: boolean;
  goalsFor: number | null;
  goalsAgainst: number | null;
  mvp: string | null;
};

/** One game as a row: the same shape in Home, Games, Schedule and the game screen's head. */
export type PlayerGameRow = {
  id: string;
  teamId: string;
  teamName: string;
  opponent: string;
  /** Path of the opponent's stored logo, or null. */
  opponentLogo: string | null;
  kind: string;
  startsAt: number;
  endsAt: number;
  timeZone: string;
  state: GameState;
  /** Where it was before it moved, while the move is recent. */
  previousStartsAt: number | null;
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
  result: GameResultView | null;
  /** "No-show" on a final game I was In for and the roll call marked absent; otherwise null. */
  mark: string | null;
};

export type PlayerAsk = {
  askId: string;
  game: PlayerGameRow;
  seat: "skater" | "goalie";
  position: string | null;
  /** Epoch seconds the ask runs out for me. */
  until: number;
};

export type Hero = {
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
};

export type IceSession = {
  key: string;
  kind: "stick-puck" | "drop-in";
  /** "Stick and Puck" or "Drop in". */
  kindName: string;
  title: string;
  rinkId: string;
  rinkName: string;
  monday: string;
  startsAt: number;
  endsAt: number;
  surface: string | null;
  name: string | null;
  group: string | null;
  /** The spots in words, from the one function the Discord post uses. */
  spots: string | null;
  goingCount: number;
  goingSkaters: number;
  goingGoalies: number;
  mine: boolean;
  /** My own role on a Drop in pick; null on Stick and Puck or when I am not going. */
  as: "skater" | "goalie" | null;
  state: "open" | "started" | "full";
  /** Going may be offered: false once the session has started. */
  canGo: boolean;
  /** What a Going on this session asks: Skater or Goalie on a Drop in, nothing on Stick and Puck (one tap). */
  goingAs: ("skater" | "goalie")[];
  /** The role to preselect on a Drop in. */
  defaultAs: "skater" | "goalie";
};

export type TeamEvent = {
  id: string;
  teamId: string;
  title: string;
  startsAt: number;
  endsAt: number;
  place: string;
  note: string;
  cancelled: boolean;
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

export type PlayerHome = GameDayFlag & {
  hero: Hero | null;
  stream: StreamItem[];
  lastGame: PlayerGameRow | null;
  /** My open sharpening offers, soonest first. */
  sharpening: SharpeningOffer[];
  teams: PlayerTeam[];
  /** The server's time zone, for lines with no game of their own. */
  timeZone: string;
  now: number;
};

export type GamesSegment = "upcoming" | "results" | "leaders";

export type PlayerGames = GameDayFlag & {
  segment: GamesSegment;
  teams: PlayerTeam[];
  timeZone: string;
  /** Upcoming and Results. */
  games: PlayerGameRow[];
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
    }[];
    goalies: {
      personId: string;
      name: string;
      games: number;
      saves: number;
      savePct: string | null;
    }[];
  } | null;
};

export type PlayerGame = GameDayFlag & {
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
    mine: boolean;
    /** I hold it and the game has not started: I may pass it. */
    mayPass: boolean;
  }[];
  /** My open sharpening offer for this game. */
  sharpening: SharpeningOffer | null;
  /** The game's id once it is final: its stats are `played`, and Game stats opens them. */
  statsFor: string | null;
  /** My own ask, when I was asked to sub. */
  ask: PlayerAsk | null;
  /** On game day: I can say I am running late. */
  runningLate: boolean;
  lockerRoom: string | null;
  jersey: "dark" | "light" | null;
  /** Once final: who played. Penalty minutes only on my own line. */
  played: {
    goalies: {
      personId: string | null;
      name: string;
      saves: number;
      savePct: string | null;
    }[];
    skaters: {
      personId: string | null;
      name: string;
      g: number;
      a: number;
      p: number;
      pim?: number;
    }[];
    goals: string[];
  } | null;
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
  teams: PlayerTeam[];
  /** One line per team. Never penalty minutes or reliability here. */
  stats: { teamId: string; teamName: string; line: StatsLine }[];
  lastGames: {
    gameId: string;
    teamId: string;
    startsAt: number;
    opponent: string;
    goalie: boolean;
    goals: number;
    assists: number;
    points: number;
    saves: number;
    goalsAgainst: number;
  }[];
  /** The next game of a team we share, with their answer to it. */
  nextTogether: {
    game: PlayerGameRow;
    answer: MyAnswer["status"] | null;
  } | null;
  /** A direct message can reach them. */
  canMessage: boolean;
};

export type PlayerMe = GameDayFlag & {
  personId: string | null;
  name: string;
  numeral: string;
  kind: PlayerKind | null;
  positions: SkaterPosition[];
  teams: PlayerTeam[];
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
  | { type: "ice"; startsAt: number; session: IceSession }
  | { type: "event"; startsAt: number; event: TeamEvent };

export type PlayerSchedule = GameDayFlag & {
  from: string;
  to: string;
  items: ScheduleItem[];
  /** Ice time arenas for the filter, with their counts; empty while Ice times are off. */
  arenas: {
    rinkId: string;
    name: string;
    count: number;
    /** Pack-local date the schedule is known through, or null. */
    knownThrough: string | null;
    urls: Record<"stick-puck" | "drop-in", string>;
  }[];
  /** The time zone of the ice times, or null while they are off. */
  iceTimeZone: string | null;
  timeZone: string;
};

export type PlayerReply =
  | PlayerHome
  | PlayerGames
  | PlayerGame
  | PlayerProfile
  | PlayerMe
  | PlayerSchedule;

export type PlayerView =
  | "home"
  | "games"
  | "game"
  | "person"
  | "me"
  | "schedule";
