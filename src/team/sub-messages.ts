/** What one person asked to sub reads: the request, and what became of it. The same message throughout. */

import { firstYes, YES_ELSEWHERE } from "../copy";
import { enqueueNotice } from "../core/delivery";
import { gameDateTime, weekdayOf } from "../core/game-clock";
import type { Core } from "../core/module";
import { gameRinkPath, rinkGuideFor } from "../core/rink-guides";
import {
  type Button,
  type Fact,
  name,
  press,
  sentence,
  ticket,
} from "../discord/parts";
import { webUrl } from "../discord-layout";
import { nameOf, namesOf, numberOf } from "../people/facts";
import { gamePicture, yoursPicture } from "../pictures/game";
import type { GameSpec } from "../pictures/spec";
import type { Message } from "../protocol";
import { DEFAULT_TIMEZONE } from "../zones";
import { cannotContact } from "./contact";
import { tableExists } from "./games";
import { teamMembership } from "./league/matching";
import { meId } from "./my-games";
import { effectiveRank, type RankRoles } from "./ranks";
import { askEditPrefix, canUndo, placesOf, subbingThen } from "./sub-asks";
import { clock, dayClock } from "./ticket/times";
import { benchCount } from "./waitlist";

type Row = {
  id: string;
  game_id: string;
  kind: "skater" | "goalie";
  mode: "all" | "order";
  state: "asking" | "filled" | "stopped" | "ended";
  started_by: string;
  mine: string;
  until: number | null;
  answered_by: string | null;
};

export const dmId = (guildId: string, askId: string, action: string) =>
  `tm:dm:${guildId}:${askId}:${action}`;

const first = (core: Core, personId: string) =>
  name(nameOf(core.storage.sql, personId).split(" ")[0] ?? "");

/** "Hollander, their Captain," where they wear that team's C or A, else the name alone. */
function lettered(core: Core, said: string, personId: string, teamId: string) {
  const settings = core.storage.kv.get<RankRoles>("settings");
  const rank =
    settings && effectiveRank(core.storage.sql, settings, personId, teamId);
  return rank === "captain"
    ? `${said}, their Captain,`
    : rank === "alternate"
      ? `${said}, their Alternate,`
      : said;
}

const skatersIn = (n: number) => (n === 1 ? "1 skater" : `${n} skaters`);

/** Undefined once the ask or its game is gone, or the person was never in it. */
export function askView(
  core: Core,
  askId: string,
  personId: string,
  moved = false,
): Message | undefined {
  const { sql, kv } = core.storage;
  const guildId = kv.get<string>("guild-id");
  const ask = sql
    .exec<Row>(
      `SELECT a.id, a.game_id, a.kind, a.mode, a.state, a.started_by, p.state AS mine, p.until, p.answered_by
       FROM sub_asks a JOIN sub_ask_people p ON p.ask_id = a.id WHERE a.id = ? AND p.person_id = ?`,
      askId,
      personId,
    )
    .toArray()[0];
  const game =
    ask &&
    (sql
      .exec("SELECT * FROM games WHERE id = ?", ask.game_id)
      .toArray()[0] as unknown as
      | Parameters<typeof gamePicture>[1]
      | undefined);
  if (!guildId || !ask || !game) return;
  const team =
    sql
      .exec<{ name: string }>(
        "SELECT name FROM teams WHERE id = ?",
        game.team_id,
      )
      .toArray()[0]?.name ?? "";
  const goalie = ask.kind === "goalie";
  // On the day itself, in the game's time zone, it is tonight.
  const tonight = gameDateTime(Date.now() / 1000, game.time_zone)
    .toPlainDate()
    .equals(gameDateTime(game.starts_at, game.time_zone).toPlainDate());
  const when = tonight
    ? `tonight, ${clock(game.starts_at, game.time_zone)}`
    : dayClock(game.starts_at, game.time_zone);
  /** Without the hour, where the line only says which game. */
  const night = tonight ? "tonight" : when;
  const listed = `${tonight ? "T" + when.slice(1) : when}${game.opponent ? ` vs ${name(game.opponent)}` : ""}`;
  const captain = first(core, ask.started_by);
  const button = (action: "undo" | "drop", to: string) =>
    press(action, dmId(guildId, ask.id, to));
  const subs = press("subs", meId({ dm: true, guildId }, "-", "sub-prefs"));
  const guide =
    rinkGuideFor(game.rink) &&
    press("guide", webUrl(gameRinkPath(game.id), guildId));
  /** The empty seat, the picture saying it to the one who reads. */
  const wanted = (): GameSpec | undefined => {
    const spec = gamePicture(core, game);
    const word = goalie ? "Goalie wanted" : "Skater wanted";
    return (
      spec && {
        face: "hole",
        alt: `${word}, ${spec.alt}`,
        data: { ...spec.data, seat: ask.kind, word, asked: true },
      }
    );
  };
  const facts: (Fact | false)[] = [
    Boolean(game.rink) && ["rink", "", name(game.rink)],
    Boolean(game.opponent) && [
      "people",
      "",
      `vs ${name(game.opponent ?? "")}, ${skatersIn(benchCount(sql, game.id).skaters.in)} in`,
    ],
    (game.jersey === "dark" || game.jersey === "light") && [
      game.jersey === "dark" ? "jersey_dark" : "jersey_light",
      "",
      `${game.jersey === "dark" ? "Dark" : "Light"} jersey`,
    ],
  ];
  /** A yes elsewhere at this hour: said here, with both answers still to press. */
  const clash = (say: string) =>
    sentence({
      say,
      note: listed,
      buttons: [
        press("mein", dmId(guildId, ask.id, "sub-accept")),
        press("cant", dmId(guildId, ask.id, "sub-decline")),
      ],
    });
  const theirs = `${name(team)}: ${YES_ELSEWHERE.charAt(0).toLowerCase()}${YES_ELSEWHERE.slice(1)}`;
  if (moved) {
    const day = weekdayOf(
      gameDateTime(game.starts_at, game.time_zone).toPlainDate(),
    );
    return clash(
      `${name(team)}: ${day} moved to ${clock(game.starts_at, game.time_zone)}. You have another game then`,
    );
  }
  // Their own yes was held back with a warning; the next press says it.
  const warned =
    tableExists(sql, "sub_ask_claims") &&
    sql
      .exec(
        "SELECT 1 FROM sub_ask_claims c JOIN profiles r ON r.discord_id = c.discord_id WHERE c.ask_id = ? AND r.person_id = ? AND c.state = 'clash'",
        ask.id,
        personId,
      )
      .toArray().length > 0;
  const seated =
    ask.mine === "accepted" &&
    sql
      .exec(
        "SELECT 1 FROM availability WHERE game_id = ? AND person_id = ? AND status = 'in'",
        game.id,
        personId,
      )
      .toArray().length > 0;
  if (seated)
    return ticket({
      face: yoursPicture(core, game, {
        who: namesOf(sql, [personId]).get(personId) ?? "",
        number: numberOf(sql, personId, game.team_id) || undefined,
        word: goalie ? "In goal" : "In",
      }),
      say: `${name(team)}: you are ${goalie ? "in goal" : "playing"} ${when}`,
      note: `Ask for ${captain}`,
      facts: facts.filter((fact) => fact !== false),
      buttons: guide
        ? [button("drop", "sub-decline"), guide]
        : [button("drop", "sub-decline")],
    });
  // A no gives way to who took the spot, and one said for them to any outcome.
  const undo =
    ask.mine === "declined" &&
    canUndo(sql, ask.id, personId, Math.floor(Date.now() / 1000));
  // Warned over a no said for them: the warning, not that no.
  const again =
    warned &&
    ask.mine === "declined" &&
    ask.answered_by !== null &&
    ask.state === "asking";
  if (
    !again &&
    (undo ||
      ask.mine === "accepted" ||
      (ask.mine === "declined" &&
        (ask.state === "asking" ||
          (ask.state !== "filled" && !ask.answered_by))))
  ) {
    const asker = nameOf(sql, ask.started_by).split(" ")[0] ?? "";
    const block = press("block", dmId(guildId, ask.id, "sub-block"), {
      label: `No more asks from ${asker}`.slice(0, 80),
    });
    return sentence({
      // Said for them, or a yes taken back: their own word it was not.
      say: ask.answered_by
        ? `${name(team)}: ${captain} put you down as out ${night}`
        : `${name(team)}: ${captain} knows you can't play ${night}`,
      buttons: ask.answered_by
        ? [subs]
        : undo
          ? [button("undo", "sub-undo"), block]
          : [subs, block],
    });
  }
  if (ask.state === "filled" || ask.mine === "taken") {
    // Who plays is for the team's own people.
    if (!teamMembership(sql, game.team_id).some((m) => m.personId === personId))
      return sentence({
        say: `${name(team)}: the spot is filled`,
        buttons: [subs],
      });
    const who = sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM sub_ask_people WHERE ask_id = ? AND state = 'accepted' LIMIT 1",
        ask.id,
      )
      .toArray()[0]?.person_id;
    return sentence({
      say: who
        ? `${name(team)}: never mind, ${first(core, who)} ${goalie ? "is in goal" : "plays"} ${night}`
        : `${name(team)}: never mind, the spot is filled`,
      buttons: [subs],
    });
  }
  if (ask.state !== "asking")
    return sentence({
      say: `${name(team)}: never mind, nobody is needed`,
      note: listed,
      buttons: [subs],
    });
  const elsewhere = subbingThen(sql, personId, game.id);
  if (elsewhere)
    return sentence({
      say: `${name(team)}, ${when}`,
      note: `You are ${elsewhere.kind === "goalie" ? "in goal" : "playing"} for the ${name(elsewhere.team)} then`,
      buttons: [press("cant", dmId(guildId, ask.id, "sub-decline"))],
    });
  if (warned) return clash(theirs);
  const others = sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sub_ask_people WHERE ask_id = ? AND state = 'asked'",
      ask.id,
    )
    .one().n;
  return askMessage(guildId, ask.id, {
    team,
    goalie,
    when,
    captain: lettered(core, captain, ask.started_by, game.team_id),
    asked: others,
    // What is left of the places, without saying whose the others are.
    places:
      placesOf(sql, ask.id) -
      sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM sub_ask_people WHERE ask_id = ? AND state = 'accepted'",
          ask.id,
        )
        .one().n,
    until: ask.mode === "order" ? ask.until : null,
    zone: game.time_zone,
    face: wanted(),
    facts: facts.filter((fact) => fact !== false),
    guide: guide || undefined,
  });
}

/** The request itself: who asks, for which game, and I'm in or Can't. */
export function askMessage(
  guildId: string,
  askId: string,
  ask: {
    team: string;
    goalie: boolean;
    when: string;
    captain: string;
    asked: number;
    /** How many yeses the ask still takes; one where it is not said. */
    places?: number;
    until: number | null;
    /** The game's own zone, for the hour the ask ends. */
    zone?: string;
    face?: GameSpec;
    facts?: readonly Fact[];
    guide?: Button;
  },
): Message {
  const mein = press("mein", dmId(guildId, askId, "sub-accept"));
  const cant = press("cant", dmId(guildId, askId, "sub-decline"));
  return ticket({
    face: ask.face,
    say: `${name(ask.team)}: ${ask.goalie ? "goal" : "skate"} ${ask.when}?`,
    note: `${ask.captain} is asking. ${
      ask.asked > 1
        ? `${ask.asked} are asked, the ${firstYes(ask.places ?? 1)}`
        : ask.until
          ? `Only you are asked, until ${clock(ask.until, ask.zone ?? DEFAULT_TIMEZONE)}`
          : "The first yes plays"
    }`,
    facts: ask.facts,
    buttons: ask.guide ? [mein, cant, ask.guide] : [mein, cant],
  });
}

const EDIT_ID = new RegExp(`^${askEditPrefix}([0-9a-f-]{36}):(\\d{17,20})$`);

const sentTo = (core: Core, askId: string, discordId: string) =>
  core.storage.sql
    .exec<{
      person_id: string;
      channel_id: string | null;
      message_id: string | null;
    }>(
      "SELECT p.person_id, p.channel_id, p.message_id FROM sub_ask_people p JOIN profiles r ON r.person_id = p.person_id WHERE p.ask_id = ? AND r.discord_id = ?",
      askId,
      discordId,
    )
    .toArray()[0];

/** A moved game that now clashes: told to the sub alone, once per move. */
export function tellClash(core: Core, askId: string, discordId: string) {
  const sent = sentTo(core, askId, discordId);
  const message = sent && askView(core, askId, sent.person_id, true);
  if (!message) return;
  enqueueNotice(
    { sql: core.storage.sql },
    {
      id: `sub-moved:${askId}:${discordId}:${Date.now()}`,
      userId: discordId,
      ring: "dm.ask",
      startsAt: null,
      module: "team",
      at: Date.now(),
      message,
    },
  );
}

/** Where an edit of a request goes; undefined for any other notice. */
export function askEdit(core: Core, noticeId: string) {
  const [, askId, discordId] = EDIT_ID.exec(noticeId) ?? [];
  if (!askId || !discordId) return undefined;
  const sent = sentTo(core, askId, discordId);
  return sent?.channel_id && sent.message_id
    ? { channelId: sent.channel_id, messageId: sent.message_id }
    : ("drop" as const);
}

export function askEditReady(core: Core, noticeId: string): "send" | "drop" {
  const [, askId = "", discordId = ""] = EDIT_ID.exec(noticeId) ?? [];
  const sent = sentTo(core, askId, discordId);
  const message = sent && askView(core, askId, sent.person_id);
  const asker = core.storage.sql
    .exec<{ started_by: string }>(
      "SELECT started_by FROM sub_asks WHERE id = ?",
      askId,
    )
    .toArray()[0]?.started_by;
  // Blocked since it was queued.
  if (!message || cannotContact(core.storage.sql, asker ?? "", sent.person_id))
    return "drop";
  core.storage.sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(message),
    noticeId,
  );
  return "send";
}
