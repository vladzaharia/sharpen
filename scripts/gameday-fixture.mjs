export const logo = (fill) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="${fill}"/></svg>`)}`;
export const now = Math.floor(Date.now() / 1000);
/** How the pane of today is headed: a game that starts before five in the afternoon,
 * or after midnight, is "Today". */
export const todayHead = /^(Tonight|Today)/;
export const people = [
  ["p1", "Kim Lee", "19"],
  ["p2", "Sam Ortiz", "7"],
  ["p3", "Jo Park", "12"],
  ["p4", "Alex Wu", "88"],
  ["p5", "Riley Fox", "31"],
  ["p6", "Dana Cruz", "1"],
  ["p7", "Max Hill", "4"],
].map(([id, name, number]) => ({
  id,
  name,
  number,
  discordId: `d${id}`,
  suspended: false,
  played: [],
  issues: [],
}));
export const slots = [
  ["G1", "p6", "G"],
  ["L1C", "p1", "C"],
  ["L1W1", "p2", "W"],
  ["L1W2", "p3", "W"],
  ["P1L", "p4", "D"],
  ["P1R", "p5", "D"],
].map(([slot, personId, position]) => ({
  slot,
  personId,
  position,
  line: 1,
  locked: false,
}));

export function game(id, overrides = {}) {
  const made = {
    id,
    teamId: "t1",
    team: { id: "t1", name: "Blue Team", logo: logo("#2f6fed") },
    opponentLogo: logo("#d97706"),
    opponent: id === "g2" ? "Hawks" : "Wolves",
    kind: "league",
    status: "scheduled",
    startsAt: now + 38 * 60,
    now,
    date: "2026-12-09",
    time: "18:30",
    minutes: 75,
    // As the server sends it: it follows the start unless a scenario sets its own.
    get endsAt() {
      return this.startsAt + this.minutes * 60;
    },
    set endsAt(at) {
      Object.defineProperty(this, "endsAt", {
        value: at,
        writable: true,
        enumerable: true,
      });
    },
    source: "manual",
    restorable: true,
    // The people a nudge reaches, the viewer not among them.
    nudgeable: ["p4", "p5"],
    rink: "Rink 2",
    note: "",
    lockerRoom: null,
    jersey: null,
    result: null,
    rollCall: { by: null, at: null },
    // The server's list: the lineup but for a no-show (Riley Fox).
    mvpCandidates: ["p1", "p2", "p3", "p4", "p6"],
    people,
    recentGames: [],
    roster: { state: "published", revision: 1, slots },
    answers: [
      {
        personId: "p3",
        status: "in",
        timing: "",
        note: "",
        runningLateAt: now + 20 * 60,
        by: null,
        at: now,
        version: 0,
      },
      {
        personId: "p7",
        status: "out",
        timing: "",
        note: "",
        runningLateAt: null,
        by: null,
        at: now,
        version: 0,
      },
    ],
    attendance: [],
    mvp: null,
    alerts: [],
    post: { failed: false, reason: null, retryable: false },
    leagueChanges: [],
    penalties: { league: false, rows: [], held: null },
    // The opponent's top published scorers; none when there is nothing to show.
    watch: [],
    revision: 1,
    ...overrides,
  };
  // The server always says when a game ends.
  made.endsAt ??= made.startsAt + made.minutes * 60;
  return made;
}
