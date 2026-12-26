/** What the Captain or Alternate who asked reads: one message of an ask, edited as it goes. */

import { firstYes, REQUEST_OUT_OF_DATE, SPOT_TAKEN } from "../copy";
import { clock, gameDateTime } from "../core/game-clock";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { gameRinkPath } from "../core/rink-guides";
import {
  alert,
  list,
  name,
  only,
  pick,
  press,
  sentence,
  ticket,
} from "../discord/parts";
import { webUrl } from "../discord-layout";
import { InputError } from "../errors";
import { nameOf, namesOf, numberOf } from "../people/facts";
import { gamePicture, yoursPicture } from "../pictures/game";
import { orWords } from "../pictures/post";
import type { Message } from "../protocol";
import { sha256Hex } from "../sha256";
import type { CardGame } from "./card";
import type { TeamHandler } from "./discord";
import { queueAnsweredFor } from "./nudges";
import { personOf } from "./positions";
import { quietTimes } from "./posts";
import { effectiveRank, type RankRoles } from "./ranks";
import {
  ASK_MORE_AT_ONCE,
  captainPrefix,
  newerAsk,
  placesOf,
  queueCaptain,
  replyAskFor,
  spotTaken,
  startAsk,
  stopAsk,
} from "./sub-asks";
import { dmId } from "./sub-messages";
import { allowed, askable, codeFor, values } from "./subs-discord";
import { redrawn } from "./ticket/answers";
import { faceOf } from "./ticket/night";
import { dayClock } from "./ticket/times";
import { benchCount } from "./waitlist";

type Ask = {
  id: string;
  game_id: string;
  kind: "skater" | "goalie";
  position: string | null;
  state: "asking" | "filled" | "stopped" | "ended";
  started_by: string;
  captain_channel: string | null;
  captain_message: string | null;
};

const nowSeconds = () => Math.floor(Date.now() / 1000);
const ref = (personId: string) =>
  sha256Hex(new TextEncoder().encode(personId)).slice(0, 8);

/** "tonight" on the game's own day, else its day and hour. */
function nightOf(game: { starts_at: number; time_zone: string }) {
  const day = (seconds: number) =>
    gameDateTime(seconds, game.time_zone).toPlainDate();
  return day(nowSeconds()).equals(day(game.starts_at))
    ? "tonight"
    : dayClock(game.starts_at, game.time_zone);
}

const askOf = (core: Core, askId: string) =>
  core.storage.sql
    .exec<Ask>("SELECT * FROM sub_asks WHERE id = ?", askId)
    .toArray()[0];

const first = (core: Core, personId: string) =>
  nameOf(core.storage.sql, personId).split(" ")[0] ?? "";

/** Who could still be asked for this spot: not asked before, reachable, and free. */
function free(core: Core, ask: Ask, discordId: string) {
  const { sql } = core.storage;
  const game = sql
    .exec<{ id: string; team_id: string; starts_at: number }>(
      "SELECT id, team_id, starts_at FROM games WHERE id = ?",
      ask.game_id,
    )
    .toArray()[0];
  if (!game) return [];
  return askable(
    sql,
    game as Parameters<typeof askable>[1],
    codeFor(ask.kind, ask.position),
    nowSeconds(),
    discordId,
  ).filter(
    (one) => !one.off && !one.out && !one.clash && personOfAccount(sql, one),
  );
}
const personOfAccount = (sql: SqlStorage, one: { personId: string }) =>
  sql.exec("SELECT 1 FROM profiles WHERE person_id = ?", one.personId).toArray()
    .length > 0;

const discordOf = (core: Core, personId: string) =>
  core.storage.sql
    .exec<{ discord_id: string }>(
      "SELECT discord_id FROM profiles WHERE person_id = ?",
      personId,
    )
    .toArray()[0]?.discord_id ?? "";

/** How many yeses an ask still lacks: none once the team holds every spot without them. */
function lacking(sql: SqlStorage, ask: Ask) {
  if (spotTaken(sql, ask)) return 0;
  const { n } = sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sub_ask_people WHERE ask_id = ? AND state = 'accepted'",
      ask.id,
    )
    .one();
  return Math.max(0, placesOf(sql, ask.id) - n);
}

/** Who said yes, and where they will be; undefined while nobody has. */
function whoIsIn(core: Core, ask: Ask, night: string) {
  const who = core.storage.sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM sub_ask_people WHERE ask_id = ? AND state = 'accepted' ORDER BY seq",
      ask.id,
    )
    .toArray()
    .map((one) => name(first(core, one.person_id)));
  if (!who.length) return;
  return `${list(who)} ${who.length === 1 ? "is" : "are"} ${ask.kind === "goalie" ? "in goal" : "playing"} ${night}`;
}
/** Who is in and how many spots are left, while one is taken and one still open. */
function partly(core: Core, ask: Ask, night: string) {
  const playing = whoIsIn(core, ask, night);
  const left = lacking(core.storage.sql, ask);
  return playing && left
    ? `${playing}. ${left} ${left === 1 ? "spot" : "spots"} left`
    : undefined;
}

/** Under "are asked": who is already in, and how many yeses still play. */
function underAsked(core: Core, ask: Ask, night: string, asked: number) {
  return (
    [
      partly(core, ask, night),
      asked > 1 && `The ${firstYes(lacking(core.storage.sql, ask))}`,
    ]
      .filter(Boolean)
      .join("\n") || undefined
  );
}

/** The lines under "are asked" for the day's message. */
export function askedNote(core: Core, askId: string, asked: number) {
  const ask = askOf(core, askId);
  const game =
    ask &&
    core.storage.sql
      .exec<{ starts_at: number; time_zone: string }>(
        "SELECT starts_at, time_zone FROM games WHERE id = ?",
        ask.game_id,
      )
      .toArray()[0];
  return ask && game ? underAsked(core, ask, nightOf(game), asked) : undefined;
}

/** Undefined once the ask or its game is gone, or its asker no longer wears that team's C or A. */
export function captainView(core: Core, askId: string): Message | undefined {
  const { sql, kv } = core.storage;
  const guildId = kv.get<string>("guild-id");
  const ask = askOf(core, askId);
  const game =
    ask &&
    (sql
      .exec("SELECT * FROM games WHERE id = ?", ask.game_id)
      .toArray()[0] as unknown as
      | (Parameters<typeof gamePicture>[1] & { status: string })
      | undefined);
  if (!guildId || !ask || !game) return;
  const settings = kv.get<RankRoles>("settings");
  if (settings) {
    const rank = effectiveRank(sql, settings, ask.started_by, game.team_id);
    if (rank !== "captain" && rank !== "alternate") return;
  }
  const team = name(
    sql
      .exec<{ name: string }>(
        "SELECT name FROM teams WHERE id = ?",
        game.team_id,
      )
      .toArray()[0]?.name ?? "",
  );
  const goalie = ask.kind === "goalie";
  const night = nightOf(game);
  const open = press("open", webUrl(gameRinkPath(game.id), guildId));
  const to = (action: string, ...refs: string[]) =>
    dmId(guildId, [ask.id, ...refs].join("."), action);
  if (game.status !== "scheduled")
    return sentence({
      say: `${team}: the game is off, nobody is being asked`,
      buttons: [open],
    });

  const people = sql
    .exec<{
      person_id: string;
      state: string;
      until: number | null;
      answered_by: string | null;
      asked_at: number | null;
    }>(
      "SELECT person_id, state, until, answered_by, asked_at FROM sub_ask_people WHERE ask_id = ? ORDER BY seq",
      ask.id,
    )
    .toArray();
  const named = (state: string) =>
    people
      .filter((one) => one.state === state && one.asked_at !== null)
      .map((one) => name(first(core, one.person_id)));
  const others = free(core, ask, discordOf(core, ask.started_by));
  const otherNames = others.map((one) => name(first(core, one.personId)));

  const playing = whoIsIn(core, ask, night);
  const count = partly(core, ask, night);
  if (ask.state === "filled" && !count) {
    const yeses = people.filter((one) => one.state === "accepted");
    const yes = yeses[0];
    if (!yes) return;
    const still = people
      .filter((one) => one.state === "taken" && one.asked_at !== null)
      .map((one) => name(first(core, one.person_id)));
    const one = still.length === 1;
    const filled = orWords(() =>
      goalie
        ? faceOf(
            core,
            game as unknown as CardGame,
            "filled",
            `${first(core, yes.person_id)} is in`,
            "",
          )
        : yoursPicture(core, game, {
            who: namesOf(sql, [yes.person_id]).get(yes.person_id) ?? "",
            number: numberOf(sql, yes.person_id, game.team_id) || undefined,
            word: `${first(core, yes.person_id)} is in`,
          }),
    );
    return ticket({
      face: filled,
      say: `${team}: ${playing}`,
      note: still.length
        ? yes.answered_by
          ? `${list(still)} ${one ? "was" : "were"} still asked. ${one ? "They read" : "Each reads"} that you have it`
          : `${list(still)} ${one ? "is" : "are"} told`
        : undefined,
      buttons: yes.answered_by
        ? [press("undo", to("cap-undo", ref(yes.person_id))), open]
        : [open],
    });
  }

  const asked = people.filter((one) => one.state === "asked");
  if (ask.state === "asking") {
    if (!asked.length) return;
    const who = named("asked");
    const until = Math.max(...asked.map((one) => one.until ?? 0));
    const verb = who.length === 1 ? "is" : "are";
    return alert({
      say: `${team}: ${list(who)} ${verb} asked${until ? ` until ${clock(until, game.time_zone, "context")}` : ""}`,
      note: underAsked(core, ask, night, who.length),
      facts: otherNames.length
        ? [[goalie ? "pos_g" : "people", "Also free", list(otherNames)]]
        : [],
      buttons: others.length
        ? [press("stop", to("cap-stop")), press("askmore", to("cap-more"))]
        : [press("stop", to("cap-stop"))],
    });
  }

  const no = named("declined");
  const notIn = people.filter((one) => one.state !== "accepted");
  const unheard = notIn.filter((one) => one.state !== "waiting");
  // Everybody asked who gave no answer; one passed over unasked (a block, the day's limit) reads the same.
  const silent = (unheard.length ? unheard : notIn).map((one) =>
    name(first(core, one.person_id)),
  );
  const rest = no.length
    ? `${list(no)} can't ${night}`
    : ask.state === "stopped"
      ? playing
        ? "nobody else is being asked"
        : `nobody is being asked ${night}`
      : silent.length
        ? `${list(silent)} did not answer`
        : undefined;
  // Who is in reads under what the others did, so no line runs a yes into "did not answer".
  const said = rest ?? playing;
  const under = rest ? count : undefined;
  // Once a newer ask stands for this spot, this message offers nobody.
  if (newerAsk(sql, ask.id))
    return sentence({ say: `${team}: ${said}`, note: under });
  if (!others.length)
    return sentence({
      say: `${team}: ${said}`,
      note: [under, "Nobody else is free"].filter(Boolean).join("\n"),
      buttons: [open],
    });
  const offer = goalie ? others.slice(0, 1) : others.slice(0, 2);
  const offered = offer.map((one) => name(first(core, one.personId)));
  const spec = goalie ? undefined : gamePicture(core, game);
  const skaters = benchCount(sql, game.id).skaters.in;
  const opening = `${team}: ${
    goalie || playing
      ? said
      : `${skaters === 1 ? "1 skater" : `${skaters} skaters`} for ${night}`
  }`;
  const theyAre = `${list(offered)} ${offered.length === 1 ? "is" : "are"} free`;
  // Who is free reads in the first line while that stays short.
  const fits = `${opening}. ${theyAre}. Ask them?`.length <= 60;
  return alert({
    face: spec && {
      face: "hole",
      alt: spec.alt,
      data: { ...spec.data, seat: "skater" },
    },
    say: fits ? `${opening}. ${theyAre}. Ask them?` : `${opening}. Ask them?`,
    note:
      [
        ...(under ? [under] : []),
        ...(fits ? [] : [theyAre]),
        ...(offered.length > 1 ? ["The first yes plays"] : []),
      ].join("\n") || undefined,
    buttons: [
      press("ask", to("cap-next", ...offer.map((one) => ref(one.personId))), {
        label:
          offer.length === 1
            ? `Ask ${first(core, offer[0]?.personId ?? "")}`
            : "Ask both",
      }),
      press("else", to("cap-else")),
    ],
  });
}

/** Who else, up to three, in a private answer. */
function choose(core: Core, ask: Ask, discordId: string): Message {
  const { sql } = core.storage;
  const guildId = core.storage.kv.get<string>("guild-id") ?? "";
  const others = free(core, ask, discordId).slice(0, 25);
  const goalie = ask.kind === "goalie";
  const game = sql
    .exec<{ starts_at: number; time_zone: string }>(
      "SELECT starts_at, time_zone FROM games WHERE id = ?",
      ask.game_id,
    )
    .toArray()[0];
  if (!others.length || !game)
    return only(sentence({ say: "Nobody else is free" }));
  const asked = sql
    .exec<{ person_id: string; until: number | null }>(
      "SELECT person_id, until FROM sub_ask_people WHERE ask_id = ? AND state = 'asked' ORDER BY seq",
      ask.id,
    )
    .toArray();
  const until = Math.max(0, ...asked.map((one) => one.until ?? 0));
  const who = asked.map((one) => name(first(core, one.person_id)));
  const night = nightOf(game);
  const left = lacking(sql, ask);
  return only(
    sentence({
      say: `Who else for ${night}?`,
      note:
        [
          partly(core, ask, night),
          who.length &&
            `${list(who)} ${who.length === 1 ? "is" : "are"} asked${until ? ` until ${clock(until, game.time_zone)}` : ""}. The ${firstYes(left)}`,
        ]
          .filter(Boolean)
          .join("\n") || undefined,
      select: pick(
        dmId(guildId, ask.id, "cap-pick"),
        goalie ? "Pick goalies to ask" : "Pick players to ask",
        others.map((one) => ({
          label: nameOf(sql, one.personId),
          value: one.personId,
        })),
        undefined,
        ASK_MORE_AT_ONCE,
      ),
    }),
  );
}

/** Asks `personIds` for the spot of `ask`; a new round takes over the asker's message. */
function askThem(
  core: Core,
  ask: Ask,
  me: Parameters<typeof startAsk>[1],
  personIds: string[],
) {
  const { sql } = core.storage;
  const quiet = quietTimes(core);
  if (!quiet) return ask.id;
  if ((ask.state === "filled" && !lacking(sql, ask)) || spotTaken(sql, ask))
    throw new InputError(SPOT_TAKEN);
  if (newerAsk(sql, ask.id)) throw new InputError(REQUEST_OUT_OF_DATE);
  const next = startAsk(
    sql,
    me,
    ask.game_id,
    {
      kind: ask.kind,
      position: ask.position ?? undefined,
      mode: personIds.length === 1 ? "order" : "all",
      personIds,
      too: ask.state === "asking",
      askId: ask.id,
    },
    nowSeconds(),
    quiet,
  );
  if (next.id === ask.id) return ask.id;
  sql.exec(
    "UPDATE sub_asks SET captain_channel = ?, captain_message = ?, started_by = ? WHERE id = ?",
    ask.captain_channel,
    ask.captain_message,
    ask.started_by,
    next.id,
  );
  sql.exec("UPDATE sub_asks SET captain_message = '' WHERE id = ?", ask.id);
  queueCaptain(sql, next.id);
  return next.id;
}

/** A press on the asker's message. Who may is asked again every time; anyone else is answered and changes nothing. */
const captain =
  (action: "stop" | "next" | "more" | "else" | "pick" | "undo"): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    const sql = core.storage.sql;
    const [askId = "", ...refs] = target.subject.split(".");
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const ask = askOf(core, askId);
      const found = ask && allowed(context, ask.game_id);
      if (!ask || !found) return privateAnswer("This request is out of date");
      if ("error" in found) return found.error;
      const me = {
        personId: personOf(sql, context.actor.id) ?? "",
        rank: (team: string) => found.seat.who.rank(team),
      };
      if (action === "more" || action === "else")
        return {
          type: 4,
          data: choose(core, ask, context.actor.id),
        };
      let shown = askId;
      try {
        const quiet = quietTimes(core);
        if (action === "stop") stopAsk(sql, me, askId, nowSeconds());
        else if (action === "undo") {
          const yes = sql
            .exec<{ person_id: string }>(
              "SELECT person_id FROM sub_ask_people WHERE ask_id = ? AND state = 'accepted'",
              askId,
            )
            .toArray()
            .find((one) => ref(one.person_id) === refs[0]);
          if (
            yes &&
            quiet &&
            replyAskFor(
              sql,
              me,
              askId,
              yes.person_id,
              "decline",
              nowSeconds(),
              quiet,
            ).state === "passed"
          ) {
            const rank = found.seat.who.rank(found.game.team_id);
            queueAnsweredFor(
              core,
              ask.game_id,
              yes.person_id,
              "out",
              {
                name: nameOf(sql, me.personId),
                rank: rank === "alternate" ? "alternate" : "captain",
              },
              nowSeconds(),
            );
          }
        } else {
          // A newer ask took over: a list left open starts nothing.
          if (ask.captain_message === "")
            throw new InputError(REQUEST_OUT_OF_DATE);
          const ids =
            action === "pick"
              ? values(context)
              : free(core, ask, context.actor.id)
                  .filter((one) => refs.includes(ref(one.personId)))
                  .map((one) => one.personId);
          if (!ids.length) throw new InputError("Already asking them.");
          shown = askThem(core, ask, me, ids);
        }
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return privateAnswer(error.message);
      }
      const message = captainView(core, shown);
      if (!message) return privateAnswer("This request is out of date");
      if (action === "pick")
        return { type: 7, data: only(sentence({ say: "Asked" })) };
      // No file goes with an answer to a press: a picture follows as an edit.
      if (message.pictures) queueCaptain(sql, shown);
      return { type: 7, data: redrawn(message, i.message) };
    });
  };

const privateAnswer = (say: string) => ({
  type: 4,
  data: only(sentence({ say })),
});

export const DM_CAPTAIN_HANDLERS: Partial<Record<string, TeamHandler>> = {
  "cap-stop": captain("stop"),
  "cap-next": captain("next"),
  "cap-more": captain("more"),
  "cap-else": captain("else"),
  "cap-pick": captain("pick"),
  "cap-undo": captain("undo"),
};

const askIn = (noticeId: string) => noticeId.slice(captainPrefix.length);

export function captainReady(core: Core, noticeId: string): "send" | "drop" {
  const ask = askOf(core, askIn(noticeId));
  if (!ask || ask.captain_message === "") return "drop";
  const message = captainView(core, ask.id);
  if (!message) return "drop";
  core.storage.sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(message),
    noticeId,
  );
  return "send";
}

export function captainSent(
  core: Core,
  noticeId: string,
  sent?: { channelId: string; messageId: string },
) {
  if (!sent) return;
  const { sql } = core.storage;
  sql.exec(
    "UPDATE sub_asks SET captain_channel = ?, captain_message = ? WHERE id = ? AND captain_message IS NOT ''",
    sent.channelId,
    sent.messageId,
    askIn(noticeId),
  );
}

/** Where the asker's message stands; undefined while it is still to be sent. */
export function captainEdit(core: Core, noticeId: string) {
  if (!noticeId.startsWith(captainPrefix)) return undefined;
  const ask = askOf(core, askIn(noticeId));
  return ask?.captain_channel && ask.captain_message
    ? { channelId: ask.captain_channel, messageId: ask.captain_message }
    : undefined;
}
