// @ts-check
// A season of film for Reviews: several habits, games, scrimmages, open ice.

import { sessions } from "./hone-replay-fixture.mjs";

/** @import {Harness} from "./hone-browser-fixture.mjs" */

const evenings = sessions(false)
  .slice(0, 2)
  .map((session, n) => ({
    ...session,
    date: ["2026-11-29", "2026-11-15"][n],
    startsAt: [1796007600, 1794798000][n],
  }));

/** Adds dates to what the page reads. Call it before the page opens, after
 * `mockHone`, with `drawn` for the stills.
 * @param {Harness} t */
export const manyDates = ({ page }) =>
  page.addInitScript((played) => {
    const send = window.fetch;
    window.fetch = async (input, init) => {
      const answer = await send(input, init);
      const from = input instanceof Request ? input : undefined;
      const { pathname } = new URL(from?.url ?? String(input), location.href);
      const read = (init?.method ?? from?.method ?? "GET") === "GET";
      if (!read || !answer.ok || !/^\/api\/[^/]+\/hone$/.test(pathname))
        return answer;
      const data = await answer.json();
      const first = data.evidence?.personal?.[0]?.games?.[0];
      const [film] = data.replays ?? [];
      if (first?.clips?.length && film) {
        const [good, bad] = first.clips;
        data.scrimmages = { sessions: played };
        const [session] = played;
        /** @param {string} id @param {string} title @param {number} at */
        const game = (id, title, at) => ({ id, title, at });
        const final = game(first.id, first.title, first.at);
        const hawks = game("r3", "Fog Hawks", 1795464000);
        const eagles = game("r4", "Eagles", 1794859200);
        const inside = {
          ...game(`scrimmage-${session.date}`, "", session.startsAt),
          session: "scrimmage",
        };
        /** @param {any} on @param {string} habit @param {boolean[]} clips */
        const date = (on, habit, ...clips) => ({
          ...on,
          print: first.print,
          hits: clips.filter(Boolean).length,
          seen: clips.length,
          unclear: 0,
          clips: clips.map((matched, n) => ({
            ...(matched ? good : bad),
            reel: film.id,
            replay: matched ? { start: 33, end: 41 } : { start: 88, end: 96 },
            sequence: matched
              ? { before: 35, after: 39 }
              : { before: 90, after: 94 },
            stills: { before: 0, at: 1, after: 2 },
            id:
              on.id === first.id
                ? n
                  ? bad.id
                  : good.id
                : `${habit}.${on.id}.${n}`,
          })),
        });
        /** @param {string} key @param {any[]} games */
        const habit = (key, ...games) => ({
          key,
          games,
          hits: games.reduce((sum, g) => sum + g.hits, 0),
          seen: games.reduce((sum, g) => sum + g.seen, 0),
          unclear: 0,
        });
        const seen = [
          habit(
            "onTime",
            date(final, "onTime", true, false),
            date(inside, "onTime", false, true),
            date(hawks, "onTime", true),
          ),
          habit(
            "touch",
            date(hawks, "touch", true, false, true),
            date(eagles, "touch", true),
          ),
          habit("change", date(eagles, "change", false, true)),
        ];
        data.evidence.personal = seen;
        data.replays.push(
          {
            ...film,
            id: "game-r1",
            game: "r1",
            kind: "game",
            opponent: "Northshore",
            startsAt: 1796673600,
          },
          {
            ...film,
            id: "game-10000000-0000-4000-8000-000000000002",
            game: "ice-10000000-0000-4000-8000-000000000002",
            kind: "practice",
            opponent: "Stick and Puck",
            sessionId: "a".repeat(32),
            myNumber: 85,
            myColor: 14,
            startsAt: 1796000000,
          },
        );
      }
      return new Response(JSON.stringify(data), {
        status: answer.status,
        headers: { "content-type": "application/json" },
      });
    };
  }, evenings);
