/** What the Captain or Alternate who asked reads: one message of an ask, edited as it goes. */

import { gameDateTime } from "../core/game-clock";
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
} from "../discord/parts";
import { webUrl } from "../discord-layout";
import { InputError } from "../errors";
import { nameOf } from "../people/facts";
import { gamePicture } from "../pictures/game";
import type { Message } from "../protocol";
import { sha256Hex } from "../sha256";
import type { TeamHandler } from "./discord";
import { personOf } from "./positions";
import { quietTimes } from "./posts";
import { effectiveRank, type RankRoles } from "./ranks";
import {
  captainPrefix,
  queueCaptain,
  replyAskFor,
  startAsk,
  stopAsk,
} from "./sub-asks";
import { dmId } from "./sub-messages";
import { allowed, askable, codeFor, values } from "./subs-discord";
import { redrawn } from "./ticket/answers";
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
  const day = gameDateTime(game.starts_at, game.time_zone).toPlainDate();
  const tonight = gameDateTime(nowSeconds(), game.time_zone)
    .toPlainDate()
    .equals(day);
  const night = tonight ? "tonight" : dayClock(game.starts_at, game.time_zone);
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

  if (ask.state === "filled") {
    const yes = people.find((one) => one.state === "accepted");
    if (!yes) return;
    const still = people
      .filter((one) => one.state === "taken" && one.asked_at !== null)
      .map((one) => name(first(core, one.person_id)));
    const one = still.length === 1;
    return sentence({
      mark: "complete",
      say: `${team}: ${name(first(core, yes.person_id))} is ${goalie ? "in goal" : "playing"} ${night}`,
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
      say: `${team}: ${list(who)} ${verb} asked${until ? ` until <t:${until}:t>` : ""}`,
      note: who.length > 1 ? "The first yes plays" : undefined,
      facts: otherNames.length
        ? [[goalie ? "pos_g" : "people", "Also free", list(otherNames)]]
        : [],
      buttons: others.length
        ? [press("stop", to("cap-stop")), press("askmore", to("cap-more"))]
        : [press("stop", to("cap-stop"))],
    });
  }

  const no = named("declined");
  const said = no.length
    ? `${list(no)} can't ${night}`
    : ask.state === "stopped"
      ? `nobody is being asked ${night}`
      : `${list(named("expired")) || "Nobody"} did not answer`;
  if (!others.length)
    return sentence({
      say: `${team}: ${said}. Nobody else is free`,
      buttons: [open],
    });
  const offer = goalie ? others.slice(0, 1) : others.slice(0, 2);
  const offered = offer.map((one) => name(first(core, one.personId)));
  const spec = goalie ? undefined : gamePicture(core, game);
  const skaters = benchCount(sql, game.id).skaters.in;
  return alert({
    face: spec && {
      face: "hole",
      alt: spec.alt,
      data: { ...spec.data, seat: "skater" },
    },
    say: `${team}: ${
      goalie
        ? said
        : `${skaters === 1 ? "1 skater" : `${skaters} skaters`} for ${night}`
    }`,
    note: [
      `${list(offered)} ${offered.length === 1 ? "is" : "are"} free. Ask ${
        goalie ? "him" : "them"
      }?`,
      ...(offered.length > 1 ? ["The first yes plays"] : []),
    ].join("\n"),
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

/** Who else, in a private answer: one goalie joins the net's ask, skaters are asked together. */
function choose(core: Core, ask: Ask, discordId: string): Message {
  const guildId = core.storage.kv.get<string>("guild-id") ?? "";
  const others = free(core, ask, discordId).slice(0, 25);
  const goalie = ask.kind === "goalie";
  if (!others.length) return only(sentence({ say: "Nobody else is free" }));
  return only(
    sentence({
      say: goalie ? "Who else in goal?" : "Who else?",
      select: pick(
        dmId(guildId, ask.id, "cap-pick"),
        goalie ? "Pick a goalie" : "Pick players to ask",
        others.map((one) => ({
          label: nameOf(core.storage.sql, one.personId),
          value: one.personId,
        })),
        undefined,
        !goalie,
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
  const goalie = ask.kind === "goalie";
  const next = startAsk(
    sql,
    me,
    ask.game_id,
    {
      kind: ask.kind,
      position: ask.position ?? undefined,
      mode: goalie || personIds.length === 1 ? "order" : "all",
      personIds,
      too: goalie && ask.state === "asking",
    },
    nowSeconds(),
    quiet,
  );
  // A skater round beside one still out keeps its own message.
  if (next.id === ask.id || ask.state === "asking") return ask.id;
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
          if (yes && quiet)
            replyAskFor(
              sql,
              me,
              askId,
              yes.person_id,
              "decline",
              nowSeconds(),
              quiet,
            );
        } else {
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
