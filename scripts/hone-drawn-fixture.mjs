// A drawn game for looking at the replay page: pass `drawn: true` to mockHone.
// The films are rendered from the design mockup. Checks keep the flat film.
import { readFileSync } from "node:fs";

const file = (name) =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url));
const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${body}</svg>`;
const owl = svg(
  '<path fill="#5db8e8" d="M6 8l18 8h16l18-8-4 28c-4 14-14 20-22 22-8-2-18-8-22-22z"/><circle cx="22" cy="30" r="8" fill="#fff"/><circle cx="42" cy="30" r="8" fill="#fff"/><circle cx="22" cy="30" r="3"/><circle cx="42" cy="30" r="3"/><path fill="#f2b33d" d="M28 38h8l-4 8z"/>',
);
const wolf = svg(
  '<path fill="#8a93a6" d="M8 4l14 14h20L56 4l-2 28-12 18-10 10-10-10-12-18z"/><path fill="#fff" d="M20 36l12 8 12-8-4 16-8 8-8-8z"/><path d="M19 28l9 3-7 3zM45 28l-9 3 7 3zM27 46h10l-5 6z"/>',
);
const logos = {
  team: "/drawn-logos/ice-owls.svg",
  opponent: "/drawn-logos/wolves.svg",
};

const parts = [0, 1, 2, 3, 4].map((i) => file(`replay-rink-${i}.mp4`));
/** @type {{ tilt: number, parts: any[][][] }} */
const track = JSON.parse(String(file("replay-rink.json")));
const spot = (tick) => tick[4].find((s) => s[14] === 8);

// The goal falls at 0:37 of every fifty seconds.
const highlights = [
  ["pass", 1.5],
  ["shot", 8],
  ["contact", 14],
  ["shot", 24],
  ["pass", 31.8],
  ["pass", 35.3],
  ["shot", 36.7],
  ["contact", 44],
  ["pass", 47],
].map(([kind, at]) => ({ kind, before: at - 1, at, after: at + 1 }));

export const drawn = {
  net: file("replay-net.mp4"),
  highlights,
  lens: [0, track.tilt, 0],
  movie: (part) => parts[part % parts.length],
  ticks: (part) => track.parts[part % parts.length],
  // Where number 8 skates, for the trail and the heat map.
  rows(first, count) {
    return Array.from({ length: count }, (_, i) => i + first).flatMap((part) =>
      this.ticks(part).flatMap((tick, i) => {
        const s = spot(tick);
        return s
          ? [[(part * 50 + i) * 200000, s[8], s[5], s[6], s[12], s[13]]]
          : [];
      }),
    );
  },
  sightings: (seconds) =>
    // One reading of a jersey for each part of the film.
    Array.from({ length: seconds / 50 }, (_, i) => [i * 50000 + 100, 8, 2]),
  stills: (ids) =>
    Object.fromEntries(
      ids.map((id, i) => [
        id,
        file(`replay-still-${i % 3}.jpg`).toString("base64"),
      ]),
    ),
  async logos(page) {
    for (const [path, body] of [
      [logos.team, owl],
      [logos.opponent, wolf],
    ])
      await page.route(`**${path}`, (route) =>
        route.fulfill({ body, contentType: "image/svg+xml" }),
      );
  },
  // Name the two teams everywhere, and give a scrimmage a 4–2 game.
  dress(data, saves = false, alone = false) {
    const walk = (value) => {
      if (!value || typeof value !== "object") return;
      if (typeof value.opponent === "string") {
        // Hone names its opponent by id, which leads to the scouting report.
        if (value.opponent !== "hogs") value.opponent = "Wolves";
        value.opponentTeamLogo = logos.opponent;
        value.teamLogo = logos.team;
      }
      // Every clip of the drawn game has its three pictures, and is about the
      // reader: number 24, or 31 in the net.
      if (value.replay && value.angle === "rink") {
        value.stills = { at: 1, before: 0, after: 2 };
        value.print = {
          number: data.next?.role === "goalie" ? 31 : 24,
          color: 2,
        };
      }
      Object.values(value).forEach(walk);
    };
    // In the net every clip of the last game is on the rink view.
    if (data.next?.role === "goalie")
      for (const [k, { games }] of (data.evidence?.personal ?? []).entries())
        for (const [i, clip] of (games[0]?.clips ?? []).entries())
          Object.assign(clip, {
            angle: "rink",
            reel: data.replays[0].id,
            at: 92 + k * 100 + i * 50,
            replay: {
              start: 88 + k * 100 + i * 50,
              end: 98 + k * 100 + i * 50,
            },
            matched: saves || (k + i) % 2 > 0,
          });
    // A first review: one clip, from before the ice was read.
    if (alone) {
      const [first] = data.evidence.personal;
      const [game] = first.games;
      const [clip] = game.clips;
      delete clip.print;
      data.evidence.personal = [
        { ...first, games: [{ ...game, clips: [clip] }] },
      ];
    }
    if (saves)
      data.evidence.personal = data.evidence.personal.filter(
        ({ key }) => key !== "hold",
      );
    walk(data);
    for (const game of data.replays ?? []) {
      game.myNumber = data.next?.role === "goalie" ? 31 : 24;
      game.myColor = 2;
    }
    for (const session of data.scrimmages?.sessions ?? []) {
      session.goals = [22, 140, 205, 268, 342, 398].map((at, i) => ({
        at,
        forTeam: i !== 1 && i !== 3,
      }));
      const before = session.myNumber;
      session.myNumber = 8;
      session.myColor = 2;
      const me =
        session.skaters?.find((s) => s.number === 8) ?? session.skaters?.[0];
      if (!me) continue;
      // The totals are those of the shifts and of the goals in them.
      const played = {
        number: 8,
        shifts: 4,
        seconds: 218,
        longest: 62,
        goalsFor: 3,
        goalsAgainst: 0,
      };
      Object.assign(me, played, {
        shiftStarts: [2, 75, 190, 320],
        shiftSeconds: [58, 47, 62, 51],
      });
      for (const { games } of data.evidence?.personal ?? [])
        for (const { id, clips } of games)
          if (id === `scrimmage-${session.date}`)
            for (const clip of clips) clip.print = { number: 8, color: 2 };
      // The review and the film speak of the same sweater and the same shifts.
      for (const review of data.reviews ?? [])
        if (review.gameId === `scrimmage-${session.date}`)
          Object.assign(review, played);
      for (const route of [
        ...(session.routes ?? []),
        ...(session.positions ?? []),
      ])
        if (route.number === before)
          Object.assign(route, { number: 8, color: 2 });
    }
  },
};
