/** His night: the ticket one player who is in gets before the game, and the word that the room changed. */

import { IM_LATE, lockerRoomName, runningLateWords } from "../copy";
import type { Core } from "../core/module";
import { playerPaths } from "../core/player-paths";
import { gameRinkPath, rinkGuideFor } from "../core/rink-guides";
import { type Fact, name, press, type Rows, ticket } from "../discord/parts";
import { webUrl } from "../discord-layout";
import { lineEmoji } from "../emojis";
import type { SessionConfig } from "../model";
import { nameOf, numberOf } from "../people/facts";
import { yoursPicture } from "../pictures/game";
import { orWords } from "../pictures/post";
import type { Message } from "../protocol";
import { reservationArrival } from "../session-state";
import { hollowFact, slotAt } from "../sharpening/words";
import { summaries } from "../training/summary";
import { type AnswerRow, isLate, leavesEarly } from "./availability";
import { shirtColors } from "./coaching/replay-print";
import { sweaterAsk } from "./coaching/sweater-asks";
import { type DmGame, DUTY_YOURS, dmId, remindersButton } from "./dm-messages";
import { gameDuties } from "./duties";
import { slotKind, slotLine } from "./lineup-slots";
import { targetSession } from "./offer-store";
import type { TeamRoom } from "./rink/room";
import { publishedSpot, readRoster } from "./roster";
import {
  inClubColor,
  sweaterFact,
  sweaterKit,
  sweaterRow,
} from "./sweater-discord";
import { wordsAlone } from "./ticket/buttons";
import { DRESSED_BEFORE, faceOf } from "./ticket/night";
import { clock } from "./ticket/times";
import { kitFact } from "./ticket/week";

const listed = (names: readonly string[]) =>
  names.length > 1
    ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
    : (names[0] ?? "");

/** His place in the published lineup: the word on his ticket, and the line that says who with. */
function placeOf(core: Core, gameId: string, personId: string) {
  const { sql } = core.storage;
  const spot = publishedSpot(sql, gameId, personId);
  const none = { word: "You are in", fact: undefined };
  if (!spot) return none;
  const kind = slotKind(spot.slot);
  if (kind === "goal")
    return {
      word: "In goal",
      fact: ["goalie_start", "", "You are in goal"] as Fact,
    };
  if (kind === "spare")
    return { ...none, fact: ["roster_spare", "", "You are a spare"] as Fact };
  if (kind !== "line" && kind !== "pair") return none;
  const line = slotLine(spot.slot);
  const out = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM availability WHERE game_id = ? AND status = 'out'",
        gameId,
      )
      .toArray()
      .map((row) => row.person_id),
  );
  const mates = (readRoster(sql, gameId)?.publishedSlots ?? [])
    .filter(
      (one) =>
        one.personId !== personId &&
        !out.has(one.personId) &&
        slotKind(one.slot) === kind &&
        slotLine(one.slot) === line,
    )
    .map((one) => name(nameOf(sql, one.personId)));
  const word = kind === "line" ? `Line ${line}` : `D pair ${line}`;
  return {
    word,
    fact: [
      kind === "line" ? lineEmoji(line) : "pos_d",
      word,
      mates.length ? `with ${listed(mates)}` : "",
    ] as Fact,
  };
}

/** A session on the day of the game, not the one of last week. */
const DAY = 24 * 60 * 60;

const roomWords = (label: string) =>
  name(lockerRoomName(label).replace(/^Locker room/, "room"));

const guideButton = (core: Core, game: DmGame) => {
  const guildId = core.storage.kv.get<string>("guild-id");
  return guildId && rinkGuideFor(game.rink)
    ? press("guide", webUrl(gameRinkPath(game.id), guildId))
    : undefined;
};

/** The slot he holds in the session before this game, while his skates are still to come in. */
function slotBefore(core: Core, game: DmGame, personId: string, now?: number) {
  const { sql } = core.storage;
  const held = sql
    .exec<{
      slot: number;
      hollow_id: string;
      hollow_change: number;
      config: string;
    }>(
      `SELECT r.slot, r.hollow_id, r.hollow_change, s.config FROM reservations r
       JOIN profiles p ON p.discord_id = r.user_id JOIN sessions s ON s.id = r.session_id
       WHERE p.person_id = ? AND r.completed_at IS NULL AND s.config->>'startsAt' BETWEEN ? AND ?`,
      personId,
      game.starts_at - DAY,
      game.starts_at,
    )
    .toArray()
    .map((row) => ({ ...row, config: JSON.parse(row.config) as SessionConfig }))
    .filter((one) => !one.config.cancelled);
  const before = targetSession(
    held.map((one) => one.config),
    game,
  );
  const mine = held.find((one) => one.config === before);
  if (!mine) return undefined;
  const at = reservationArrival(
    mine.config.startsAt,
    mine,
    mine.config.slotMinutes,
  );
  if (now !== undefined && now > at) return undefined;
  const back = mine.hollow_change
    ? "back after the last pair"
    : `back at ${clock(slotAt(mine.config, mine.slot + 1), game.time_zone)}`;
  return {
    in: `skates in at ${clock(at, game.time_zone)}`,
    fact: hollowFact(mine.hollow_id, `, slot ${mine.slot + 1}, ${back}`),
  };
}

/** The plan a Captain or an Alternate saved for this practice, with him in it. */
function practicePlan(core: Core, game: DmGame, personId: string) {
  const row = core.storage.sql
    .exec<{ owner_person: string; plan: string }>(
      `SELECT s.owner_person, s.plan FROM hone_skates s
       WHERE s.team_id=?1 AND s.staff=1 AND s.plan<>'null'
         AND json_extract(s.plan,'$.on')=?2
         AND (s.owner_person=?3 OR EXISTS
           (SELECT 1 FROM hone_skaters m WHERE m.skate=s.id AND m.person_id=?3))
       ORDER BY s.at DESC, s.id DESC LIMIT 1`,
      game.team_id,
      game.starts_at,
      personId,
    )
    .toArray()[0];
  if (!row) return undefined;
  const { drills } = JSON.parse(row.plan) as { drills: number[] };
  const minutes = drills.reduce(
    (sum, i) => sum + (summaries[i]?.minutes ?? 0),
    0,
  );
  return {
    title: `${name(nameOf(core.storage.sql, row.owner_person).split(" ")[0] ?? "")}’s plan`,
    minutes,
  };
}

const planButton = (core: Core, game: DmGame, title: string) => {
  const guildId = core.storage.kv.get<string>("guild-id");
  if (!guildId) return undefined;
  const url = new URL(webUrl(playerPaths.hone, guildId));
  url.searchParams.set("team", game.team_id);
  url.searchParams.set("section", "shared");
  return press("openplan", url.href, { label: title });
};

/** The game and its rink in one line, which the picture does not say. */
const gameFact = (game: DmGame, room = ""): Fact => [
  "rink",
  "",
  [
    `${clock(game.starts_at, game.time_zone)}${game.opponent ? ` vs ${name(game.opponent)}` : ""}`,
    game.rink.trim() && name(game.rink.trim()),
    room,
  ]
    .filter(Boolean)
    .join(", "),
];

/** The plan a practice has for him, as the button that opens it. */
export const planOf = (core: Core, game: DmGame, personId: string) => {
  const plan =
    game.kind === "practice" ? practicePlan(core, game, personId) : undefined;
  return plan && planButton(core, game, plan.title);
};

export function nightMessage(
  core: Core,
  game: DmGame,
  personId: string,
  given: {
    mine?: Pick<AnswerRow, "status" | "timing" | "running_late_minutes"> | null;
    room?: TeamRoom;
    /** Set when the message is redrawn; after the start it has no buttons. */
    now?: number;
    /** "Change sweater" was pressed: the question stands again. */
    asking?: boolean;
  } = {},
): Message {
  const { sql } = core.storage;
  const { mine } = given;
  const out = mine?.status === "out";
  const practice = game.kind === "practice";
  const place = placeOf(core, game.id, personId);
  const label = given.room?.label?.trim() ?? "";
  const room = label && roomWords(label);
  const when = practice
    ? `on the ice ${clock(game.starts_at, game.time_zone)}`
    : `dressed by ${clock(game.starts_at - DRESSED_BEFORE, game.time_zone)}`;
  // His skates come first; the room then stands beside the rink.
  const skates = out ? undefined : slotBefore(core, game, personId, given.now);
  // A practice names its room beside the rink.
  const say = `${name(game.team_name)}: ${
    out
      ? "you are out"
      : [skates?.in, when, !skates && !practice && room]
          .filter(Boolean)
          .join(", ")
  }`;
  const duties = gameDuties(sql, game.id)
    .filter((duty) => duty.personId === personId)
    .map(({ duty }): Fact => [`duty_${duty}`, "", DUTY_YOURS[duty]]);
  const plan =
    practice && !out ? practicePlan(core, game, personId) : undefined;
  const where = [game.rink.trim() && name(game.rink.trim()), room]
    .filter(Boolean)
    .join(", ");
  const now = given.now ?? Math.floor(Date.now() / 1000);
  const ask = sweaterAsk(sql, game.id, personId, now);
  // What he said stays on the ticket after the start, when nothing is asked any more.
  const told =
    ask ??
    sweaterAsk(sql, game.id, personId, Math.min(now, game.starts_at - 1));
  const asking = !!ask && (!ask.said || !!given.asking);
  const said = asking ? undefined : told?.said;
  const worn = said && told && sweaterFact(said, told, game.jersey ?? "");
  // His own word takes the place of the color everyone was told.
  const jersey = worn
    ? // The line that says he is the goalie already says it.
      !(said?.answer === "goal" && place.word === "In goal") && worn
    : kitFact(game, false);
  const facts: (Fact | false | undefined)[] = out
    ? [gameFact(game)]
    : [
        skates?.fact,
        practice && !!where && ["rink", "", where],
        practice && kitFact(game, false),
        place.fact,
        // A teammate's report names who to ask; a room from the rink needs no source.
        !!label &&
          given.room?.source === "team" && [
            "locker",
            "",
            `Room from ${name(given.room.reportedBy || "a teammate")}`,
          ],
        !!plan?.minutes && ["drill", plan.title, `${plan.minutes} minutes`],
        ...duties,
        !!mine &&
          isLate(mine.timing) && [
            "answer_late",
            "",
            runningLateWords(mine.running_late_minutes),
          ],
        !!mine &&
          leavesEarly(mine.timing) && ["answer_early", "", "Leaves early"],
        !practice && (worn || !skates) && jersey,
        !practice && gameFact(game, skates && room),
      ];
  const guildId = core.storage.kv.get<string>("guild-id") ?? "";
  const id = (action: string) => dmId(guildId, `gd:${game.id}`, action);
  const guide = guideButton(core, game);
  const answers = out
    ? [press("in", id("in"))]
    : [press("late", id("late"), { label: IM_LATE }), press("drop", id("out"))];
  // The plan and the rink guide are behind More, so what he may press now stands on one line.
  const shown = [
    wordsAlone([
      ...answers,
      ...(guide || plan ? [press("more", id("more"))] : []),
      ...(worn && ask ? [press("sweaterchange", id("sweater-change"))] : []),
    ]),
  ];
  // After puck drop there is nothing left to answer; only the way in stays.
  const buttons =
    given.now !== undefined && given.now >= game.starts_at
      ? [[guide ?? remindersButton(guildId).components[0]]]
      : shown;
  const number = numberOf(sql, personId, game.team_id);
  // The picture wears what he said, also while he is asked to change it.
  const own =
    told?.said?.answer === "worn"
      ? {
          number: String(told.said.number),
          kit: sweaterKit(told.said.color, told, game.jersey ?? ""),
          color: told.said.color,
        }
      : {
          number,
          kit: game.jersey === "light" ? ("light" as const) : ("dark" as const),
        };
  return ticket({
    face: orWords(() => {
      const picture = yoursPicture(core, game, {
        who: nameOf(sql, personId),
        ...(own.number && { number: own.number }),
        kit: own.kit,
        // The picture never says he is in once he said he is not.
        word: out ? "You are out" : practice ? "Practice" : place.word,
        ...(label && { room: roomWords(label) }),
      });
      if (!picture) return;
      const club =
        own.color !== undefined && inClubColor(picture.data.us, own.color)
          ? shirtColors[own.color]?.toLowerCase()
          : undefined;
      // In the club's own color the words are those of the jersey line.
      // A press keeps the picture only while its words are the same, so they name the sweater.
      return {
        ...picture,
        data: { ...picture.data, ...(club && { kit: "club" as const }) },
        alt: [`${picture.alt},`, `${club ?? own.kit} sweater`, own.number]
          .filter(Boolean)
          .join(" "),
      };
    }),
    say,
    facts: facts as Fact[],
    buttons: buttons as unknown as Rows,
    ...(ask && asking && { below: sweaterRow(ask, id) }),
  });
}

/** The room the message named is not the room any more. */
export function newRoomMessage(
  core: Core,
  game: DmGame,
  label: string,
  was: string,
): Message {
  // A rink with no guide leaves the one answer a new room may change.
  const button =
    guideButton(core, game) ??
    press(
      "drop",
      dmId(
        core.storage.kv.get<string>("guild-id") ?? "",
        `gd:${game.id}`,
        "out",
      ),
    );
  return ticket({
    face: orWords(() => faceOf(core, game, "room", "Room", label)),
    say: `${name(game.team_name)}: ${roomWords(label)} now, not ${roomWords(was).replace(/^room /, "")}`,
    facts: [gameFact(game)],
    buttons: [[button]] as unknown as Rows,
  });
}
